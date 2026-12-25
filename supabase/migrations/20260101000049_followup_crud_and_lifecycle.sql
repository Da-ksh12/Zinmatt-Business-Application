-- ---------------------------------------------------------------------------
-- Follow-up CRUD + lifecycle RPCs. Same authorization shape as
-- public.create_lead() (Phase 3): SECURITY DEFINER because these do more
-- than RLS alone can express (validation, activity logging, next-action
-- awareness), but every one explicitly re-checks what RLS would have
-- checked anyway -- never a bare "trust the caller" SECURITY DEFINER.
-- ---------------------------------------------------------------------------

create function app.can_access_followup_target(p_lead_id uuid, p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    (p_lead_id is not null and (
      app.owns_lead(p_lead_id) or exists (
        select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)
      )
    ))
    or
    (p_student_id is not null and (
      app.owns_student(p_student_id) or exists (
        select 1 from students s where s.id = p_student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id)
      )
    ));
$$;

create function public.create_followup(
  p_lead_id      uuid default null,
  p_student_id   uuid default null,
  p_type         followup_type default 'general',
  p_title        text default null,
  p_description  text default null,
  p_scheduled_at timestamptz default null,
  p_due_at       timestamptz default null,
  p_priority     followup_priority default 'medium',
  p_assigned_to  uuid default null
)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org_id uuid := app.current_organization_id();
  v_target_owner uuid;
  v_followup followups;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_lead_id is null and p_student_id is null then
    raise exception 'INVALID_FOLLOWUP: a follow-up must reference a lead or a student';
  end if;
  if p_scheduled_at is null then
    raise exception 'INVALID_FOLLOWUP: scheduled_at is required';
  end if;
  if p_title is null or length(trim(p_title)) = 0 then
    raise exception 'INVALID_FOLLOWUP: title is required';
  end if;
  if not app.can_access_followup_target(p_lead_id, p_student_id) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to schedule a follow-up for this target';
  end if;

  select assigned_to into v_target_owner from leads where id = p_lead_id;
  if v_target_owner is null and p_student_id is not null then
    select associate_id into v_target_owner from students where id = p_student_id;
  end if;

  if p_assigned_to is not null and p_assigned_to <> v_actor and not (
    app.is_admin_or_above() or app.has_permission('followups.assign')
  ) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: not authorized to assign a follow-up to another user';
  end if;

  insert into followups (
    organization_id, lead_id, student_id, associate_id, type, reason, description,
    scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at
  ) values (
    v_org_id, p_lead_id, p_student_id, coalesce(p_assigned_to, v_target_owner, v_actor), p_type, trim(p_title), p_description,
    p_scheduled_at, p_due_at, p_priority, 'pending', 'manual', v_actor, v_actor, now()
  )
  returning * into v_followup;

  -- Keep leads.next_follow_up_at (Phase 3's cheap denormalized pointer, used
  -- by search_leads' filters) pointed at the soonest active follow-up.
  if p_lead_id is not null then
    update leads set next_follow_up_at = p_scheduled_at
    where id = p_lead_id and (next_follow_up_at is null or p_scheduled_at < next_follow_up_at);
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, v_actor, 'FOLLOWUP_CREATED', 'follow_up', v_followup.id, v_followup.reason,
    v_followup.reason || ' scheduled for ' || to_char(v_followup.scheduled_at, 'DD Mon, HH12:MI AM') || '.');

  return v_followup;
end;
$$;

grant execute on function public.create_followup to authenticated;

create function public.update_followup(
  p_id          uuid,
  p_title       text default null,
  p_description text default null,
  p_type        followup_type default null,
  p_priority    followup_priority default null
)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to edit this follow-up';
  end if;
  if v_followup.status in ('completed', 'cancelled') then
    raise exception 'INVALID_STATUS_TRANSITION: a % follow-up cannot be edited', v_followup.status;
  end if;

  update followups set
    reason = coalesce(nullif(trim(p_title), ''), reason),
    description = coalesce(p_description, description),
    type = coalesce(p_type, type),
    priority = coalesce(p_priority, priority),
    updated_at = now()
  where id = p_id
  returning * into v_followup;

  return v_followup;
end;
$$;

grant execute on function public.update_followup to authenticated;

-- ---------------------------------------------------------------------------
-- Reschedule: never delete+recreate -- updates the same row, guard trigger
-- (0047) handles status bookkeeping if status also needs to move (e.g. out
-- of 'missed' back to 'pending').
-- ---------------------------------------------------------------------------

create function public.reschedule_followup(p_id uuid, p_new_scheduled_at timestamptz, p_new_due_at timestamptz default null)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
  v_old_scheduled_at timestamptz;
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to reschedule this follow-up';
  end if;
  if v_followup.status in ('completed', 'cancelled') then
    raise exception 'INVALID_STATUS_TRANSITION: a % follow-up cannot be rescheduled', v_followup.status;
  end if;
  if p_new_scheduled_at is null then
    raise exception 'INVALID_FOLLOWUP: new scheduled time is required';
  end if;

  v_old_scheduled_at := v_followup.scheduled_at;

  update followups set
    scheduled_at = p_new_scheduled_at,
    due_at = coalesce(p_new_due_at, due_at),
    status = case when status in ('missed', 'overdue') then 'pending'::followup_status else status end,
    updated_at = now()
  where id = p_id
  returning * into v_followup;

  if v_followup.lead_id is not null then
    update leads set next_follow_up_at = p_new_scheduled_at where id = v_followup.lead_id;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_followup.organization_id, auth.uid(), 'FOLLOWUP_RESCHEDULED', 'follow_up', v_followup.id, v_followup.reason,
    format('Rescheduled from %s to %s.', to_char(v_old_scheduled_at, 'DD Mon HH12:MI AM'), to_char(p_new_scheduled_at, 'DD Mon HH12:MI AM')));

  return v_followup;
end;
$$;

grant execute on function public.reschedule_followup to authenticated;

-- ---------------------------------------------------------------------------
-- Snooze: a specific, named reschedule -- same underlying mechanism, its own
-- RPC so the frontend's "1 hour / later today / tomorrow / custom" options
-- map to one clear call, and so status moves through 'snoozed' explicitly
-- (see migration 0052 for the sweep that returns it to 'pending' once the
-- new time arrives -- the literal PENDING -> SNOOZED -> PENDING the brief
-- asks for).
-- ---------------------------------------------------------------------------

create function public.snooze_followup(p_id uuid, p_snooze_until timestamptz)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to snooze this follow-up';
  end if;
  if p_snooze_until is null or p_snooze_until <= now() then
    raise exception 'INVALID_FOLLOWUP: snooze time must be in the future';
  end if;

  update followups set
    status = 'snoozed',
    scheduled_at = p_snooze_until,
    snoozed_by = auth.uid(),
    updated_at = now()
  where id = p_id
  returning * into v_followup;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_followup.organization_id, auth.uid(), 'FOLLOWUP_SNOOZED', 'follow_up', v_followup.id, v_followup.reason,
    'Snoozed until ' || to_char(p_snooze_until, 'DD Mon, HH12:MI AM') || '.');

  return v_followup;
end;
$$;

grant execute on function public.snooze_followup to authenticated;

create function public.start_followup(p_id uuid)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to start this follow-up';
  end if;

  update followups set status = 'in_progress', updated_at = now() where id = p_id returning * into v_followup;
  return v_followup;
end;
$$;

grant execute on function public.start_followup to authenticated;

create function public.cancel_followup(p_id uuid, p_reason text default null)
returns followups
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to cancel this follow-up';
  end if;

  update followups set status = 'cancelled', cancelled_by = auth.uid(), cancel_reason = p_reason, updated_at = now()
  where id = p_id
  returning * into v_followup;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_followup.organization_id, auth.uid(), 'FOLLOWUP_CANCELLED', 'follow_up', v_followup.id, v_followup.reason,
    coalesce(p_reason, v_followup.reason || ' was cancelled.'));

  return v_followup;
end;
$$;

grant execute on function public.cancel_followup to authenticated;

-- ---------------------------------------------------------------------------
-- Complete + outcome + next-action confirmation (section 20). Two-call
-- design so "what happens next" is a real confirmation step, never a silent
-- background create:
--   1. public.suggest_next_followup(outcome, type) -- a pure lookup, tells
--      the frontend what to offer ("Schedule another call in 2 days?").
--   2. public.complete_followup(..., p_create_next => true/false, ...) --
--      the associate's actual, confirmed choice.
-- ---------------------------------------------------------------------------

create function public.suggest_next_followup(p_type followup_type, p_outcome text)
returns jsonb
language sql
stable
as $$
  select case
    when p_outcome = 'interested' then jsonb_build_object('type', 'call', 'delay_hours', 48, 'title', 'Follow up — interested')
    when p_outcome = 'call_back' then jsonb_build_object('type', 'call_back', 'delay_hours', 24, 'title', 'Callback requested')
    when p_outcome = 'no_answer' then jsonb_build_object('type', 'call_back', 'delay_hours', 6, 'title', 'Retry — no answer')
    when p_outcome = 'payment_promised' then jsonb_build_object('type', 'payment_reminder', 'delay_hours', 24, 'title', 'Payment follow-up')
    when p_outcome = 'payment_delayed' then jsonb_build_object('type', 'payment_reminder', 'delay_hours', 72, 'title', 'Payment follow-up')
    when p_outcome = 'no_show' then jsonb_build_object('type', 'webinar_followup', 'delay_hours', 24, 'title', 'Webinar no-show follow-up')
    when p_outcome in ('not_interested', 'wrong_number', 'converted', 'payment_received', 'unable_to_pay') then null
    else null
  end;
$$;

grant execute on function public.suggest_next_followup to authenticated;

create function public.complete_followup(
  p_id                uuid,
  p_outcome           text default null,
  p_notes             text default null,
  p_create_next       boolean default false,
  p_next_type         followup_type default null,
  p_next_scheduled_at timestamptz default null,
  p_next_title        text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
  v_next followups;
  v_actor uuid := auth.uid();
begin
  select * into v_followup from followups where id = p_id;
  if v_followup.id is null then
    raise exception 'LEAD_NOT_FOUND: follow-up not found';
  end if;
  if not (v_followup.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to complete this follow-up';
  end if;

  update followups set
    status = 'completed', completed_by = v_actor, outcome = p_outcome, notes = coalesce(p_notes, notes), updated_at = now()
  where id = p_id
  returning * into v_followup;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_followup.organization_id, v_actor, 'FOLLOWUP_COMPLETED', 'follow_up', v_followup.id, v_followup.reason,
    v_followup.reason || coalesce(' — outcome: ' || p_outcome, '') || '.');

  if p_create_next and p_next_scheduled_at is not null then
    -- Never a duplicate of an already-active follow-up for the same target.
    if not exists (
      select 1 from followups
      where status in ('pending', 'in_progress', 'snoozed')
        and coalesce(lead_id, '00000000-0000-0000-0000-000000000000') = coalesce(v_followup.lead_id, '00000000-0000-0000-0000-000000000000')
        and coalesce(student_id, '00000000-0000-0000-0000-000000000000') = coalesce(v_followup.student_id, '00000000-0000-0000-0000-000000000000')
        and (lead_id is not null or student_id is not null)
    ) then
      insert into followups (
        organization_id, lead_id, student_id, associate_id, type, reason,
        scheduled_at, priority, status, source, source_entity_id, created_by, assigned_by, assigned_at
      ) values (
        v_followup.organization_id, v_followup.lead_id, v_followup.student_id, v_followup.associate_id,
        coalesce(p_next_type, 'call'), coalesce(p_next_title, 'Follow-up'),
        p_next_scheduled_at, v_followup.priority, 'pending', 'system_generated', v_followup.id, v_actor, v_actor, now()
      )
      returning * into v_next;

      if v_next.lead_id is not null then
        update leads set next_follow_up_at = v_next.scheduled_at where id = v_next.lead_id;
      end if;
    end if;
  end if;

  return jsonb_build_object('followup', to_jsonb(v_followup), 'next_followup', case when v_next.id is not null then to_jsonb(v_next) else null end);
end;
$$;

grant execute on function public.complete_followup to authenticated;

comment on function public.complete_followup is
  'Outcome-driven next-follow-up creation only ever happens when the caller '
  'explicitly confirms it (p_create_next) with an actual scheduled_at -- '
  'never silently, and never a duplicate of an already-active follow-up for '
  'the same lead/student (section 24).';
