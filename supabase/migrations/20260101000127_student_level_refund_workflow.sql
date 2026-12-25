-- ---------------------------------------------------------------------------
-- Student-level refund workflow (replaces Finance's payment-by-payment
-- refund UI). Reuses the EXISTING refunds table/RLS/commission-clawback
-- logic from migration 112 -- no second refund system. A student-level
-- refund of amount X is allocated across the student's own 'paid' payments,
-- oldest first, each payment capped at its own remaining refundable balance,
-- and inserts ONE refunds row per payment actually touched (a refund row
-- always has a real payment_id, per the table's own not-null constraint).
--
-- app.process_refund_for_payment is the exact body public.process_refund
-- already had (migration 112) -- lifted out unchanged so both the original
-- single-payment entrypoint and the new student-level entrypoint share one
-- implementation, never duplicated.
-- ---------------------------------------------------------------------------

create function app.process_refund_for_payment(p_payment_id uuid, p_amount numeric, p_reason text, p_actor uuid)
returns refunds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_org_id uuid;
  v_already_refunded numeric;
  v_refund refunds;
  v_commission commissions;
  v_clawback boolean;
  v_reversal numeric;
  v_paid_so_far numeric;
  v_associate_id uuid;
begin
  select * into v_payment from payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'PAYMENT_NOT_FOUND: payment not found';
  end if;
  v_org_id := v_payment.organization_id;
  if v_org_id is distinct from app.current_organization_id() then
    raise exception 'PAYMENT_NOT_FOUND: payment not found in your organization';
  end if;

  select coalesce(sum(amount), 0) into v_already_refunded from refunds where payment_id = p_payment_id and status <> 'failed';
  if p_amount > (v_payment.amount - v_already_refunded) then
    raise exception 'REFUND_EXCEEDS_PAYMENT: refund of % exceeds the refundable balance of %', p_amount, (v_payment.amount - v_already_refunded);
  end if;

  insert into refunds (payment_id, amount, reason, status, refunded_by, refunded_at)
  values (p_payment_id, p_amount, p_reason, 'paid', p_actor, now())
  returning * into v_refund;

  if v_payment.student_course_id is not null then
    update student_courses set amount_paid = amount_paid - p_amount, updated_at = now() where id = v_payment.student_course_id;
    select associate_id into v_associate_id from students where id = (select student_id from student_courses where id = v_payment.student_course_id);
  end if;

  select * into v_commission from commissions where payment_id = p_payment_id;
  if v_commission.id is not null then
    select commission_clawback_on_refund into v_clawback from organization_billing_settings where organization_id = v_org_id;
    if v_commission.status <> 'paid' or coalesce(v_clawback, false) then
      v_reversal := round(p_amount * (v_commission.amount / nullif(v_commission.basis_amount, 0)), 2);
      if v_reversal is not null and v_reversal > 0 then
        insert into commission_transactions (commission_id, type, amount, notes, created_by)
        values (v_commission.id, 'reversal', v_reversal, coalesce(p_reason, 'Refund of ' || p_amount), p_actor);

        select v_commission.amount - coalesce(sum(case when t.type in ('payout', 'reversal') then t.amount else 0 end), 0)
          into v_paid_so_far
          from commission_transactions t where t.commission_id = v_commission.id;

        if v_paid_so_far <= 0 then
          update commissions set status = 'reversed', updated_at = now() where id = v_commission.id;
        end if;
      end if;
    end if;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, p_actor, 'refund_processed', 'refunds', v_refund.id,
    jsonb_build_object('payment_id', p_payment_id, 'payment_amount', v_payment.amount),
    jsonb_build_object('refund_amount', p_amount, 'reason', p_reason));

  perform app.emit_payment_event('refund.processed', v_org_id, v_associate_id, jsonb_build_object('payment_id', p_payment_id, 'refund_id', v_refund.id, 'amount', p_amount, 'student_course_id', v_payment.student_course_id));

  return v_refund;
end;
$$;

-- Thin wrapper: unchanged external signature/behaviour, just delegates to
-- the shared implementation above.
create or replace function public.process_refund(p_payment_id uuid, p_amount numeric, p_reason text default null)
returns refunds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to process refunds';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: refund amount must be positive';
  end if;
  return app.process_refund_for_payment(p_payment_id, p_amount, p_reason, v_actor);
end;
$$;

-- ---------------------------------------------------------------------------
-- The new student-level entrypoint: Finance enters ONE amount for the whole
-- enrollment; this allocates it across the student's own paid payments
-- (oldest first) so every refund row still points at a real payment, exactly
-- like before -- Finance just never has to pick which payment.
-- ---------------------------------------------------------------------------

create function public.process_student_refund(p_student_course_id uuid, p_amount numeric, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org_id uuid;
  v_net_refundable numeric;
  v_remaining numeric;
  v_chunk numeric;
  v_payment record;
  v_refund refunds;
  v_refund_ids uuid[] := '{}';
  v_payments_affected int := 0;
begin
  if v_actor is null or not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to process refunds';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: refund amount must be positive';
  end if;

  select sc.organization_id into v_org_id from student_courses sc where sc.id = p_student_course_id for update;
  if v_org_id is null then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found';
  end if;
  if v_org_id is distinct from app.current_organization_id() then
    raise exception 'ENROLLMENT_NOT_FOUND: enrollment not found in your organization';
  end if;

  select coalesce(sum(p.amount), 0) - coalesce((
    select sum(r.amount) from refunds r join payments p2 on p2.id = r.payment_id
    where p2.student_course_id = p_student_course_id and r.status <> 'failed'
  ), 0)
  into v_net_refundable
  from payments p
  where p.student_course_id = p_student_course_id and p.status = 'paid';

  if p_amount > v_net_refundable then
    raise exception 'REFUND_EXCEEDS_NET_PAID: refund of % exceeds this student''s net paid/refundable amount of %', p_amount, v_net_refundable;
  end if;

  v_remaining := p_amount;

  for v_payment in
    select p.id, p.amount, coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status <> 'failed'), 0) as already_refunded
    from payments p
    where p.student_course_id = p_student_course_id and p.status = 'paid'
    order by p.occurred_at asc, p.created_at asc
  loop
    exit when v_remaining <= 0;
    v_chunk := least(v_remaining, v_payment.amount - v_payment.already_refunded);
    if v_chunk > 0 then
      v_refund := app.process_refund_for_payment(v_payment.id, v_chunk, p_reason, v_actor);
      v_refund_ids := array_append(v_refund_ids, v_refund.id);
      v_payments_affected := v_payments_affected + 1;
      v_remaining := v_remaining - v_chunk;
    end if;
  end loop;

  if v_remaining > 0 then
    -- Should be unreachable given the v_net_refundable check above, but never
    -- silently swallow an under-allocation of real money.
    raise exception 'ALLOCATION_FAILED: could not allocate % of the requested refund across this student''s payments', v_remaining;
  end if;

  return jsonb_build_object(
    'student_course_id', p_student_course_id,
    'total_refunded', p_amount,
    'payments_affected', v_payments_affected,
    'refund_ids', to_jsonb(v_refund_ids)
  );
end;
$$;

revoke all on function public.process_student_refund from public, anon;
grant execute on function public.process_student_refund to authenticated;

-- ---------------------------------------------------------------------------
-- Full student financial profile for the refund workflow: identity,
-- associate, course, fee/paid/refunded/net/remaining, complete payment
-- history and complete refund history. SECURITY INVOKER -- every table this
-- touches (students/student_courses/courses/batches/payments/refunds/
-- profiles) already has its own RLS branch covering associate-own,
-- franchise/sub-franchise subtree, Finance (finance.payments.view) and
-- Admin, via app.can_access_student_course -- the same helper this whole
-- app already relies on, so this is naturally scoped for every role the
-- brief asks for (Associate/Finance/Admin/Main Franchise/Sub Franchise)
-- with zero new RLS.
-- ---------------------------------------------------------------------------

create function public.get_student_refund_profile(p_student_course_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'student_course_id', sc.id,
    'student_id', st.id,
    'student_name', st.name,
    'student_phone', st.phone,
    'student_email', st.email,
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_id', c.id,
    'course_name', c.name,
    'batch_name', b.name,
    'course_fee', sc.course_fee,
    'total_paid', coalesce((select sum(p.amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0),
    'total_refunded', coalesce((select sum(r.amount) from refunds r join payments p on p.id = r.payment_id where p.student_course_id = sc.id and r.status <> 'failed'), 0),
    'net_paid', sc.amount_paid,
    'remaining', greatest(sc.course_fee - sc.amount_paid, 0),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'amount', p.amount,
        'method', p.method,
        'status', p.status,
        'provider', p.provider,
        'reference', p.reference,
        'occurred_at', p.occurred_at,
        'refunded_amount', coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status <> 'failed'), 0)
      ) order by p.occurred_at desc)
      from payments p where p.student_course_id = sc.id
    ), '[]'::jsonb),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'payment_id', r.payment_id,
        'amount', r.amount,
        'reason', r.reason,
        'status', r.status,
        'refunded_at', r.refunded_at,
        'refunded_by_name', rp.full_name
      ) order by r.refunded_at desc nulls last, r.created_at desc)
      from refunds r
      join payments p on p.id = r.payment_id
      left join profiles rp on rp.id = r.refunded_by
      where p.student_course_id = sc.id
    ), '[]'::jsonb)
  )
  from student_courses sc
  join students st on st.id = sc.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles pr on pr.id = st.associate_id
  where sc.id = p_student_course_id and app.can_access_student_course(sc.id);
$$;

revoke all on function public.get_student_refund_profile from public, anon;
grant execute on function public.get_student_refund_profile to authenticated;
