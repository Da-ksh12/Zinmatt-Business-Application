-- ---------------------------------------------------------------------------
-- students_select/students_update are gated through app.can_access_org_unit
-- directly (not can_access_student_course, migration 0111's extension point) --
-- Finance needs its own explicit visibility here too, so it can search/select
-- a student when recording a manual payment, exactly like the existing
-- Payments search flow associates/admin already use (brief section 12/23:
-- reuse existing search, do not build a parallel student system). Finance
-- gets read-only visibility only -- students_update (editing a student's own
-- profile fields) stays admin/associate-owner only, unchanged.
-- ---------------------------------------------------------------------------

drop policy students_select on students;
create policy students_select on students for select using (
  organization_id = app.current_organization_id()
  and (
    associate_id = app.current_user_id()
    or app.can_access_org_unit(org_unit_id, organization_id)
    or app.has_permission('finance.payments.view')
  )
);

-- payments_select's org-wide branch only recognizes admin/super_admin --
-- Finance needs the same org-wide reach (all payments, reconciled or not,
-- matching migration 0108's "revenue counts the moment it's received"
-- principle) via its own permission key, not by inheriting admin.
drop policy payments_select on payments;
create policy payments_select on payments for select using (
  (student_course_id is not null and app.can_access_student_course(student_course_id))
  or associate_id = app.current_user_id()
  or app.can_access_org_unit(null, organization_id)
  or (app.has_permission('finance.payments.view') and organization_id = app.current_organization_id())
);

-- ---------------------------------------------------------------------------
-- Every manual payment now gets an audit_logs row regardless of who records
-- it (associate or Finance) -- this RPC never had one before (brief section
-- 24 requires it). Authorization is otherwise unchanged: can_access_student_course
-- already resolves true for Finance via its finance.payments.view grant
-- (migration 0111), so no separate Finance-only payment RPC is needed --
-- reusing the one existing path exactly (brief section 26).
-- ---------------------------------------------------------------------------

create or replace function public.record_payment(
  p_student_course_id uuid,
  p_amount            numeric,
  p_method             payment_method,
  p_installment_id     uuid default null,
  p_reference          text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_student_id uuid;
  v_associate_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not app.can_access_student_course(p_student_course_id) then
    raise exception 'Not authorized to record a payment for this student';
  end if;
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), p_installment_id, p_reference);
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');

  select s.id, s.associate_id into v_student_id, v_associate_id
    from students s join student_courses sc on sc.student_id = s.id where sc.id = p_student_course_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_payment.organization_id, auth.uid(), 'manual_payment_recorded', 'payments', v_payment.id,
    jsonb_build_object('student_id', v_student_id, 'associate_id', v_associate_id, 'amount', p_amount, 'method', p_method));

  perform events.emit('payment.received', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  perform app.emit_payment_event('payment.recorded', v_payment.organization_id, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount
  ));
  return v_payment;
end;
$$;

-- ---------------------------------------------------------------------------
-- Finance Panel dashboard -- real aggregates only, same posture as
-- get_admin_dashboard_summary (0084/0108).
-- ---------------------------------------------------------------------------

create function public.get_finance_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total_collected', (
      select coalesce(sum(amount), 0) from payments where organization_id = app.current_organization_id() and status = 'paid'
    ),
    'collected_today', (
      select coalesce(sum(amount), 0) from payments
      where organization_id = app.current_organization_id() and status = 'paid'
        and occurred_at >= app.ist_day_start(now()) and occurred_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'outstanding', (
      select coalesce(sum(course_fee - amount_paid), 0) from student_courses
      where organization_id = app.current_organization_id() and status = 'active'
    ),
    'pending_collections', (
      select coalesce(sum(expected_amount), 0) from payment_expectations
      where organization_id = app.current_organization_id() and status in ('pending', 'in_progress')
    ),
    'total_refunds', (
      select coalesce(sum(r.amount), 0) from refunds r join payments p on p.id = r.payment_id
      where p.organization_id = app.current_organization_id() and r.status = 'paid'
    ),
    'pending_refunds', (
      select coalesce(sum(r.amount), 0) from refunds r join payments p on p.id = r.payment_id
      where p.organization_id = app.current_organization_id() and r.status = 'pending'
    ),
    'commission_pending', (
      select coalesce(sum(
        c.amount + coalesce((select sum(case when t.type in ('payout','reversal') then -t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0)
      ), 0)
      from commissions c where c.organization_id = app.current_organization_id() and c.status = 'pending'
    ),
    'commission_transferred', (
      select coalesce(sum(t.amount), 0) from commission_transactions t
      join commissions c on c.id = t.commission_id
      where c.organization_id = app.current_organization_id() and t.type = 'payout'
    ),
    'students_tools_eligible', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'eligible'
    ),
    'students_tools_provided', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'provided'
    )
  );
$$;

revoke all on function public.get_finance_dashboard_summary from public, anon;
grant execute on function public.get_finance_dashboard_summary to authenticated;
