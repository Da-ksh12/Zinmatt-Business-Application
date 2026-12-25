-- ---------------------------------------------------------------------------
-- Bulk lead operations. Each is a real server-side operation (a handful of
-- SQL statements, mostly single set-based UPDATEs), never "the frontend
-- loops over ids calling a single-row endpoint N times". Every one is
-- authorization-checked per row (never trusting that the frontend only
-- selected rows it's allowed to touch) and returns
-- {success_count, failure_count, skipped_count, errors}.
-- ---------------------------------------------------------------------------

-- Mirrors leads_update's RLS predicate (migration 0025) -- the row-level
-- check every bulk operation below re-applies explicitly, since being
-- SECURITY DEFINER means none of them get it for free from RLS.
create function app.can_write_lead(p_lead_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from leads l
    where l.id = p_lead_id
      and l.organization_id = app.current_organization_id()
      and (l.assigned_to = app.current_user_id() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
  );
$$;

-- ---------------------------------------------------------------------------
-- Status: per-row, because the status-transition guard trigger can reject an
-- individual row (INVALID_STATUS_TRANSITION) without that aborting the rest
-- of the batch -- each row gets its own savepoint via the nested
-- begin/exception block.
-- ---------------------------------------------------------------------------

create function public.bulk_update_lead_status(p_lead_ids uuid[], p_status lead_status)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_failure int := 0;
  v_skipped int := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;

  foreach v_id in array p_lead_ids loop
    if not app.can_write_lead(v_id) then
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', 'LEAD_ACCESS_DENIED');
      continue;
    end if;

    begin
      update leads set status = p_status, updated_at = now() where id = v_id;
      v_success := v_success + 1;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', sqlerrm);
    end;
  end loop;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'LEAD_BULK_UPDATED', 'lead', null,
    format('Bulk status change to %s: %s succeeded, %s failed, %s skipped.', p_status, v_success, v_failure, v_skipped));

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', v_skipped, 'errors', v_errors);
end;
$$;

-- ---------------------------------------------------------------------------
-- Assignment: reuses app.reassign_lead (migration 0003) per row so
-- lead_assignments history stays correct; requires leads.assign (Phase 2)
-- plus the same org-scope check public.reassign_lead already uses.
-- ---------------------------------------------------------------------------

create function public.bulk_assign_leads(p_lead_ids uuid[], p_assigned_to uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_failure int := 0;
  v_skipped int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_org_id uuid := app.current_organization_id();
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.has_permission('leads.assign') then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: missing leads.assign permission';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;
  if not exists (
    select 1 from organization_members where user_id = p_assigned_to and organization_id = v_org_id and is_active
  ) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: target user is not an active member of this organization';
  end if;

  foreach v_id in array p_lead_ids loop
    if not exists (
      select 1 from leads l where l.id = v_id and l.organization_id = v_org_id
        and (app.is_admin_or_above() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
    ) then
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', 'LEAD_ACCESS_DENIED');
      continue;
    end if;

    begin
      perform app.reassign_lead(v_id, p_assigned_to, auth.uid());
      v_success := v_success + 1;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', sqlerrm);
    end;
  end loop;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (v_org_id, auth.uid(), 'LEAD_BULK_UPDATED', 'lead', null,
    format('Bulk reassignment: %s succeeded, %s failed, %s skipped.', v_success, v_failure, v_skipped));

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', v_skipped, 'errors', v_errors);
end;
$$;

-- ---------------------------------------------------------------------------
-- Temperature / webinar assignment / tagging: no transition rules apply, so
-- each is a single set-based statement -- genuinely bulk, not a disguised loop.
-- ---------------------------------------------------------------------------

create function public.bulk_update_lead_temperature(p_lead_ids uuid[], p_temperature lead_temperature)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_success int;
  v_requested int;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;
  v_requested := array_length(p_lead_ids, 1);

  with updated as (
    update leads l set temperature = p_temperature, updated_at = now()
    where l.id = any (p_lead_ids)
      and l.organization_id = app.current_organization_id()
      and (l.assigned_to = app.current_user_id() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
    returning l.id
  )
  select count(*) into v_success from updated;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'LEAD_BULK_UPDATED', 'lead', null,
    format('Bulk temperature change to %s: %s of %s leads updated.', p_temperature, v_success, v_requested));

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_requested - v_success, 'errors', '[]'::jsonb);
end;
$$;

create function public.bulk_assign_webinar(p_lead_ids uuid[], p_webinar_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_success int;
  v_requested int;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;
  v_requested := array_length(p_lead_ids, 1);

  if p_webinar_id is not null and not exists (
    select 1 from webinars where id = p_webinar_id and organization_id = app.current_organization_id()
  ) then
    raise exception 'LEAD_NOT_FOUND: webinar not found in this organization';
  end if;

  -- Only ever flips status out of 'new' -> 'webinar_assigned' (a valid
  -- transition, migration 0028); every other status is left untouched, so
  -- this bulk UPDATE can never trip the per-row status-transition guard.
  with updated as (
    update leads l set
      webinar_id = p_webinar_id,
      status = case when p_webinar_id is not null and l.status = 'new' then 'webinar_assigned'::lead_status else l.status end,
      updated_at = now()
    where l.id = any (p_lead_ids)
      and l.organization_id = app.current_organization_id()
      and (l.assigned_to = app.current_user_id() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
    returning l.id
  )
  select count(*) into v_success from updated;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'LEAD_BULK_UPDATED', 'lead', null,
    format('Bulk webinar assignment: %s of %s leads updated.', v_success, v_requested));

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_requested - v_success, 'errors', '[]'::jsonb);
end;
$$;

create function public.bulk_add_lead_tag(p_lead_ids uuid[], p_tag_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_success int;
  v_requested int;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;
  v_requested := array_length(p_lead_ids, 1);

  if not exists (select 1 from tags where id = p_tag_id and organization_id = app.current_organization_id()) then
    raise exception 'LEAD_NOT_FOUND: tag not found in this organization';
  end if;

  with eligible as (
    select l.id from leads l
    where l.id = any (p_lead_ids)
      and l.organization_id = app.current_organization_id()
      and (l.assigned_to = app.current_user_id() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
  ), inserted as (
    insert into lead_tags (lead_id, tag_id)
    select id, p_tag_id from eligible
    on conflict do nothing
    returning lead_id
  )
  select count(*) into v_success from eligible;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'LEAD_TAG_ADDED', 'lead', null,
    format('Bulk tag applied to %s of %s leads.', v_success, v_requested));

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_requested - v_success, 'errors', '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Add to dialer queue: per-row, because call_queue_associate_lead_open_idx
-- (migration 0005) already rejects a lead already queued for that associate
-- -- caught per row as a "skip", not a batch failure.
-- ---------------------------------------------------------------------------

create function public.bulk_add_to_call_queue(p_lead_ids uuid[], p_call_list_id uuid default null)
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
      insert into call_queue (call_list_id, associate_id, lead_id, position)
      values (p_call_list_id, v_actor, v_id, v_next_position);
      v_success := v_success + 1;
    exception when unique_violation then
      v_next_position := v_next_position - 1;
      v_skipped := v_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_skipped, 'errors', '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Schedule follow-up: uses the followups table that already exists
-- (migration 0009) -- this is not a second follow-up system, just a bulk
-- entry point into the same one. The full Follow-up Engine (reminders,
-- reassignment on overdue, etc.) is Phase 5; this only creates the rows.
-- ---------------------------------------------------------------------------

create function public.bulk_schedule_followup(
  p_lead_ids uuid[],
  p_scheduled_at timestamptz,
  p_reason text,
  p_priority followup_priority default 'medium'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_skipped int := 0;
  v_actor uuid := auth.uid();
  v_org_id uuid := app.current_organization_id();
  v_lead leads;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;
  if p_scheduled_at is null then
    raise exception 'INVALID_LEAD: scheduled_at is required';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'INVALID_LEAD: reason is required';
  end if;

  foreach v_id in array p_lead_ids loop
    select * into v_lead from leads where id = v_id;
    if v_lead.id is null or not app.can_write_lead(v_id) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into followups (organization_id, lead_id, associate_id, reason, scheduled_at, priority, created_by)
    values (v_org_id, v_id, coalesce(v_lead.assigned_to, v_actor), p_reason, p_scheduled_at, p_priority, v_actor);

    update leads set next_follow_up_at = p_scheduled_at
    where id = v_id and (next_follow_up_at is null or p_scheduled_at < next_follow_up_at);

    v_success := v_success + 1;
  end loop;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (v_org_id, v_actor, 'LEAD_BULK_UPDATED', 'lead', null,
    format('Bulk follow-up scheduled for %s leads.', v_success));

  return jsonb_build_object('success_count', v_success, 'failure_count', 0, 'skipped_count', v_skipped, 'errors', '[]'::jsonb);
end;
$$;

grant execute on function public.bulk_update_lead_status to authenticated;
grant execute on function public.bulk_assign_leads to authenticated;
grant execute on function public.bulk_update_lead_temperature to authenticated;
grant execute on function public.bulk_assign_webinar to authenticated;
grant execute on function public.bulk_add_lead_tag to authenticated;
grant execute on function public.bulk_add_to_call_queue to authenticated;
grant execute on function public.bulk_schedule_followup to authenticated;
