-- ---------------------------------------------------------------------------
-- Wires up the existing (dormant since Phase 1) `refunds` table. Never
-- deletes or mutates the original payment row -- amount_paid on the
-- enrollment is reduced by the refunded amount, and the payment itself
-- stays exactly as it was (brief section 15/16: immutable financial
-- history). Commission is adjusted per the org's configured clawback policy
-- (organization_billing_settings.commission_clawback_on_refund, migration 0110).
-- ---------------------------------------------------------------------------

create function public.process_refund(p_payment_id uuid, p_amount numeric, p_reason text default null)
returns refunds
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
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
  if v_actor is null or not (app.has_permission('finance.refunds.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to process refunds';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: refund amount must be positive';
  end if;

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
  values (p_payment_id, p_amount, p_reason, 'paid', v_actor, now())
  returning * into v_refund;

  if v_payment.student_course_id is not null then
    update student_courses set amount_paid = amount_paid - p_amount, updated_at = now() where id = v_payment.student_course_id;
    select associate_id into v_associate_id from students where id = (select student_id from student_courses where id = v_payment.student_course_id);
  end if;

  -- Commission clawback: reduce the commission tied to this exact payment,
  -- proportional to the refunded share. Pending commission is always
  -- reduced; already-transferred ('paid') commission only if the org has
  -- explicitly opted into clawback.
  select * into v_commission from commissions where payment_id = p_payment_id;
  if v_commission.id is not null then
    select commission_clawback_on_refund into v_clawback from organization_billing_settings where organization_id = v_org_id;
    if v_commission.status <> 'paid' or coalesce(v_clawback, false) then
      v_reversal := round(p_amount * (v_commission.amount / nullif(v_commission.basis_amount, 0)), 2);
      if v_reversal is not null and v_reversal > 0 then
        insert into commission_transactions (commission_id, type, amount, notes, created_by)
        values (v_commission.id, 'reversal', v_reversal, coalesce(p_reason, 'Refund of ' || p_amount), v_actor);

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
  values (v_org_id, v_actor, 'refund_processed', 'refunds', v_refund.id,
    jsonb_build_object('payment_id', p_payment_id, 'payment_amount', v_payment.amount),
    jsonb_build_object('refund_amount', p_amount, 'reason', p_reason));

  perform app.emit_payment_event('refund.processed', v_org_id, v_associate_id, jsonb_build_object('payment_id', p_payment_id, 'refund_id', v_refund.id, 'amount', p_amount));

  return v_refund;
end;
$$;

revoke all on function public.process_refund from public, anon;
grant execute on function public.process_refund to authenticated;

-- Payment + net-paid + refund history for one payment (used by the refund
-- workflow UI to show "select the relevant payment" with its already-
-- refunded amount, and by the student profile to show REFUNDED/PARTIALLY
-- REFUNDED status without exposing every raw refunds row separately).
create function public.list_refunds_for_payment(p_payment_id uuid)
returns setof refunds
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select r.* from refunds r
  join payments p on p.id = r.payment_id
  where r.payment_id = p_payment_id and app.can_access_student_course(p.student_course_id)
  order by r.created_at desc;
$$;

revoke all on function public.list_refunds_for_payment from public, anon;
grant execute on function public.list_refunds_for_payment to authenticated;
