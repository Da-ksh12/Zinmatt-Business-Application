-- ---------------------------------------------------------------------------
-- Phase 7: the scheduled/notification pieces. Everything time-based here
-- goes through pg_cron (matching the established "no external scheduler"
-- rule from migration 0016) and every sweep is idempotent via a stamped
-- flag, same pattern as followups.overdue_notified / webinars.starting_notified.
-- ---------------------------------------------------------------------------

-- app.record_payment (0007, extended in 0059) gets one more thing: a
-- "payment recorded" notification (brief section 18) for the enrollment's
-- owning associate. Full body reproduced from 0059 with that one addition.
create or replace function app.record_payment(
  p_student_course_id uuid,
  p_amount            numeric,
  p_method            payment_method,
  p_recorded_by       uuid,
  p_installment_id    uuid default null,
  p_reference         text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_remaining numeric;
  v_installment installments;
  v_org_id uuid;
  v_associate_id uuid;
  v_student_id uuid;
  v_student_name text;
begin
  select sc.course_fee - sc.amount_paid, s.organization_id, s.associate_id, s.id, s.name
    into v_remaining, v_org_id, v_associate_id, v_student_id, v_student_name
    from student_courses sc join students s on s.id = sc.student_id
    where sc.id = p_student_course_id
    for update of sc;
  if v_remaining is null then
    raise exception 'Unknown student_course %', p_student_course_id;
  end if;
  if p_amount > v_remaining then
    raise exception 'Payment of % exceeds remaining balance of %', p_amount, v_remaining;
  end if;

  insert into payments (student_course_id, installment_id, amount, method, recorded_by, reference, organization_id, associate_id, provider)
  values (p_student_course_id, p_installment_id, p_amount, p_method, p_recorded_by, p_reference, v_org_id, v_associate_id, 'manual')
  returning * into v_payment;

  if p_installment_id is not null then
    select * into v_installment from installments where id = p_installment_id for update;
  else
    select * into v_installment from installments
      where payment_plan_id = (select id from payment_plans where student_course_id = p_student_course_id)
        and status in ('upcoming', 'due', 'overdue')
      order by position asc
      limit 1
      for update;
  end if;

  if v_installment.id is not null and p_amount >= v_installment.amount then
    update installments set status = 'paid', paid_at = now() where id = v_installment.id;
  end if;

  update student_courses
    set amount_paid = amount_paid + p_amount,
        status = case when amount_paid + p_amount >= course_fee then 'completed'::student_status else status end,
        updated_at = now()
    where id = p_student_course_id;

  if v_associate_id is not null then
    insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
    values (v_org_id, v_associate_id, 'payment.recorded', 'Payment recorded',
      'Rs ' || p_amount || ' recorded for ' || v_student_name || '.', 'student', v_student_id);
  end if;

  return v_payment;
end;
$$;

-- ---------------------------------------------------------------------------
-- app.sweep_followup_overdue (0016, rewritten in 0052) gets one more thing:
-- when the newly-overdue followup has a linked payment_expectations row,
-- also emit payment_expectation.overdue + a notification (brief sections
-- 8/18/20). Full body reproduced from 0052 with that addition; the "never
-- mutates status" behavior itself is completely unchanged.
-- ---------------------------------------------------------------------------

create or replace function app.sweep_followup_overdue()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_expectation payment_expectations;
begin
  for r in
    update followups set overdue_notified = true
    where status in ('pending', 'in_progress')
      and overdue_notified = false
      and coalesce(due_at, scheduled_at) < now()
    returning *
  loop
    perform events.emit('followup.overdue', jsonb_build_object(
      'followup_id', r.id, 'associate_id', r.associate_id, 'lead_id', r.lead_id, 'student_id', r.student_id
    ), r.organization_id);
    insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
    values (r.organization_id, null, 'FOLLOWUP_OVERDUE', 'follow_up', r.id, r.reason, r.reason || ' is now overdue.');

    select * into v_expectation from payment_expectations where followup_id = r.id;
    if v_expectation.id is not null then
      perform events.emit('payment_expectation.overdue', jsonb_build_object(
        'payment_expectation_id', v_expectation.id, 'student_id', r.student_id, 'associate_id', r.associate_id,
        'expected_amount', v_expectation.expected_amount
      ), r.organization_id);
      perform app.emit_payment_event('payment_expectation.overdue', r.organization_id, r.associate_id, jsonb_build_object(
        'payment_expectation_id', v_expectation.id, 'student_id', r.student_id
      ));
      if r.associate_id is not null then
        insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
        values (r.organization_id, r.associate_id, 'payment_expectation.overdue', 'Payment collection overdue',
          case when v_expectation.expected_amount is not null
            then 'Rs ' || v_expectation.expected_amount || ' overdue from ' || (select name from students where id = r.student_id)
            else 'A payment follow-up for ' || (select name from students where id = r.student_id) || ' is overdue'
          end,
          'student', r.student_id);
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Upcoming-collection notification (brief section 18): fires exactly once,
-- the day before expected_date, for a still-pending expectation.
-- ---------------------------------------------------------------------------

create function app.sweep_payment_expectation_upcoming()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in
    update payment_expectations set upcoming_notified = true
    where status in ('pending', 'in_progress')
      and upcoming_notified = false
      and expected_date = (app.ist_day_start(now()))::date + 1
    returning *
  loop
    if r.associate_id is not null then
      insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
      values (r.organization_id, r.associate_id, 'payment_expectation.upcoming', 'Upcoming expected collection',
        case when r.expected_amount is not null
          then 'Rs ' || r.expected_amount || ' expected tomorrow from ' || (select name from students where id = r.student_id)
          else 'A payment is expected tomorrow from ' || (select name from students where id = r.student_id)
        end,
        'student', r.student_id);
    end if;
    perform app.emit_payment_event('payment_expectation.updated', r.organization_id, r.associate_id, jsonb_build_object('payment_expectation_id', r.id));
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The 27/28-day reminder (brief section 5/6/7): a still-incomplete
-- enrollment whose most recent payment is >=27 days old, with no existing
-- active follow-up for that student yet (dedup, section 6), gets exactly
-- one bare 'payment_reminder' follow-up -- never an amount, never a payment,
-- never an EMI, never an enrollment. Idempotent via
-- payments.reminder_generated_at (migration 0063), stamped the moment this
-- fires so re-running the sweep is always a no-op for that payment.
-- ---------------------------------------------------------------------------

create function app.sweep_payment_reminders()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_followup followups;
begin
  for r in
    select distinct on (sc.id)
      sc.id as student_course_id, sc.student_id, s.organization_id, s.associate_id, s.name as student_name,
      p.id as payment_id
    from student_courses sc
    join students s on s.id = sc.student_id
    join payments p on p.student_course_id = sc.id
    where sc.amount_paid < sc.course_fee
      and sc.status = 'active'
      and s.associate_id is not null
      and p.status = 'paid'
      and p.reminder_generated_at is null
      and ((app.ist_day_start(now()))::date - (p.occurred_at at time zone 'Asia/Kolkata')::date) >= 27
      and not exists (
        select 1 from followups f where f.student_id = s.id and f.status in ('pending', 'in_progress', 'snoozed')
      )
    order by sc.id, p.occurred_at desc
  loop
    insert into followups (
      organization_id, student_id, associate_id, type, reason,
      scheduled_at, due_at, priority, status, source
    ) values (
      r.organization_id, r.student_id, r.associate_id, 'payment_reminder', 'Payment follow-up due',
      now(), now(), 'medium', 'pending', 'system_generated'
    )
    returning * into v_followup;

    update payments set reminder_generated_at = now() where id = r.payment_id;

    insert into notifications (organization_id, user_id, type, title, body, entity_type, entity_id)
    values (r.organization_id, r.associate_id, 'payment_reminder.due', 'Payment follow-up due',
      'Payment follow-up due for ' || r.student_name, 'student', r.student_id);
  end loop;
end;
$$;

comment on function app.sweep_payment_reminders is
  'Creates AT MOST one bare payment_reminder followup per eligible '
  'enrollment (~27+ days since its last payment, still incomplete, no '
  'active followup already) -- never an amount, never a payment_expectations '
  'row, never a payment, never an EMI. app.on_followup_change (0051/0065) '
  'still fires followup.created/next_action.changed for it like any other '
  'followup insert.';

select cron.schedule('sweep-payment-reminders', '17 3 * * *', $$select app.sweep_payment_reminders();$$);
select cron.schedule('sweep-payment-expectation-upcoming', '23 3 * * *', $$select app.sweep_payment_expectation_upcoming();$$);
