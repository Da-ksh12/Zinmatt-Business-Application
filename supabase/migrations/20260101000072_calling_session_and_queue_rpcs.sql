-- ---------------------------------------------------------------------------
-- Phase 8: call session lifecycle + queue management RPCs. Same shape as
-- every prior phase: `app.*` security definer helpers, thin `public.*`
-- wrappers that re-check authorization explicitly, every function sets
-- search_path itself from the start.
-- ---------------------------------------------------------------------------

create function app.emit_call_event(p_event text, p_organization_id uuid, p_associate_id uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform realtime.send(p_payload, p_event, 'organization:' || p_organization_id::text, true);
    if p_associate_id is not null then
      perform realtime.send(p_payload, p_event, 'user:' || p_associate_id::text, true);
    end if;
  exception when others then
    raise warning 'realtime.send failed for event % (org %): %', p_event, p_organization_id, sqlerrm;
  end;
end;
$$;

-- The associate's currently open (active/paused) session, if any. One
-- helper, used everywhere a queue mutation needs to decide "attach this
-- straight into the running session, or leave it unattached for later".
create function app.current_call_session_id(p_associate_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select id from call_sessions
  where associate_id = p_associate_id and status in ('active', 'paused')
  order by created_at desc limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Session lifecycle
-- ---------------------------------------------------------------------------

create function public.start_call_session()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_session call_sessions;
  v_attached int;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;

  select * into v_session from call_sessions
  where associate_id = v_actor and status in ('active', 'paused')
  order by created_at desc limit 1;

  if v_session.id is null then
    insert into call_sessions (organization_id, associate_id, status)
    values (v_org, v_actor, 'active')
    returning * into v_session;

    -- Attach whatever this associate has queued (via Add to Dialer) but not
    -- yet worked into this fresh session -- this is the "18 total" the
    -- brief's acceptance test expects to see right after Start Calling.
    update call_queue set session_id = v_session.id
    where associate_id = v_actor and session_id is null and status = 'pending';
    get diagnostics v_attached = row_count;

    update call_sessions set total_queued = v_attached, updated_at = now()
    where id = v_session.id
    returning * into v_session;

    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
    values (v_org, v_actor, 'call_session_started', 'call_session', v_session.id, format('Calling session started with %s lead(s) queued.', v_attached));

    perform app.emit_call_event('call.session.started', v_org, v_actor, jsonb_build_object('session_id', v_session.id, 'total_queued', v_attached));
  end if;

  return public.get_current_call_session();
end;
$$;

revoke all on function public.start_call_session from public, anon;
grant execute on function public.start_call_session to authenticated;

-- One call, everything the workspace needs to render: the session, its
-- ordered queue (with enough lead detail for the "current call" card), and
-- the derived current/next/remaining -- never stored, always computed fresh
-- from call_queue.status, the same "derive, don't store" principle Phase 5
-- used for follow-up overdue state.
create function public.get_current_call_session()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with session as (
    select * from call_sessions
    where associate_id = app.current_user_id() and status in ('active', 'paused')
    order by created_at desc limit 1
  ),
  queue as (
    select
      cq.id, cq.lead_id, cq.position, cq.status, cq.started_at, cq.completed_at, cq.skipped_at, cq.removed_at,
      l.name, l.phone, l.status as lead_status, l.temperature, l.webinar_id, w.title as webinar_title,
      l.source_id, src.name as source_name, l.last_contact_at, l.next_follow_up_at, l.call_attempts,
      app.compute_lead_next_action(l.id, l.status) as next_action
    from call_queue cq
    join leads l on l.id = cq.lead_id
    left join webinars w on w.id = l.webinar_id
    left join lead_sources src on src.id = l.source_id
    where cq.session_id = (select id from session)
      and cq.status <> 'removed'
    order by cq.position asc
  )
  select case when (select id from session) is null then
    jsonb_build_object('session', null, 'queue', '[]'::jsonb, 'current', null, 'next', null, 'remaining', 0)
  else
    jsonb_build_object(
      'session', (select to_jsonb(session) from session),
      'queue', coalesce((select jsonb_agg(to_jsonb(queue) order by queue.position) from queue), '[]'::jsonb),
      'current', (
        select to_jsonb(queue) from queue where status = 'in_progress' order by position limit 1
      ),
      'next_up', (
        select to_jsonb(queue) from queue where status = 'pending' order by position limit
          case when exists (select 1 from queue where status = 'in_progress') then 1 else 2 end
        offset case when exists (select 1 from queue where status = 'in_progress') then 0 else 1 end
      ),
      'remaining', (select count(*)::int from queue where status = 'pending')
    )
  end;
$$;

revoke all on function public.get_current_call_session from public, anon;
grant execute on function public.get_current_call_session to authenticated;

comment on function public.get_current_call_session is
  'SECURITY INVOKER: relies entirely on call_sessions_select/call_queue_select '
  'RLS -- an associate only ever gets back their own open session.';

create function public.pause_call_session(p_session_id uuid)
returns call_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to pause this calling session';
  end if;
  if v_session.status <> 'active' then
    raise exception 'INVALID_SESSION_STATUS: only an active session can be paused';
  end if;

  update call_sessions set status = 'paused', updated_at = now() where id = p_session_id returning * into v_session;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
  values (v_session.organization_id, v_actor, 'call_session_paused', 'call_session', v_session.id, 'Calling session paused.');

  perform app.emit_call_event('call.session.paused', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_session.id));

  return v_session;
end;
$$;

revoke all on function public.pause_call_session from public, anon;
grant execute on function public.pause_call_session to authenticated;

create function public.resume_call_session(p_session_id uuid)
returns call_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to resume this calling session';
  end if;
  if v_session.status <> 'paused' then
    raise exception 'INVALID_SESSION_STATUS: only a paused session can be resumed';
  end if;

  -- Resume continues from the same queue position -- nothing about position,
  -- current/next, or counts is touched; only status changes.
  update call_sessions set status = 'active', updated_at = now() where id = p_session_id returning * into v_session;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
  values (v_session.organization_id, v_actor, 'call_session_started', 'call_session', v_session.id, 'Calling session resumed.');

  perform app.emit_call_event('call.session.started', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_session.id, 'resumed', true));

  return v_session;
end;
$$;

revoke all on function public.resume_call_session from public, anon;
grant execute on function public.resume_call_session to authenticated;

create function public.end_call_session(p_session_id uuid)
returns call_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
  v_remaining int;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to end this calling session';
  end if;
  if v_session.status not in ('active', 'paused') then
    raise exception 'INVALID_SESSION_STATUS: session is already %', v_session.status;
  end if;

  select count(*) into v_remaining from call_queue where session_id = p_session_id and status in ('pending', 'in_progress');

  -- Ending mid-way clears whatever is left from the *active* queue (brief
  -- section 11: removing/ending only affects the active queue, never
  -- historical call records) -- a fresh Add to Dialer is how those leads
  -- would get worked in a future session.
  update call_queue set status = 'removed', removed_at = now()
  where session_id = p_session_id and status in ('pending', 'in_progress');

  update call_sessions set
    status = case when v_remaining > 0 then 'cancelled' else 'completed' end,
    ended_at = now(), updated_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
  values (v_session.organization_id, v_actor, 'call_session_completed', 'call_session', v_session.id,
    format('Calling session ended (%s): %s completed, %s skipped.', v_session.status, v_session.total_completed, v_session.total_skipped));

  perform app.emit_call_event('call.session.' || v_session.status, v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_session.id));

  return v_session;
end;
$$;

revoke all on function public.end_call_session from public, anon;
grant execute on function public.end_call_session to authenticated;

-- ---------------------------------------------------------------------------
-- Queue management
-- ---------------------------------------------------------------------------

create function public.reorder_call_queue(p_session_id uuid, p_ordered_queue_item_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
  v_id uuid;
  v_position int := 0;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to reorder this queue';
  end if;

  -- Only rows still pending are reordered -- an already-called/skipped/
  -- removed item's position is history, not something to shuffle.
  foreach v_id in array p_ordered_queue_item_ids loop
    v_position := v_position + 1;
    update call_queue set position = v_position
    where id = v_id and session_id = p_session_id and status = 'pending';
  end loop;

  perform app.emit_call_event('call.queue.updated', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', p_session_id));

  return public.get_current_call_session();
end;
$$;

revoke all on function public.reorder_call_queue from public, anon;
grant execute on function public.reorder_call_queue to authenticated;

create function public.skip_call_queue_item(p_queue_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_item call_queue;
  v_session call_sessions;
  v_remaining int;
begin
  select * into v_item from call_queue where id = p_queue_item_id;
  if v_item.id is null then
    raise exception 'QUEUE_ITEM_NOT_FOUND: queue item not found';
  end if;
  if not (v_item.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'QUEUE_ACCESS_DENIED: not authorized to skip this queue item';
  end if;
  if v_item.status not in ('pending', 'in_progress') then
    raise exception 'INVALID_QUEUE_STATUS: only a pending or in-progress item can be skipped';
  end if;

  update call_queue set status = 'skipped', skipped_at = now() where id = p_queue_item_id;

  update call_sessions set total_skipped = total_skipped + 1, updated_at = now()
  where id = v_item.session_id
  returning * into v_session;

  if v_session.id is not null then
    select count(*) into v_remaining from call_queue where session_id = v_session.id and status in ('pending', 'in_progress');
    if v_remaining = 0 then
      update call_sessions set status = 'completed', ended_at = now(), updated_at = now() where id = v_session.id;
    end if;

    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
    values (v_session.organization_id, v_actor, 'call_skipped', 'lead', v_item.lead_id, 'Lead skipped in calling queue.');

    perform app.emit_call_event('call.queue.updated', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_session.id, 'queue_item_id', p_queue_item_id, 'action', 'skipped'));
  end if;

  return public.get_current_call_session();
end;
$$;

revoke all on function public.skip_call_queue_item from public, anon;
grant execute on function public.skip_call_queue_item to authenticated;

create function public.remove_call_queue_item(p_queue_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_item call_queue;
  v_session call_sessions;
  v_remaining int;
begin
  select * into v_item from call_queue where id = p_queue_item_id;
  if v_item.id is null then
    raise exception 'QUEUE_ITEM_NOT_FOUND: queue item not found';
  end if;
  if not (v_item.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'QUEUE_ACCESS_DENIED: not authorized to remove this queue item';
  end if;
  if v_item.status not in ('pending', 'in_progress') then
    raise exception 'INVALID_QUEUE_STATUS: only a pending or in-progress item can be removed';
  end if;

  -- Removing only ever touches the active queue -- never the historical
  -- calls/call_attempts rows this lead may already have (brief section 11).
  update call_queue set status = 'removed', removed_at = now() where id = p_queue_item_id;

  if v_item.session_id is not null then
    select count(*) into v_remaining from call_queue where session_id = v_item.session_id and status in ('pending', 'in_progress');
    if v_remaining = 0 then
      update call_sessions set status = 'completed', ended_at = now(), updated_at = now() where id = v_item.session_id;
    end if;

    select * into v_session from call_sessions where id = v_item.session_id;
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, detail)
    values (v_session.organization_id, v_actor, 'call_removed_from_queue', 'lead', v_item.lead_id, 'Lead removed from calling queue.');

    perform app.emit_call_event('call.queue.updated', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', v_item.session_id, 'queue_item_id', p_queue_item_id, 'action', 'removed'));
  end if;

  return public.get_current_call_session();
end;
$$;

revoke all on function public.remove_call_queue_item from public, anon;
grant execute on function public.remove_call_queue_item to authenticated;

-- Add a single lead directly into a running session (brief section 5's "Add
-- Lead" secondary action) -- distinct from bulk_add_to_call_queue below,
-- which is the Lead Management entry point and may leave items unattached.
create function public.add_lead_to_call_session(p_session_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_session call_sessions;
  v_next_position int;
begin
  select * into v_session from call_sessions where id = p_session_id;
  if v_session.id is null then
    raise exception 'SESSION_NOT_FOUND: calling session not found';
  end if;
  if not (v_session.associate_id = v_actor or app.is_admin_or_above()) then
    raise exception 'SESSION_ACCESS_DENIED: not authorized to add to this calling session';
  end if;
  if v_session.status not in ('active', 'paused') then
    raise exception 'INVALID_SESSION_STATUS: cannot add to a % session', v_session.status;
  end if;
  if not app.can_write_lead(p_lead_id) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to queue this lead';
  end if;

  select coalesce(max(position), 0) + 1 into v_next_position from call_queue where session_id = p_session_id;

  begin
    insert into call_queue (organization_id, associate_id, lead_id, session_id, position, status)
    values (v_session.organization_id, v_session.associate_id, p_lead_id, p_session_id, v_next_position, 'pending');

    update call_sessions set total_queued = total_queued + 1, updated_at = now() where id = p_session_id;

    perform app.emit_call_event('call.queue.updated', v_session.organization_id, v_session.associate_id, jsonb_build_object('session_id', p_session_id, 'lead_id', p_lead_id, 'action', 'added'));
  exception when unique_violation then
    null; -- already queued (open elsewhere for this associate) -- not an error, just a no-op
  end;

  return public.get_current_call_session();
end;
$$;

revoke all on function public.add_lead_to_call_session from public, anon;
grant execute on function public.add_lead_to_call_session to authenticated;

-- ---------------------------------------------------------------------------
-- Add to Dialer (brief section 3) -- the Lead Management entry point.
-- public.bulk_add_to_call_queue already existed (migration 0031); reproduced
-- here with organization_id populated (now NOT NULL, migration 0070) and
-- attachment to the associate's already-open session, if one exists, so
-- "Add Lead" mid-session and "Add to Dialer" from the Leads list are the
-- same underlying behavior.
-- ---------------------------------------------------------------------------

create or replace function public.bulk_add_to_call_queue(p_lead_ids uuid[], p_call_list_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_skipped int := 0;
  v_next_position int;
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_session_id uuid := app.current_call_session_id(auth.uid());
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;

  select coalesce(max(position), 0) into v_next_position from call_queue
  where associate_id = v_actor and status in ('pending', 'in_progress');

  foreach v_id in array p_lead_ids loop
    if not app.can_write_lead(v_id) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    begin
      v_next_position := v_next_position + 1;
      insert into call_queue (call_list_id, associate_id, lead_id, position, organization_id, session_id)
      values (p_call_list_id, v_actor, v_id, v_next_position, v_org, v_session_id);
      v_success := v_success + 1;
    exception when unique_violation then
      v_next_position := v_next_position - 1;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  if v_session_id is not null and v_success > 0 then
    update call_sessions set total_queued = total_queued + v_success, updated_at = now() where id = v_session_id;
    perform app.emit_call_event('call.queue.updated', v_org, v_actor, jsonb_build_object('session_id', v_session_id, 'added', v_success));
  end if;

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_skipped, 'errors', '[]'::jsonb);
end;
$$;

-- "Select all filtered" (brief section 12) -- one set-based insert/select
-- capped at p_limit, never materializing the matching leads into the
-- response or requiring the frontend to have loaded them first. Mirrors
-- search_leads' own filter predicate (migration 0048) restricted to the
-- fields the brief calls out for queue-building, plus the same
-- authorization predicate leads_select/app.can_write_lead already use.
create function public.bulk_add_filtered_leads_to_call_queue(
  p_query       text default null,
  p_status      lead_status[] default null,
  p_temperature lead_temperature[] default null,
  p_source_id   uuid[] default null,
  p_assigned_to uuid[] default null,
  p_webinar_id  uuid[] default null,
  p_tag_ids     uuid[] default null,
  p_call_list_id uuid default null,
  p_limit       integer default 500
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_session_id uuid := app.current_call_session_id(auth.uid());
  v_base_position int;
  v_success int;
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 2000);
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;

  select coalesce(max(position), 0) into v_base_position from call_queue
  where associate_id = v_actor and status in ('pending', 'in_progress');

  with matching as (
    select l.id, row_number() over (order by l.created_at) as rn
    from leads l
    where l.organization_id = v_org
      and (l.assigned_to = v_actor or app.can_access_org_unit(l.org_unit_id, l.organization_id))
      and (p_query is null or p_query = '' or l.name ilike '%' || p_query || '%' or l.phone ilike '%' || p_query || '%' or l.email ilike '%' || p_query || '%')
      and (p_status is null or l.status = any (p_status))
      and (p_temperature is null or l.temperature = any (p_temperature))
      and (p_source_id is null or l.source_id = any (p_source_id))
      and (p_assigned_to is null or l.assigned_to = any (p_assigned_to))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
      and (p_tag_ids is null or exists (select 1 from lead_tags lt where lt.lead_id = l.id and lt.tag_id = any (p_tag_ids)))
    order by l.created_at
    limit v_limit
  ),
  inserted as (
    insert into call_queue (call_list_id, associate_id, lead_id, position, organization_id, session_id)
    select p_call_list_id, v_actor, matching.id, v_base_position + matching.rn, v_org, v_session_id
    from matching
    on conflict (associate_id, lead_id) where status in ('pending', 'in_progress') do nothing
    returning 1
  )
  select count(*) into v_success from inserted;

  if v_session_id is not null and v_success > 0 then
    update call_sessions set total_queued = total_queued + v_success, updated_at = now() where id = v_session_id;
    perform app.emit_call_event('call.queue.updated', v_org, v_actor, jsonb_build_object('session_id', v_session_id, 'added', v_success));
  end if;

  return jsonb_build_object('success_count', v_success, 'capped', v_success >= v_limit);
end;
$$;

revoke all on function public.bulk_add_filtered_leads_to_call_queue from public, anon;
grant execute on function public.bulk_add_filtered_leads_to_call_queue to authenticated;
