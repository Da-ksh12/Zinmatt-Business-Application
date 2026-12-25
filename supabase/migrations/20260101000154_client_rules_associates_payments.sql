-- The client's list of 16 December, part 1: associates, enrollment, manual payments, TDS.

alter table organization_billing_settings add column if not exists tds_no_pan_percent numeric(5,2) not null default 20;

-- TDS: the higher rate without a PAN, otherwise the associate's own rate or the standard one.
create or replace function app.tds_rate(p_org uuid, p_associate uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when not exists (select 1 from associate_bank_accounts b where b.user_id = p_associate and coalesce(btrim(b.pan), '') <> '')
      then coalesce((select tds_no_pan_percent from organization_billing_settings where organization_id = p_org), 20)
    else coalesce((select ap.tds_percent from associate_profiles ap where ap.user_id = p_associate),
                  (select tds_percent from organization_billing_settings where organization_id = p_org), 2)
  end
$$;

create or replace function public.tds_rate_for(p_associate_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when exists (select 1 from app.associate_directory() d where d.user_id = p_associate_id and d.visible)
      then app.tds_rate(app.current_organization_id(), p_associate_id)
    else coalesce((select tds_percent from organization_billing_settings where organization_id = app.current_organization_id()), 2)
  end
$$;
revoke all on function public.tds_rate_for(uuid) from public, anon;
grant execute on function public.tds_rate_for(uuid) to authenticated;

-- A reference number is used once. Payments the gateway reports carry the gateway's own id and are left alone,
-- so a typed duplicate can never stop a real online payment from being recorded.
create or replace function app.check_payment_reference()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.reference := nullif(btrim(new.reference), '');
  if new.reference is null or new.provider <> 'manual' then
    return new;
  end if;
  if tg_op = 'UPDATE' and lower(new.reference) is not distinct from lower(btrim(old.reference)) then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ref:' || new.organization_id::text || ':' || lower(new.reference), 0));
  if exists (select 1 from payments p where p.organization_id = new.organization_id and p.id <> new.id and lower(btrim(p.reference)) = lower(new.reference)) then
    raise exception 'DUPLICATE_REFERENCE: reference number % is already used on another payment', new.reference;
  end if;
  return new;
end;
$$;
drop trigger if exists payments_unique_reference on payments;
create trigger payments_unique_reference before insert or update of reference on payments
  for each row execute function app.check_payment_reference();


CREATE OR REPLACE FUNCTION app.pay_commission(p_associate_id uuid, p_amount numeric, p_reference text, p_method text, p_batch uuid)
 RETURNS commission_payouts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org_id uuid := app.current_organization_id();
  v_actor uuid := auth.uid();
  v_remaining numeric := p_amount;
  v_row record;
  v_apply numeric;
  v_total_pending numeric;
  v_rate numeric;
  v_tds numeric;
  v_payout commission_payouts;
  v_name text;
  v_pan text;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: transfer amount must be positive, with at most 2 decimals';
  end if;
  select pr.full_name into v_name from organization_members om join profiles pr on pr.id = om.user_id
  where om.user_id = p_associate_id and om.organization_id = v_org_id and om.role = 'associate';
  if v_name is null then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('commission:' || p_associate_id::text, 0));
  select coalesce(sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                            where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0)), 0)
    into v_total_pending
  from commissions c where c.associate_id = p_associate_id and c.organization_id = v_org_id;
  if p_amount > v_total_pending then
    raise exception 'OVER_TRANSFER: % is more than the % pending for %', p_amount, v_total_pending, v_name;
  end if;
  -- An associate's own rate (set by an admin) wins over the organisation's.
  v_rate := app.tds_rate(v_org_id, p_associate_id);
  select pan into v_pan from associate_bank_accounts where user_id = p_associate_id;
  v_tds := round(p_amount * v_rate / 100, 2);
  insert into commission_payouts (organization_id, associate_id, slip_number, gross_amount, tds_rate, tds_amount, net_amount, method, reference, batch_id, created_by, associate_pan)
  values (v_org_id, p_associate_id, app.next_slip_number(v_org_id), p_amount, v_rate, v_tds, p_amount - v_tds,
          coalesce(p_method, 'bank_transfer'), nullif(trim(coalesce(p_reference, '')), ''), p_batch, v_actor, v_pan)
  returning * into v_payout;

  -- Money already paid on since-refunded payments is recovered first.
  for v_row in
    select c.id,
      c.amount - coalesce((select sum(t.amount) from commission_transactions t
                           where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) as balance
    from commissions c
    where c.associate_id = p_associate_id and c.organization_id = v_org_id
    order by (c.amount - coalesce((select sum(t.amount) from commission_transactions t
                                   where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0) >= 0), c.created_at
    for update
  loop
    if v_row.balance < 0 then
      v_apply := v_row.balance;
    elsif v_row.balance > 0 and v_remaining > 0 then
      v_apply := least(v_remaining, v_row.balance);
    else
      continue;
    end if;
    insert into commission_transactions (commission_id, type, amount, notes, created_by, payout_id)
    values (v_row.id, 'payout', v_apply,
      case when v_apply < 0 then 'Recovered from a transfer: refunded after it was paid' else v_payout.reference end, v_actor, v_payout.id);
    perform app.refresh_commission_status(v_row.id);
    v_remaining := v_remaining - v_apply;
  end loop;
  if v_remaining <> 0 then
    raise exception 'ALLOCATION_FAILED: could not allocate % of this transfer', v_remaining;
  end if;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, v_actor, 'commission_transferred', 'commission_payouts', v_payout.id,
    jsonb_build_object('associate_id', p_associate_id, 'gross', p_amount, 'tds', v_tds, 'net', v_payout.net_amount, 'slip', v_payout.slip_number));
  perform app.create_notification(v_org_id, p_associate_id, 'commission.transferred', 'Commission paid',
    'Rs ' || v_payout.net_amount || ' paid (Rs ' || p_amount || ' less TDS Rs ' || v_tds || '). Slip ' || v_payout.slip_number || '.', 'commission', v_payout.id);
  perform app.emit_payment_event('commission.transferred', v_org_id, p_associate_id, jsonb_build_object('associate_id', p_associate_id, 'amount', p_amount));
  return v_payout;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.enroll_student(p_course_id uuid, p_lead_id uuid DEFAULT NULL::uuid, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_batch_id uuid DEFAULT NULL::uuid, p_course_fee numeric DEFAULT NULL::numeric, p_associate_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text, p_initial_payment jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text := app.current_role()::text;
  v_payment_id uuid := nullif(p_initial_payment ->> 'payment_id', '')::uuid;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  if p_lead_id is not null and not (
    app.owns_lead(p_lead_id)
    or exists (select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
  ) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to enroll this lead';
  end if;

  if p_batch_id is not null and not exists (select 1 from batches where id = p_batch_id and course_id = p_course_id) then
    raise exception 'INVALID_BATCH: that batch belongs to another course';
  end if;

  if v_role = 'associate' then
    if v_payment_id is null then
      raise exception 'ENROLL_FROM_PAYMENT: enroll a student from a received payment, under Payments';
    end if;
    if p_batch_id is null then
      raise exception 'BATCH_REQUIRED: choose the batch number';
    end if;
    p_course_fee := null;
    -- the lead with this number, if there is one, becomes this student
    if p_lead_id is null then
      v_phone := coalesce(nullif(trim(p_phone), ''), (select payer_phone from payments where id = v_payment_id));
      select l.id into p_lead_id from leads l
      where l.organization_id = app.current_organization_id() and l.assigned_to = auth.uid()
        and l.status not in ('converted', 'not_interested', 'lost') and app.phone_key(l.phone) = app.phone_key(v_phone)
      order by l.created_at limit 1;
    end if;
  end if;

  if p_associate_id is not null and p_associate_id <> auth.uid() and not (app.is_admin_or_above()
      or (v_role in ('franchise', 'sub_franchise')
          and app.can_access_org_unit(app.member_org_unit_id(p_associate_id, app.current_organization_id()), app.current_organization_id()))) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: not authorized to enroll a student for another associate';
  end if;

  return app.enroll_student(p_course_id, p_lead_id, p_name, p_phone, p_email, p_batch_id, p_course_fee, p_associate_id, p_notes, p_initial_payment, auth.uid());
end;
$function$
;

CREATE OR REPLACE FUNCTION public.convert_lead_to_student(p_lead_id uuid, p_course_id uuid, p_batch_id uuid DEFAULT NULL::uuid, p_course_fee numeric DEFAULT NULL::numeric, p_installments jsonb DEFAULT NULL::jsonb)
 RETURNS students
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if app.current_role()::text = 'associate' then
    raise exception 'ENROLL_FROM_PAYMENT: enroll a student from a received payment, under Payments';
  end if;
  -- app.owns_lead / app.can_access_org_unit gate this the same way the
  -- leads_update RLS policy would -- enforced explicitly here since this
  -- SECURITY DEFINER wrapper otherwise bypasses RLS entirely.
  if not (
    app.owns_lead(p_lead_id)
    or exists (select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
  ) then
    raise exception 'Not authorized to convert this lead';
  end if;
  return app.convert_lead_to_student(p_lead_id, p_course_id, auth.uid(), p_batch_id, p_course_fee, p_installments);
end;
$function$
;

drop function if exists public.record_pending_payment(uuid, numeric, payment_method, text, timestamptz, text, text, text);

CREATE OR REPLACE FUNCTION public.record_pending_payment(p_associate_id uuid, p_amount numeric, p_method payment_method, p_reference text DEFAULT NULL::text, p_occurred_at timestamp with time zone DEFAULT now(), p_student_name text DEFAULT NULL::text, p_student_phone text DEFAULT NULL::text, p_student_email text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS payments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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

  if nullif(btrim(coalesce(p_reference, '')), '') is null then
    raise exception 'REFERENCE_REQUIRED: enter the reference number';
  end if;
  if nullif(btrim(coalesce(p_student_name, '')), '') is null then
    raise exception 'INVALID_STUDENT: enter the student name';
  end if;
  if length(regexp_replace(coalesce(p_student_phone, ''), '\D', '', 'g')) < 10 then
    raise exception 'INVALID_STUDENT: enter a mobile number of at least 10 digits';
  end if;

  insert into payments (
    student_course_id, amount, method, status, reference, occurred_at,
    organization_id, associate_id, provider, currency, notes, recorded_by,
    payer_name, payer_email, payer_phone
  ) values (
    null, p_amount, p_method, 'paid', p_reference, coalesce(p_occurred_at, now()),
    v_org_id, p_associate_id, 'manual', 'INR', nullif(trim(coalesce(p_notes, '')), ''), v_actor,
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
$function$
;

CREATE OR REPLACE FUNCTION public.record_student_payment(p_student_course_id uuid, p_amount numeric, p_method payment_method, p_reference text DEFAULT NULL::text, p_occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text)
 RETURNS payments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_payment payments;
  v_org uuid;
begin
  if auth.uid() is null or not (app.has_permission('finance.payments.create') or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: not authorized to record payments';
  end if;
  select organization_id into v_org from student_courses where id = p_student_course_id;
  if v_org is distinct from app.current_organization_id() then
    raise exception 'UNAUTHORIZED: student not found';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: amount must be positive';
  end if;
  if p_occurred_at > now() + interval '1 day' then
    raise exception 'INVALID_DATE: the payment date is in the future';
  end if;
  if nullif(btrim(coalesce(p_reference, '')), '') is null then
    raise exception 'REFERENCE_REQUIRED: enter the reference number';
  end if;
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), null, nullif(trim(coalesce(p_reference, '')), ''));
  update payments set occurred_at = coalesce(p_occurred_at, occurred_at), notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = v_payment.id returning * into v_payment;
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'manual_payment_recorded', 'payments', v_payment.id,
    jsonb_build_object('student_course_id', p_student_course_id, 'amount', p_amount, 'method', p_method));
  perform app.emit_payment_event('payment.recorded', v_org, v_payment.associate_id, jsonb_build_object(
    'payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  return v_payment;
end;
$function$
;

drop function public.list_payment_ledger(date, date, uuid, uuid, uuid, uuid, uuid, text, text, text, text, boolean, text, integer, integer);

CREATE OR REPLACE FUNCTION public.list_payment_ledger(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_main_franchise_id uuid DEFAULT NULL::uuid, p_sub_franchise_id uuid DEFAULT NULL::uuid, p_associate_id uuid DEFAULT NULL::uuid, p_student_id uuid DEFAULT NULL::uuid, p_course_id uuid DEFAULT NULL::uuid, p_method text DEFAULT NULL::text, p_source text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_refund_status text DEFAULT NULL::text, p_student_details_pending boolean DEFAULT NULL::boolean, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_payment_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with base as (
  select
    p.id,
    p.occurred_at,
    p.amount,
    p.method::text as method,
    p.provider as source,
    p.status::text as status,
    p.reference,
    p.notes,
    p.student_course_id,
    p.associate_id,
    p.recorded_by,
    p.organization_id,
    sc.student_id,
    sc.course_id,
    coalesce(st.name, p.payer_name) as student_name,
    coalesce(st.phone, p.payer_phone) as student_phone,
    a.full_name as associate_name,
    ap.employee_code as associate_code,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name,
    (p.student_course_id is null) as student_details_pending,
    case
      when p.student_course_id is not null and p.amount >= sc.course_fee then 'full'
      when p.installment_id is not null or exists (select 1 from payment_plans pp where pp.student_course_id = p.student_course_id) then 'emi'
      else 'other'
    end as payment_type,
    coalesce(rf.total, 0) as refunded_amount
  from payments p
  left join student_courses sc on sc.id = p.student_course_id
  left join students st on st.id = sc.student_id
  left join profiles a on a.id = p.associate_id
  left join associate_profiles ap on ap.user_id = p.associate_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  left join (
    select r.payment_id, sum(r.amount) as total from refunds r where r.status <> 'failed' group by r.payment_id
  ) rf on rf.payment_id = p.id
  where p.organization_id = app.current_organization_id()
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    and (p_main_franchise_id is null or mf.id = p_main_franchise_id)
    and (p_sub_franchise_id is null or sf.id = p_sub_franchise_id)
    and (p_associate_id is null or p.associate_id = p_associate_id)
    and (p_student_id is null or sc.student_id = p_student_id)
    and (p_course_id is null or sc.course_id = p_course_id)
    and (p_method is null or p.method::text = p_method)
    and (p_source is null or p.provider = p_source)
    and (p_status is null or p.status::text = p_status)
    and (p_student_details_pending is null or (p.student_course_id is null) = p_student_details_pending)
    and (
      p_search is null or p_search = ''
      or coalesce(st.name, p.payer_name, '') ilike '%' || p_search || '%'
      or coalesce(st.phone, p.payer_phone, '') ilike '%' || p_search || '%'
      or coalesce(p.reference, '') ilike '%' || p_search || '%'
      or coalesce(a.full_name, '') ilike '%' || p_search || '%'
    )
),
filtered as (
  select b.* from base b
  where (p_refund_status is null
     or (case when b.refunded_amount <= 0 then 'none' when b.refunded_amount >= b.amount then 'refunded' else 'partially_refunded' end) = p_refund_status)
    and (p_payment_type is null or b.payment_type = p_payment_type)
),
totals as (
  select count(*) as total,
         coalesce(sum(amount), 0) as total_amount,
         coalesce(sum(refunded_amount), 0) as total_refunded
  from filtered
),
page as (
  select f.* from filtered f
  order by f.occurred_at desc, f.id
  limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
)
select jsonb_build_object(
  'total', (select total from totals),
  'total_amount', (select total_amount from totals),
  'total_refunded', (select total_refunded from totals),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', pg.id,
      'occurred_at', pg.occurred_at,
      'amount', pg.amount,
      'method', pg.method,
      'source', pg.source,
      'source_label', case
        when pg.source = 'razorpay' then 'RAZORPAY'
        when app.org_role_of(pg.recorded_by, pg.organization_id) in ('finance', 'admin', 'super_admin') then 'FINANCE MANUAL'
        else 'MANUAL'
      end,
      'status', pg.status,
      'reference', pg.reference,
      'notes', pg.notes,
      'student_course_id', pg.student_course_id,
      'student_id', pg.student_id,
      'student_name', pg.student_name,
      'student_phone', pg.student_phone,
      'course_name', c.name,
      'associate_id', pg.associate_id,
      'associate_name', pg.associate_name,
      'associate_code', pg.associate_code,
      'main_franchise_id', pg.main_franchise_id,
      'main_franchise_name', pg.main_franchise_name,
      'sub_franchise_id', pg.sub_franchise_id,
      'sub_franchise_name', pg.sub_franchise_name,
      'created_by_name', case
        when pg.source = 'razorpay' then 'Razorpay'
        when pg.recorded_by is null then 'Unknown'
        else coalesce(rb.full_name, 'Finance team')
      end,
      'student_details_pending', pg.student_details_pending,
      'payment_type', pg.payment_type,
      'refunded_amount', pg.refunded_amount,
      'refund_status', case
        when pg.refunded_amount <= 0 then 'none'
        when pg.refunded_amount >= pg.amount then 'refunded'
        else 'partially_refunded'
      end
    ) order by pg.occurred_at desc, pg.id)
    from page pg
    left join courses c on c.id = pg.course_id
    left join profiles rb on rb.id = pg.recorded_by
  ), '[]'::jsonb)
);
$function$
;

revoke all on function public.list_payment_ledger from public, anon;
grant execute on function public.list_payment_ledger to authenticated;

drop function if exists public.assign_payment_link(uuid, text, text);

CREATE OR REPLACE FUNCTION public.assign_payment_link(p_associate_id uuid, p_payment_link_url text, p_provider_payment_link_id text DEFAULT NULL::text, p_activate boolean DEFAULT true)
 RETURNS razorpay_payment_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org_id uuid := app.current_organization_id();
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.current_role()::text = 'finance') then
    raise exception 'UNAUTHORIZED: only an admin can assign a Razorpay payment link';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org_id and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: target user is not an active member of this organization';
  end if;
  if p_payment_link_url is null or length(trim(p_payment_link_url)) = 0 then
    raise exception 'INVALID_PAYMENT_LINK: a payment link URL is required';
  end if;

  if p_activate then
    -- The partial unique index (razorpay_payment_links_active_associate_idx)
    -- only allows one 'active' row per associate -- deactivate the old one
    -- first so reassigning a replacement link is a normal, expected operation.
    update razorpay_payment_links set status = 'inactive', updated_at = now()
    where associate_id = p_associate_id and status = 'active';
  end if;

  insert into razorpay_payment_links (organization_id, associate_id, payment_link_url, provider_payment_link_id, status, created_by)
  values (
    v_org_id, p_associate_id, trim(p_payment_link_url), nullif(trim(coalesce(p_provider_payment_link_id, '')), ''),
    case when p_activate then 'active' else 'unverified' end,
    auth.uid()
  )
  returning * into v_link;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'payment_link_assigned', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('associate_id', p_associate_id, 'payment_link_url', v_link.payment_link_url, 'activated', p_activate));

  return v_link;
exception
  when unique_violation then
    raise exception 'DUPLICATE_PAYMENT_LINK: this payment link is already connected to another associate';
end;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_payment_link_verified(p_link_id uuid, p_verified boolean, p_provider_payment_link_id text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS razorpay_payment_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.current_role()::text = 'finance') then
    raise exception 'UNAUTHORIZED: only an admin can verify a Razorpay payment link';
  end if;

  select * into v_link from razorpay_payment_links where id = p_link_id and organization_id = app.current_organization_id();
  if v_link.id is null then
    raise exception 'PAYMENT_LINK_NOT_FOUND: payment link not found';
  end if;

  if p_verified then
    begin
      update razorpay_payment_links
        set -- status (active/inactive) is untouched -- verification is a
            -- separate dimension from whether the link is currently in use.
            provider_payment_link_id = coalesce(nullif(trim(coalesce(p_provider_payment_link_id, '')), ''), provider_payment_link_id),
            verified_at = now(),
            verified_by = auth.uid(),
            updated_at = now()
        where id = p_link_id
        returning * into v_link;
    exception
      when unique_violation then
        raise exception 'DUPLICATE_PAYMENT_LINK: this payment link is already connected to another associate';
    end;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, auth.uid(), 'payment_link_verification_attempted', 'razorpay_payment_links', v_link.id,
    jsonb_build_object('verified', p_verified, 'provider_payment_link_id', p_provider_payment_link_id, 'note', p_note));

  return v_link;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_payment_link_status(p_link_id uuid, p_status text)
 RETURNS razorpay_payment_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_link razorpay_payment_links;
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.current_role()::text = 'finance') then
    raise exception 'UNAUTHORIZED: only an admin can change a payment link''s status';
  end if;
  if p_status not in ('active', 'inactive') then
    raise exception 'INVALID_STATUS: status must be active or inactive';
  end if;

  select * into v_link from razorpay_payment_links where id = p_link_id and organization_id = app.current_organization_id();
  if v_link.id is null then
    raise exception 'PAYMENT_LINK_NOT_FOUND: payment link not found';
  end if;

  if p_status = 'active' then
    update razorpay_payment_links set status = 'inactive', updated_at = now()
    where associate_id = v_link.associate_id and status = 'active' and id <> p_link_id;
  end if;

  update razorpay_payment_links set status = p_status, updated_at = now() where id = p_link_id
  returning * into v_link;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, auth.uid(), 'payment_link_status_changed', 'razorpay_payment_links', v_link.id, jsonb_build_object('status', p_status));

  return v_link;
end;
$function$
;

drop policy razorpay_payment_links_select on razorpay_payment_links;
create policy razorpay_payment_links_select on razorpay_payment_links for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.is_admin_or_above() or app.current_role()::text = 'finance')
);

CREATE OR REPLACE FUNCTION public.save_bank_account(p_user_id uuid, p_account_holder text, p_account_number text, p_ifsc text, p_bank_name text, p_upi_id text, p_pan text)
 RETURNS associate_bank_accounts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_org uuid := app.current_organization_id();
  v_target uuid := coalesce(p_user_id, auth.uid());
  v_holder text := nullif(trim(coalesce(p_account_holder, '')), '');
  v_number text := nullif(regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g'), '');
  v_ifsc text := nullif(upper(trim(coalesce(p_ifsc, ''))), '');
  v_upi text := nullif(trim(coalesce(p_upi_id, '')), '');
  v_pan text := nullif(upper(trim(coalesce(p_pan, ''))), '');
  v_row associate_bank_accounts;
begin
  if app.current_user_id() is null or not (v_target = auth.uid() or app.is_admin_or_above()) then
    raise exception 'UNAUTHORIZED: you can only change your own bank details';
  end if;
  if not exists (select 1 from organization_members where user_id = v_target and organization_id = v_org and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: bank details are kept for associates';
  end if;
  if v_number is null and v_upi is null then
    raise exception 'INVALID_BANK: enter a bank account or a UPI ID';
  end if;
  if v_number is not null then
    if v_number !~ '^[0-9]{9,18}$' then
      raise exception 'INVALID_BANK: account number must be 9 to 18 digits';
    end if;
    if v_ifsc is null or v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
      raise exception 'INVALID_BANK: IFSC code looks wrong (example: HDFC0001234)';
    end if;
    if v_holder is null then
      raise exception 'INVALID_BANK: enter the account holder name';
    end if;
  end if;
  if v_upi is not null and v_upi !~ '^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$' then
    raise exception 'INVALID_BANK: UPI ID looks wrong (example: name@bank)';
  end if;
  if v_pan is null then
    raise exception 'PAN_REQUIRED: enter the PAN card number';
  end if;
  if v_pan is not null and v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then
    raise exception 'INVALID_BANK: PAN looks wrong (example: ABCDE1234F)';
  end if;

  insert into associate_bank_accounts (user_id, organization_id, account_holder, account_number, ifsc, bank_name, upi_id, pan, updated_at, updated_by)
  values (v_target, v_org, v_holder, v_number, v_ifsc, nullif(trim(coalesce(p_bank_name, '')), ''), v_upi, v_pan, now(), auth.uid())
  on conflict (user_id) do update set
    account_holder = excluded.account_holder, account_number = excluded.account_number, ifsc = excluded.ifsc,
    bank_name = excluded.bank_name, upi_id = excluded.upi_id, pan = excluded.pan, updated_at = now(), updated_by = auth.uid()
  returning * into v_row;

  -- A changed payout account is worth a trail; only the last digits are logged.
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'bank_details_changed', 'associate_bank_accounts', v_target,
    jsonb_build_object('account_last4', right(v_number, 4), 'ifsc', v_ifsc, 'has_upi', v_upi is not null));

  return v_row;
end;
$function$
;

-- the commission statement shows the rate that will really be taken
CREATE OR REPLACE FUNCTION public.commission_statement(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_associate_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
with me as (
  select app.current_organization_id() as org,
         app.current_user_id() as uid,
         app.is_admin_or_above() or app.has_permission('finance.commission.view') as sees_all
),
rate as (
  select coalesce((select tds_percent from organization_billing_settings where organization_id = (select org from me)), 2) as pct
),
visible as (
  select d.* from app.associate_directory() d
  where d.visible and (p_associate_id is null or d.user_id = p_associate_id)
),
ledger as (
  select c.associate_id, sc.student_id, c.basis_amount,
         app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as revenue,
         c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0) as commission,
         coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0) as paid_out,
         coalesce((select sum(t.amount * cp.tds_amount / nullif(cp.gross_amount, 0))
                   from commission_transactions t join commission_payouts cp on cp.id = t.payout_id
                   where t.commission_id = c.id and t.type = 'payout'), 0) as tds_taken
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  left join payments p on p.id = c.payment_id
  where c.organization_id = (select org from me)
    and c.associate_id in (select user_id from visible)
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
),
agg as (
  select associate_id,
         count(distinct student_id) filter (where revenue > 0) as students,
         sum(basis_amount) as received,
         sum(basis_amount - revenue) as refunded,
         sum(revenue) as revenue,
         sum(commission) as commission,
         sum(paid_out) as transferred,
         sum(commission - paid_out) as pending,
         round(sum(tds_taken), 2) as tds_deducted
  from ledger group by associate_id
),
result as (
  select v.user_id as associate_id, v.name, v.code as employee_code, v.phone, v.channel, v.franchise_name, v.sub_franchise_name,
         g.students, g.received, g.refunded, g.revenue, g.commission, app.tds_rate((select org from me), v.user_id) as tds_rate,
         round(greatest(g.commission, 0) * app.tds_rate((select org from me), v.user_id) / 100, 2) as tds,
         g.commission - round(greatest(g.commission, 0) * app.tds_rate((select org from me), v.user_id) / 100, 2) as net_after_tds,
         g.transferred, g.pending, g.tds_deducted, g.transferred - g.tds_deducted as net_paid,
         b.account_holder, b.account_number, b.ifsc, b.bank_name, b.upi_id, b.pan
  from agg g
  join visible v on v.user_id = g.associate_id
  left join associate_profiles apx on apx.user_id = v.user_id
  left join associate_bank_accounts b on b.user_id = v.user_id
    and ((select sees_all from me) or b.user_id = (select uid from me))
)
select jsonb_build_object(
  'tds_percent', (select pct from rate),
  'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.name) from result r), '[]'::jsonb),
  'totals', jsonb_build_object(
    'received', coalesce((select sum(received) from result), 0),
    'refunded', coalesce((select sum(refunded) from result), 0),
    'revenue', coalesce((select sum(revenue) from result), 0),
    'commission', coalesce((select sum(commission) from result), 0),
    'tds', coalesce((select sum(tds) from result), 0),
    'net_after_tds', coalesce((select sum(net_after_tds) from result), 0),
    'transferred', coalesce((select sum(transferred) from result), 0),
    'pending', coalesce((select sum(pending) from result), 0),
    'tds_deducted', coalesce((select sum(tds_deducted) from result), 0),
    'net_paid', coalesce((select sum(net_paid) from result), 0)
  )
);
$function$
;
