-- ---------------------------------------------------------------------------
-- Real bug caught by testing Phase 7 against production: app.create_payment_expectation
-- set followups.due_at equal to scheduled_at at creation time. Every other
-- follow-up in this schema leaves due_at NULL unless a genuinely distinct
-- deadline is needed, relying on app.followup_due_at()'s
-- coalesce(due_at, scheduled_at) to fall through to scheduled_at. But
-- public.reschedule_followup (migration 0049, unchanged) only updates
-- scheduled_at unless a new due_at is explicitly passed -- so a plain
-- reschedule left due_at pointing at the OLD date, and
-- app.sweep_followup_overdue's own coalesce(due_at, scheduled_at) check
-- (migration 0052) kept reading that stale future due_at, silently never
-- flagging a rescheduled-into-the-past payment expectation as overdue.
--
-- Fixed by no longer setting due_at at creation -- it now behaves exactly
-- like every other follow-up's due_at (null unless a real distinct deadline
-- exists), so a reschedule and the overdue sweep both stay correct. Full
-- body reproduced from 0065 with that one line removed.
-- ---------------------------------------------------------------------------

create or replace function app.create_payment_expectation(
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
    raise exception 'NO_ASSOCIATE: this student has no assigned associate to own the collection follow-up';
  end if;

  v_title := coalesce(nullif(trim(p_reason), ''), case when p_expected_amount is not null then 'Collect Rs ' || p_expected_amount else 'Payment follow-up' end);
  v_scheduled_at := (p_expected_date + time '10:00') at time zone 'Asia/Kolkata';

  insert into followups (
    organization_id, student_id, associate_id, type, reason, description,
    scheduled_at, priority, status, source, created_by, assigned_by, assigned_at
  ) values (
    v_student.organization_id, v_student.id, v_student.associate_id, 'emi_collection', v_title, p_notes,
    v_scheduled_at, p_priority, 'pending', 'manual', p_actor, p_actor, now()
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
