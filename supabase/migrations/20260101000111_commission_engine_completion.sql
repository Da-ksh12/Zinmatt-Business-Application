-- ---------------------------------------------------------------------------
-- The commission engine (commission_rules/commissions/commission_transactions,
-- app.calculate_commission, migration 0010) has been live in the schema and
-- already wired into enroll_student/record_payment since Phase 1 -- but it
-- has NEVER produced a single row in production, because no organization-
-- wide default commission_rules row has ever existed. app.resolve_commission_rule
-- returns null with no rule configured, so app.calculate_commission has
-- always short-circuited to "no rule applies". This seeds the brief's 40%
-- default and adds the two RPCs needed to manage it going forward.
-- ---------------------------------------------------------------------------

insert into commission_rules (organization_id, name, basis, rate, trigger_event, created_by)
select id, 'Default commission rate', 'percentage', 40, 'on_payment', null
from organizations
where not exists (
  select 1 from commission_rules cr where cr.organization_id = organizations.id and cr.associate_id is null and cr.course_id is null
);

-- ---------------------------------------------------------------------------
-- Admin changes the org-wide default rate. Never mutates the existing rule's
-- rate in place -- deactivates it and inserts a new row instead, so:
--   (a) every commissions row already created keeps the rule_id/basis_amount/
--       amount it was actually calculated with (historical commissions never
--       silently change, brief section 2), and
--   (b) "when was it changed / who changed it" (brief section 1) is answered
--       by this table's own created_at/created_by -- no extra audit columns
--       needed, though an audit_logs row is still written for the general
--       audit trail (brief section 24).
-- ---------------------------------------------------------------------------

create function public.set_commission_default_rate(p_rate numeric, p_name text default 'Default commission rate')
returns commission_rules
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_old commission_rules;
  v_rule commission_rules;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can change the commission rate';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_rate is null or p_rate < 0 or p_rate > 100 then
    raise exception 'INVALID_RATE: commission rate must be a number between 0 and 100';
  end if;

  select * into v_old from commission_rules
    where organization_id = v_org_id and associate_id is null and course_id is null and is_active
    order by created_at desc limit 1;

  update commission_rules
    set is_active = false, effective_to = current_date, updated_at = now()
    where organization_id = v_org_id and associate_id is null and course_id is null and is_active;

  insert into commission_rules (organization_id, name, basis, rate, trigger_event, created_by)
  values (v_org_id, p_name, 'percentage', p_rate, 'on_payment', auth.uid())
  returning * into v_rule;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, auth.uid(), 'commission_rate_changed', 'commission_rules', v_rule.id,
    jsonb_build_object('previous_rate', v_old.rate), jsonb_build_object('new_rate', p_rate));

  return v_rule;
end;
$$;

revoke all on function public.set_commission_default_rate from public, anon;
grant execute on function public.set_commission_default_rate to authenticated;

create function public.get_commission_default_rate()
returns commission_rules
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select * from commission_rules
  where organization_id = app.current_organization_id() and associate_id is null and course_id is null and is_active
  order by created_at desc limit 1;
$$;

revoke all on function public.get_commission_default_rate from public, anon;
grant execute on function public.get_commission_default_rate to authenticated;

-- ---------------------------------------------------------------------------
-- Finance transfers a lump sum against an associate's pending commission.
-- Applied oldest-first across individual commissions rows, since a single
-- commissions row can be PARTIALLY covered (over-transfer prevention, brief
-- section 4) -- the true remaining balance on any row is always computed
-- from the commission_transactions ledger (amount minus payouts plus
-- reversals), never a separately-mutated "amount remaining" column, so it
-- stays correct no matter how many partial transfers/refund reversals have
-- already touched it.
-- ---------------------------------------------------------------------------

create function public.transfer_commission(p_associate_id uuid, p_amount numeric, p_reference text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_actor uuid := auth.uid();
  v_remaining numeric := p_amount;
  v_row record;
  v_apply numeric;
  v_total_pending numeric;
  v_results jsonb := '[]'::jsonb;
begin
  if v_actor is null or not (app.has_permission('finance.commission.transfer') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to transfer commission';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT: transfer amount must be positive';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org_id and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;

  select coalesce(sum(
    c.amount + coalesce((select sum(case when t.type = 'payout' then -t.amount when t.type = 'reversal' then -t.amount else 0 end)
                          from commission_transactions t where t.commission_id = c.id), 0)
  ), 0) into v_total_pending
  from commissions c
  where c.associate_id = p_associate_id and c.organization_id = v_org_id and c.status = 'pending';

  if p_amount > v_total_pending then
    raise exception 'OVER_TRANSFER: requested amount % exceeds pending commission of %', p_amount, v_total_pending;
  end if;

  for v_row in
    select c.id,
      c.amount + coalesce((select sum(case when t.type = 'payout' then -t.amount when t.type = 'reversal' then -t.amount else 0 end)
                            from commission_transactions t where t.commission_id = c.id), 0) as pending
    from commissions c
    where c.associate_id = p_associate_id and c.organization_id = v_org_id and c.status = 'pending'
    order by c.created_at asc
    for update
  loop
    exit when v_remaining <= 0;
    if v_row.pending <= 0 then continue; end if;
    v_apply := least(v_remaining, v_row.pending);

    insert into commission_transactions (commission_id, type, amount, notes, created_by)
    values (v_row.id, 'payout', v_apply, p_reference, v_actor);

    if v_apply >= v_row.pending then
      update commissions set status = 'paid', updated_at = now() where id = v_row.id;
    end if;

    v_results := v_results || jsonb_build_object('commission_id', v_row.id, 'applied', v_apply);
    v_remaining := v_remaining - v_apply;
  end loop;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, v_actor, 'commission_transferred', 'commissions', p_associate_id,
    jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount, 'reference', p_reference));

  perform app.emit_payment_event('commission.transferred', v_org_id, p_associate_id, jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount));

  return jsonb_build_object('associate_id', p_associate_id, 'amount_transferred', p_amount, 'applied', v_results);
end;
$$;

revoke all on function public.transfer_commission from public, anon;
grant execute on function public.transfer_commission to authenticated;

-- ---------------------------------------------------------------------------
-- Per-associate commission summary -- the numbers the brief's Associate
-- Commission Panel and Finance Panel both need. Ledger-computed (never a
-- stored running total), scoped by the same RLS the commissions table
-- already enforces (associate sees their own; admin/finance see org-wide).
-- ---------------------------------------------------------------------------

create function public.get_commission_summary(p_associate_id uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with target as (
    select coalesce(p_associate_id, auth.uid()) as associate_id
  ),
  ledger as (
    select c.id, c.amount, c.status,
      coalesce((select sum(case when t.type = 'payout' then t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0) as paid_out,
      coalesce((select sum(case when t.type = 'reversal' then t.amount else 0 end) from commission_transactions t where t.commission_id = c.id), 0) as reversed
    from commissions c, target
    where c.associate_id = target.associate_id and c.organization_id = app.current_organization_id()
  )
  select jsonb_build_object(
    'associate_id', (select associate_id from target),
    'total_commission', coalesce((select sum(amount - reversed) from ledger), 0),
    'transferred', coalesce((select sum(paid_out) from ledger), 0),
    'pending', coalesce((select sum(amount - reversed - paid_out) from ledger where status = 'pending'), 0),
    'reversed', coalesce((select sum(reversed) from ledger), 0)
  );
$$;

revoke all on function public.get_commission_summary from public, anon;
grant execute on function public.get_commission_summary to authenticated;

-- Extends visibility for the payment/refund/student-course tables Finance
-- needs (payments, refunds, payment_plans, installments, student_progress --
-- everything gated through can_access_student_course) WITHOUT touching
-- app.can_access_org_unit itself, which would also hand finance access to
-- unrelated tables (leads, webinars, calls, associate management) that have
-- nothing to do with its remit (brief section 22/23: "Finance should not
-- automatically receive Admin permissions").
create or replace function app.can_access_student_course(p_student_course_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from student_courses sc join students s on s.id = sc.student_id
    where sc.id = p_student_course_id
      and (
        s.associate_id = auth.uid()
        or app.can_access_org_unit(s.org_unit_id, s.organization_id)
        or (app.has_permission('finance.payments.view') and s.organization_id = app.current_organization_id())
      )
  );
$$;

drop policy commissions_select on commissions;
create policy commissions_select on commissions for select using (
  associate_id = auth.uid()
  or (app.is_admin_or_above() and organization_id = app.current_organization_id())
  or (app.has_permission('finance.commission.view') and organization_id = app.current_organization_id())
);

drop policy commission_transactions_select on commission_transactions;
create policy commission_transactions_select on commission_transactions for select using (
  exists (select 1 from commissions c where c.id = commission_transactions.commission_id
    and (c.associate_id = auth.uid() or app.is_admin_or_above() or app.has_permission('finance.commission.view')))
);
