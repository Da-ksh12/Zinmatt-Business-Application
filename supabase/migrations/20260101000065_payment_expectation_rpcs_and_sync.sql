-- ---------------------------------------------------------------------------
-- Phase 7 RPCs + the trigger extension that keeps payment_expectations in
-- sync with its linked followup. Same shape as every prior phase: `app.*`
-- does the work, a thin `public.*` wrapper re-implements the RLS-equivalent
-- check explicitly, every function sets search_path itself from the start.
-- ---------------------------------------------------------------------------

create function app.create_payment_expectation(
  p_student_course_id uuid,
  p_expected_amount    numeric,
  p_expected_date      date,
  p_priority           followup_priority default 'medium',
  p_reason             text default null,
  p_notes              text default null,
  p_actor              uuid default null
)
returns payment_expectations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student_course student_courses;
  v_student students;
  v_followup followups;
  v_expectation payment_expectations;
  v_title text;
  v_scheduled_at timestamptz;
begin
  if p_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_expected_date is null then
    raise exception 'INVALID_EXPECTATION: expected_date is required';
  end if;
  if p_expected_amount is not null and p_expected_amount <= 0 then
    raise exception 'INVALID_EXPECTATION: expected_amount must be positive';
  end if;

  select * into v_student_course from student_courses where id = p_student_course_id;
  if v_student_course.id is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  select * into v_student from students where id = v_student_course.student_id;
  if v_student.associate_id is null then
    -- followups.associate_id is NOT NULL -- a student with no owning
    -- associate has nothing to assign the companion followup to.
    raise exception 'NO_ASSOCIATE: this student has no assigned associate to own the collection follow-up';
  end if;

  v_title := coalesce(nullif(trim(p_reason), ''), case when p_expected_amount is not null then 'Collect Rs ' || p_expected_amount else 'Payment follow-up' end);
  -- Midnight UTC on a date is NOT midnight IST -- interpret the expected date
  -- as an Asia/Kolkata wall-clock moment (10 AM, a reasonable default
  -- collection-call time) and store the resulting UTC instant, matching
  -- app.ist_day_start's idiom (migration 0050).
  v_scheduled_at := (p_expected_date + time '10:00') at time zone 'Asia/Kolkata';

  insert into followups (
    organization_id, student_id, associate_id, type, reason, description,
    scheduled_at, due_at, priority, status, source, created_by, assigned_by, assigned_at
  ) values (
    v_student.organization_id, v_student.id, v_student.associate_id, 'emi_collection', v_title, p_notes,
    v_scheduled_at, v_scheduled_at, p_priority, 'pending', 'manual', p_actor, p_actor, now()
  )
  returning * into v_followup;

  insert into payment_expectations (
    organization_id, student_id, student_course_id, associate_id, followup_id,
    expected_amount, expected_date, reason, notes, created_by
  ) values (
    v_student.organization_id, v_student.id, p_student_course_id, v_student.associate_id, v_followup.id,
    p_expected_amount, p_expected_date, p_reason, p_notes, p_actor
  )
  returning * into v_expectation;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_student.organization_id, p_actor, 'payment_expectation_created', 'student', v_student.id, v_student.name,
    'Expected collection of ' || coalesce('Rs ' || p_expected_amount, '(amount not yet decided)') || ' on ' || to_char(p_expected_date, 'DD Mon YYYY') || '.');

  perform events.emit('payment_expectation.created', jsonb_build_object(
    'payment_expectation_id', v_expectation.id, 'student_id', v_student.id, 'student_course_id', p_student_course_id,
    'expected_amount', p_expected_amount, 'expected_date', p_expected_date, 'associate_id', v_student.associate_id
  ), v_student.organization_id);
  perform app.emit_payment_event('payment_expectation.created', v_student.organization_id, v_student.associate_id, jsonb_build_object(
    'payment_expectation_id', v_expectation.id, 'student_id', v_student.id, 'student_course_id', p_student_course_id
  ));

  return v_expectation;
end;
$$;

create function public.create_payment_expectation(
  p_student_course_id uuid,
  p_expected_amount    numeric,
  p_expected_date      date,
  p_priority           followup_priority default 'medium',
  p_reason             text default null,
  p_notes              text default null
)
returns payment_expectations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.can_access_student_course(p_student_course_id) then
    raise exception 'ENROLLMENT_ACCESS_DENIED: not authorized to create a payment expectation for this enrollment';
  end if;
  return app.create_payment_expectation(p_student_course_id, p_expected_amount, p_expected_date, p_priority, p_reason, p_notes, auth.uid());
end;
$$;

revoke all on function public.create_payment_expectation from public, anon;
grant execute on function public.create_payment_expectation to authenticated;

-- ---------------------------------------------------------------------------
-- Editing: only the financial fields (amount/reason/notes) -- a date change
-- is a reschedule, and goes through the existing public.reschedule_followup
-- (migration 0049), synced back here by the trigger below, rather than a
-- second "move the date" code path.
-- ---------------------------------------------------------------------------

create function app.update_payment_expectation(
  p_id              uuid,
  p_expected_amount numeric default null,
  p_reason          text default null,
  p_notes           text default null,
  p_actor           uuid default null
)
returns payment_expectations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expectation payment_expectations;
begin
  select * into v_expectation from payment_expectations where id = p_id;
  if v_expectation.id is null then
    raise exception 'EXPECTATION_NOT_FOUND: payment expectation not found';
  end if;
  if v_expectation.status in ('completed', 'cancelled') then
    raise exception 'INVALID_STATUS: a % expectation cannot be edited', v_expectation.status;
  end if;
  if p_expected_amount is not null and p_expected_amount <= 0 then
    raise exception 'INVALID_EXPECTATION: expected_amount must be positive';
  end if;

  update payment_expectations set
    expected_amount = coalesce(p_expected_amount, expected_amount),
    reason = coalesce(nullif(trim(p_reason), ''), reason),
    notes = coalesce(p_notes, notes),
    updated_at = now()
  where id = p_id
  returning * into v_expectation;

  if p_expected_amount is not null and p_reason is null then
    update followups set reason = 'Collect Rs ' || p_expected_amount, updated_at = now() where id = v_expectation.followup_id;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_expectation.organization_id, p_actor, 'payment_expectation_modified', 'student', v_expectation.student_id, null,
    'Expected collection updated to Rs ' || coalesce(v_expectation.expected_amount::text, '(amount not yet decided)') || '.');

  perform events.emit('payment_expectation.updated', jsonb_build_object(
    'payment_expectation_id', v_expectation.id, 'expected_amount', v_expectation.expected_amount
  ), v_expectation.organization_id);
  perform app.emit_payment_event('payment_expectation.updated', v_expectation.organization_id, v_expectation.associate_id, jsonb_build_object(
    'payment_expectation_id', v_expectation.id
  ));

  return v_expectation;
end;
$$;

create function public.update_payment_expectation(
  p_id              uuid,
  p_expected_amount numeric default null,
  p_reason          text default null,
  p_notes           text default null
)
returns payment_expectations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_expectation payment_expectations;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  select * into v_expectation from payment_expectations where id = p_id;
  if v_expectation.id is null then
    raise exception 'EXPECTATION_NOT_FOUND: payment expectation not found';
  end if;
  if not (v_expectation.associate_id = app.current_user_id() or app.is_admin_or_above()) then
    raise exception 'EXPECTATION_ACCESS_DENIED: not authorized to edit this payment expectation';
  end if;
  return app.update_payment_expectation(p_id, p_expected_amount, p_reason, p_notes, auth.uid());
end;
$$;

revoke all on function public.update_payment_expectation from public, anon;
grant execute on function public.update_payment_expectation to authenticated;

-- Cancelling an expectation goes through public.cancel_followup (0049) --
-- the trigger below syncs status/cancelled_at back onto payment_expectations,
-- so there is no separate public.cancel_payment_expectation at all.

-- ---------------------------------------------------------------------------
-- WhatsApp: manual, user-initiated sharing only (brief section 19). Records
-- that the action was *initiated*, never that a message was delivered --
-- there is no WhatsApp Business API integration to confirm delivery with.
-- ---------------------------------------------------------------------------

create function public.log_whatsapp_initiated(p_student_id uuid default null, p_lead_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_entity_type text;
  v_entity_id uuid;
  v_entity_name text;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_student_id is null and p_lead_id is null then
    raise exception 'INVALID_TARGET: a student or lead is required';
  end if;

  if p_student_id is not null then
    if not (
      app.owns_student(p_student_id)
      or exists (select 1 from students s where s.id = p_student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))
    ) then
      raise exception 'ACCESS_DENIED: not authorized for this student';
    end if;
    select organization_id, name into v_org_id, v_entity_name from students where id = p_student_id;
    v_entity_type := 'student';
    v_entity_id := p_student_id;
  else
    if not (
      app.owns_lead(p_lead_id)
      or exists (select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
    ) then
      raise exception 'ACCESS_DENIED: not authorized for this lead';
    end if;
    select organization_id, name into v_org_id, v_entity_name from leads where id = p_lead_id;
    v_entity_type := 'lead';
    v_entity_id := p_lead_id;
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, auth.uid(), 'whatsapp_initiated', v_entity_type, v_entity_id, v_entity_name, 'WhatsApp action initiated (not a delivery confirmation).');
end;
$$;

revoke all on function public.log_whatsapp_initiated from public, anon;
grant execute on function public.log_whatsapp_initiated to authenticated;

-- ---------------------------------------------------------------------------
-- Sync trigger extension: app.on_followup_change() (migration 0051) gets one
-- more responsibility -- mirroring status/expected_date onto a linked
-- payment_expectations row, if one exists (a plain `update ... where
-- followup_id = new.id` safely no-ops otherwise). This is what makes
-- complete_followup/cancel_followup/snooze_followup/reschedule_followup
-- (all unchanged) and app.sweep_followup_missed (unchanged) automatically
-- keep payment_expectations correct with zero new lifecycle RPCs. Full body
-- reproduced from 0051 with exactly the additions marked below.
-- ---------------------------------------------------------------------------

create or replace function app.on_followup_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event text;
begin
  if tg_op = 'INSERT' then
    perform app.emit_followup_event('followup.created', new, jsonb_build_object('type', new.type, 'scheduled_at', new.scheduled_at));
    return new;
  end if;

  if new.associate_id is distinct from old.associate_id then
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (new.organization_id, auth.uid(), 'FOLLOWUP_REASSIGNED', 'follow_up', new.id, new.reason,
      'Reassigned to ' || coalesce((select full_name from profiles where id = new.associate_id), 'Unassigned') || '.');
    perform app.emit_followup_event('followup.assigned', new, jsonb_build_object('from', old.associate_id, 'to', new.associate_id));
    -- Phase 7 addition: keep the linked expectation's associate in step.
    update payment_expectations set associate_id = new.associate_id, updated_at = now() where followup_id = new.id;
  end if;

  if new.status is distinct from old.status then
    v_event := case new.status
      when 'in_progress' then 'followup.started'
      when 'completed' then 'followup.completed'
      when 'cancelled' then 'followup.cancelled'
      when 'missed' then 'followup.missed'
      when 'snoozed' then 'followup.snoozed'
      when 'pending' then 'followup.updated'
      else null
    end;
    if v_event is not null then
      perform app.emit_followup_event(v_event, new, jsonb_build_object('from', old.status, 'to', new.status));
    end if;
    if new.status = 'missed' then
      insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
      values (new.organization_id, null, 'FOLLOWUP_MISSED', 'follow_up', new.id, new.reason, new.reason || ' was missed.');
    end if;

    -- Phase 7 addition: mirror status onto a linked payment_expectations row
    -- (in_progress collapses to pending -- not a meaningful state for a
    -- financial expectation), stamping completed_at/cancelled_at the same
    -- way the followup guard trigger (0047) already stamps the followup
    -- itself, and emit the payment_expectation.* companion event.
    update payment_expectations set
      status = case new.status when 'in_progress' then 'pending'::followup_status else new.status end,
      completed_at = case when new.status = 'completed' then now() else completed_at end,
      cancelled_at = case when new.status = 'cancelled' then now() else cancelled_at end,
      updated_at = now()
    where followup_id = new.id;

    if exists (select 1 from payment_expectations where followup_id = new.id) and new.status in ('completed', 'cancelled', 'missed', 'snoozed') then
      perform events.emit('payment_expectation.updated', jsonb_build_object('followup_id', new.id, 'status', new.status), new.organization_id);
      perform app.emit_payment_event('payment_expectation.updated', new.organization_id, new.associate_id, jsonb_build_object('followup_id', new.id, 'status', new.status));

      -- "Follow-up completed" notification (brief section 18) -- scoped to
      -- payment-linked follow-ups only, so this doesn't change Phase 5's
      -- deliberate choice to not notify on every plain 'call' completion.
      if new.status = 'completed' and new.associate_id is not null then
        insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
        values (new.organization_id, new.associate_id, 'followup.completed', 'Follow-up completed',
          new.reason || ' marked complete.', 'follow_up', new.id);
      end if;
    end if;
  elsif new.scheduled_at is distinct from old.scheduled_at then
    perform app.emit_followup_event('followup.rescheduled', new, jsonb_build_object('from', old.scheduled_at, 'to', new.scheduled_at));
    -- Phase 7 addition: a reschedule moves the expected date too. Convert to
    -- Asia/Kolkata wall-clock first -- a plain ::date cast would use the
    -- session's (UTC) timezone and could land on the wrong calendar day.
    update payment_expectations set expected_date = (new.scheduled_at at time zone 'Asia/Kolkata')::date, updated_at = now() where followup_id = new.id;
  end if;

  if new.status is distinct from old.status or new.scheduled_at is distinct from old.scheduled_at then
    perform app.emit_followup_event('next_action.changed', new, '{}'::jsonb);
  end if;

  return new;
end;
$$;

alter publication supabase_realtime add table payment_expectations;
