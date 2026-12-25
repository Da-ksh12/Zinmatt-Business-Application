-- ---------------------------------------------------------------------------
-- Webinar activity timeline + realtime, same shape as app.on_lead_change()
-- (Phase 3, migration 0033): one trigger per table owns realtime/event-log
-- emission uniformly, regardless of which RPC (or a future admin bulk tool)
-- caused the change, so it can never be missed. The lifecycle RPCs
-- (migration 0037/0039) still write their own nicer, action-specific
-- activity_logs messages -- this trigger adds realtime + the event log, and
-- (for registrations only, where no RPC already logs it) activity_logs too.
-- ---------------------------------------------------------------------------

create function app.emit_webinar_event(p_event text, p_organization_id uuid, p_payload jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform events.emit(p_event, p_payload, p_organization_id);
  begin
    perform realtime.send(p_payload, p_event, 'organization:' || p_organization_id::text, true);
  exception when others then
    raise warning 'realtime.send failed for event % on org %: %', p_event, p_organization_id, sqlerrm;
  end;
end;
$$;

comment on function app.emit_webinar_event is
  'Same defensive shape as app.emit_lead_event (Phase 3): events.emit() is '
  'proven infrastructure and fails loudly; realtime.send() is new and '
  'wrapped so an unverified live-push failure can never break the webinar '
  'mutation that triggered it.';

create function app.on_webinar_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event text;
begin
  if tg_op = 'INSERT' then
    perform app.emit_webinar_event('webinar.created', new.organization_id, jsonb_build_object('webinar_id', new.id, 'title', new.title, 'status', new.status));
    return new;
  end if;

  if new.status is distinct from old.status then
    v_event := case new.status
      when 'published' then 'webinar.published'
      when 'live' then 'webinar.started'
      when 'completed' then 'webinar.completed'
      when 'cancelled' then 'webinar.cancelled'
      when 'archived' then 'webinar.archived'
      else null
    end;
    if v_event is not null then
      perform app.emit_webinar_event(v_event, new.organization_id, jsonb_build_object('webinar_id', new.id, 'from', old.status, 'to', new.status));
    end if;
  elsif (new.title, new.scheduled_date, new.scheduled_time, new.end_time, new.platform, new.live_link, new.batch, new.capacity)
        is distinct from (old.title, old.scheduled_date, old.scheduled_time, old.end_time, old.platform, old.live_link, old.batch, old.capacity)
  then
    perform app.emit_webinar_event('webinar.updated', new.organization_id, jsonb_build_object('webinar_id', new.id));
  end if;

  return new;
end;
$$;

create trigger webinars_on_change
  after insert or update on webinars
  for each row execute function app.on_webinar_change();

create function app.on_registration_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_lead_name text;
  v_webinar_id uuid := coalesce(new.webinar_id, old.webinar_id);
  v_lead_id uuid := coalesce(new.lead_id, old.lead_id);
begin
  select organization_id into v_org_id from webinars where id = v_webinar_id;
  select name into v_lead_name from leads where id = v_lead_id;

  if tg_op = 'INSERT' then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (v_org_id, auth.uid(), 'WEBINAR_LEAD_ADDED', 'webinar', v_webinar_id, v_lead_name, coalesce(v_lead_name, 'A lead') || ' was added to the webinar.');
    perform app.emit_webinar_event('webinar.lead_added', v_org_id, jsonb_build_object('webinar_id', v_webinar_id, 'lead_id', v_lead_id));
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (v_org_id, auth.uid(), 'WEBINAR_REGISTRATION_UPDATED', 'webinar', v_webinar_id, v_lead_name,
      coalesce(v_lead_name, 'A lead') || '''s registration changed from ' || old.status::text || ' to ' || new.status::text || '.');
    perform app.emit_webinar_event('webinar.registration_updated', v_org_id, jsonb_build_object(
      'webinar_id', v_webinar_id, 'lead_id', v_lead_id, 'from', old.status, 'to', new.status
    ));
    if new.status in ('attended', 'no_show') then
      perform app.emit_webinar_event('webinar.attendance_updated', v_org_id, jsonb_build_object(
        'webinar_id', v_webinar_id, 'lead_id', v_lead_id, 'status', new.status
      ));
    end if;
  end if;

  return new;
end;
$$;

create trigger webinar_registrations_on_change
  after insert or update on webinar_registrations
  for each row execute function app.on_registration_change();

-- ---------------------------------------------------------------------------
-- Work-session events (start/pause/end) already emit via events.emit inside
-- their own RPCs (migration 0038) -- add the realtime half there too by
-- routing them through the same helper. Redefining, not duplicating: same
-- function bodies otherwise.
-- ---------------------------------------------------------------------------

create or replace function public.start_webinar_work(p_webinar_id uuid)
returns webinar_work_sessions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_session webinar_work_sessions;
  v_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  select organization_id into v_org_id from webinars where id = p_webinar_id and organization_id = app.current_organization_id();
  if v_org_id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  select * into v_session from webinar_work_sessions
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status <> 'ended';

  if v_session.id is not null then
    update webinar_work_sessions set status = 'active', last_activity_at = now()
    where id = v_session.id
    returning * into v_session;
  else
    insert into webinar_work_sessions (webinar_id, associate_id, status)
    values (p_webinar_id, auth.uid(), 'active')
    returning * into v_session;
  end if;

  insert into associate_current_webinar (user_id, webinar_id, selected_at)
  values (auth.uid(), p_webinar_id, now())
  on conflict (user_id) do update set webinar_id = excluded.webinar_id, selected_at = excluded.selected_at;

  perform app.emit_webinar_event('webinar.work_started', v_org_id, jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()));

  return v_session;
end;
$$;

create or replace function public.pause_webinar_work(p_webinar_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
begin
  update webinar_work_sessions set status = 'paused', last_activity_at = now()
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'WEBINAR_NOT_FOUND: no active work session for this webinar';
  end if;
  select organization_id into v_org_id from webinars where id = p_webinar_id;
  perform app.emit_webinar_event('webinar.work_paused', v_org_id, jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()));
end;
$$;

create or replace function public.end_webinar_work(p_webinar_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
begin
  update webinar_work_sessions set status = 'ended', ended_at = now(), last_activity_at = now()
  where webinar_id = p_webinar_id and associate_id = auth.uid() and status <> 'ended';
  if not found then
    raise exception 'WEBINAR_NOT_FOUND: no open work session for this webinar';
  end if;
  select organization_id into v_org_id from webinars where id = p_webinar_id;
  perform app.emit_webinar_event('webinar.work_ended', v_org_id, jsonb_build_object('webinar_id', p_webinar_id, 'associate_id', auth.uid()));
end;
$$;

-- ---------------------------------------------------------------------------
-- postgres_changes realtime -- inherits RLS automatically, no separate
-- authorization system needed.
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table webinars;
alter publication supabase_realtime add table webinar_registrations;
