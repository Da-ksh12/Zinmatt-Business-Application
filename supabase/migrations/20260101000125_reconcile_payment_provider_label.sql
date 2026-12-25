-- ---------------------------------------------------------------------------
-- Tools Department / Finance Manual Payment phase: app.reconcile_payment's
-- audit log detail hardcoded "Razorpay payment of ... reconciled", but this
-- RPC is provider-agnostic and now also reconciles MANUAL pending payments
-- recorded via record_pending_payment (migration 121). Use the payment's own
-- provider so the audit trail stays accurate for both cases.
-- ---------------------------------------------------------------------------

create or replace function app.reconcile_payment(p_payment_id uuid, p_student_course_id uuid, p_actor uuid)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_remaining numeric;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  if v_payment.student_course_id is not null then
    raise exception 'ALREADY_RECONCILED: this payment is already linked to an enrollment';
  end if;

  select course_fee - amount_paid into v_remaining from student_courses where id = p_student_course_id for update;
  if v_remaining is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  if v_payment.amount > v_remaining then
    raise exception 'AMOUNT_EXCEEDS_BALANCE: this payment (%) exceeds the remaining balance (%)', v_payment.amount, v_remaining;
  end if;

  update payments set student_course_id = p_student_course_id, updated_at = now() where id = p_payment_id
  returning * into v_payment;

  update student_courses
    set amount_paid = amount_paid + v_payment.amount,
        status = case when amount_paid + v_payment.amount >= course_fee then 'completed'::student_status else status end,
        updated_at = now()
    where id = p_student_course_id;

  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_payment.organization_id, p_actor, 'payment_reconciled', 'payment', v_payment.id, null,
    initcap(v_payment.provider) || ' payment of ' || v_payment.amount || ' reconciled to an enrollment.');

  perform events.emit('payment.updated', jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ), v_payment.organization_id);
  perform app.emit_payment_event('payment.updated', v_payment.organization_id, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', v_payment.amount
  ));

  return v_payment;
end;
$$;
