-- ---------------------------------------------------------------------------
-- Finance must be able to record a payment before a student record exists
-- (brief section 15/18: "do not create a fake student record... implement
-- the correct relationship"). The correct relationship already exists: an
-- unreconciled Razorpay payment (student_course_id null, associate_id set)
-- already flows through listUnreconciledPayments() -> the Associate's
-- "New Payments" list -> EnrollStudentModal's reconcilePayment prop. This
-- migration just allows a MANUAL payment to use that same, already-built
-- path -- no new payment system, no fake student.
-- ---------------------------------------------------------------------------

alter table payments drop constraint payments_manual_requires_enrollment;
alter table payments add constraint payments_manual_requires_enrollment
  check (provider <> 'manual' or student_course_id is not null or associate_id is not null);

create function public.record_pending_payment(
  p_associate_id uuid,
  p_amount       numeric,
  p_method       payment_method,
  p_reference    text default null,
  p_occurred_at  timestamptz default now(),
  p_student_name  text default null,
  p_student_phone text default null,
  p_student_email text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org_id uuid := app.current_organization_id();
  v_payment payments;
begin
  if v_actor is null or not (app.has_permission('finance.payments.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to record payments';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: amount must be positive';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org_id and role = 'associate' and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;

  insert into payments (
    student_course_id, amount, method, status, reference, occurred_at,
    organization_id, associate_id, provider, currency,
    payer_name, payer_email, payer_phone
  ) values (
    null, p_amount, p_method, 'paid', p_reference, coalesce(p_occurred_at, now()),
    v_org_id, p_associate_id, 'manual', 'INR',
    nullif(trim(coalesce(p_student_name, '')), ''), nullif(trim(coalesce(p_student_email, '')), ''), nullif(trim(coalesce(p_student_phone, '')), '')
  )
  returning * into v_payment;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, v_actor, 'pending_payment_recorded', 'payments', v_payment.id,
    jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount, 'method', p_method, 'has_student_details', p_student_name is not null));

  perform app.emit_payment_event('payment.received', v_org_id, p_associate_id, jsonb_build_object('payment_id', v_payment.id, 'amount', p_amount, 'reconciled', false));
  perform app.create_notification(
    v_org_id, p_associate_id, 'payment.received', 'New Payment Requiring Student Details',
    'Rs ' || p_amount || ' recorded via ' || p_method::text || ' -- complete the student enrollment to attach it.',
    'payment', v_payment.id, 'high'
  );

  return v_payment;
end;
$$;

revoke all on function public.record_pending_payment from public, anon;
grant execute on function public.record_pending_payment to authenticated;
