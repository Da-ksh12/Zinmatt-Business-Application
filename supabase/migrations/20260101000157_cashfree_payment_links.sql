-- Cashfree (and later PayU): a payment link per collection, for an enrolled
-- student or for someone about to enroll, recorded from the gateway's own answer.

alter table payments drop constraint if exists payments_provider_check;
alter table payments add constraint payments_provider_check check (provider in ('manual', 'razorpay', 'cashfree', 'payu'));

create table gateway_links (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  provider          text not null check (provider in ('cashfree', 'payu')),
  link_id           text not null unique,
  url               text,
  amount            numeric(12,2) not null check (amount > 0),
  student_course_id uuid references student_courses(id) on delete set null,
  associate_id      uuid not null references profiles(id) on delete cascade,
  payer_name        text not null,
  payer_phone       text not null,
  status            text not null default 'creating' check (status in ('creating', 'active', 'paid', 'expired', 'cancelled', 'failed')),
  created_by        uuid references profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  paid_at           timestamptz,
  payment_id        uuid references payments(id) on delete set null
);
create index gateway_links_course_idx on gateway_links (student_course_id);
create index gateway_links_org_idx on gateway_links (organization_id, created_at desc);
alter table gateway_links enable row level security;
create policy gateway_links_select on gateway_links for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or created_by = app.current_user_id() or app.is_admin_or_above() or app.current_role()::text = 'finance')
);
revoke insert, update, delete on gateway_links from anon, authenticated;

-- Checks who may collect what, before anything is asked of the gateway.
create or replace function public.gateway_link_prepare(
  p_student_course_id uuid, p_associate_id uuid, p_name text, p_phone text, p_amount numeric)
returns gateway_links language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := app.current_organization_id();
  v_role text := app.current_role()::text;
  v_sc student_courses;
  v_student students;
  v_associate uuid;
  v_name text;
  v_phone text;
  v_link gateway_links;
begin
  if auth.uid() is null or v_org is null or v_role = 'tools_department' then
    raise exception 'UNAUTHORIZED: not authorized to make a payment link';
  end if;
  if p_amount is null or p_amount < 1 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: enter an amount of at least 1';
  end if;

  if p_student_course_id is not null then
    select * into v_sc from student_courses where id = p_student_course_id and organization_id = v_org;
    select * into v_student from students where id = v_sc.student_id;
    if v_sc.id is null or not (v_student.associate_id = auth.uid() or app.is_admin_or_above() or v_role = 'finance'
        or app.can_access_org_unit(v_student.org_unit_id, v_org)) then
      raise exception 'UNAUTHORIZED: student not found';
    end if;
    if p_amount > v_sc.course_fee - v_sc.amount_paid then
      raise exception 'INVALID_AMOUNT: only % is due', v_sc.course_fee - v_sc.amount_paid;
    end if;
    v_associate := v_student.associate_id;
    v_name := v_student.name;
    v_phone := v_student.phone;
  else
    v_associate := case when v_role = 'associate' then auth.uid() else p_associate_id end;
    v_name := nullif(btrim(coalesce(p_name, '')), '');
    v_phone := nullif(btrim(coalesce(p_phone, '')), '');
  end if;

  if v_associate is null or not exists (select 1 from organization_members where user_id = v_associate and organization_id = v_org and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: choose the associate';
  end if;
  if v_role in ('franchise', 'sub_franchise') and v_associate <> auth.uid()
     and not app.can_access_org_unit(app.member_org_unit_id(v_associate, v_org), v_org) then
    raise exception 'UNAUTHORIZED: that associate is not in your franchise';
  end if;
  if v_name is null then
    raise exception 'INVALID_STUDENT: enter the student name';
  end if;
  if length(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g')) < 10 then
    raise exception 'INVALID_STUDENT: enter a mobile number of at least 10 digits';
  end if;

  insert into gateway_links (organization_id, provider, link_id, amount, student_course_id, associate_id, payer_name, payer_phone, created_by, expires_at)
  values (v_org, 'cashfree', 'zm_' || replace(gen_random_uuid()::text, '-', ''), p_amount, p_student_course_id, v_associate, v_name,
    right(regexp_replace(v_phone, '\D', '', 'g'), 10), auth.uid(), now() + interval '7 days')
  returning * into v_link;
  return v_link;
end;
$$;
revoke all on function public.gateway_link_prepare(uuid, uuid, text, text, numeric) from public, anon;
grant execute on function public.gateway_link_prepare(uuid, uuid, text, text, numeric) to authenticated;

create or replace function public.gateway_link_state(p_link_id text, p_status text, p_url text default null)
returns void language sql security definer set search_path = public, pg_temp as $$
  update gateway_links set status = p_status, url = coalesce(p_url, url) where link_id = p_link_id and status <> 'paid'
$$;
revoke all on function public.gateway_link_state(text, text, text) from public, anon, authenticated;
grant execute on function public.gateway_link_state(text, text, text) to service_role;

-- Money the gateway confirms. Safe to call again for the same payment.
create or replace function public.gateway_record_payment(
  p_link_id text, p_provider_payment_id text, p_amount numeric, p_method text, p_paid_at timestamptz, p_reference text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_link gateway_links;
  v_payment payments;
  v_key text;
  v_due numeric;
  v_method payment_method;
begin
  select * into v_link from gateway_links where link_id = p_link_id for update;
  if v_link.id is null then
    raise exception 'LINK_NOT_FOUND: payment link not found';
  end if;
  v_key := v_link.provider || ':' || p_provider_payment_id;
  if exists (select 1 from payments where provider_payment_id = v_key) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  v_method := case when p_method in ('upi', 'card', 'bank_transfer') then p_method else 'upi' end::payment_method;

  -- Without the phone the automatic matching stays out of the way of a link made for a known course.
  insert into payments (organization_id, associate_id, amount, method, status, reference, provider, provider_payment_id, currency, occurred_at, payer_name, payer_phone)
  values (v_link.organization_id, v_link.associate_id, p_amount, v_method, 'paid', coalesce(nullif(btrim(p_reference), ''), p_provider_payment_id),
    v_link.provider, v_key, 'INR', coalesce(p_paid_at, now()), v_link.payer_name,
    case when v_link.student_course_id is null then v_link.payer_phone end)
  returning * into v_payment;

  select * into v_payment from payments where id = v_payment.id;
  if v_link.student_course_id is not null and v_payment.student_course_id is null then
    select course_fee - amount_paid into v_due from student_courses where id = v_link.student_course_id;
    if v_due is not null and p_amount <= v_due then
      perform app.reconcile_payment(v_payment.id, v_link.student_course_id, v_link.created_by);
    end if;
    update payments set payer_phone = v_link.payer_phone where id = v_payment.id returning * into v_payment;
  end if;

  update gateway_links set status = 'paid', paid_at = coalesce(p_paid_at, now()), payment_id = v_payment.id where id = v_link.id;

  perform app.create_notification(v_link.organization_id, v_link.associate_id, 'payment.received', 'Cashfree payment received',
    'Rs ' || p_amount || ' from ' || v_link.payer_name || case when v_payment.student_course_id is null then ' -- not yet on a student.' else '.' end,
    'payment', v_payment.id, 'high');
  perform app.notify_roles(v_link.organization_id, array['finance']::app_role[], null, 'payment.received', 'Cashfree payment received',
    'Rs ' || p_amount || ' from ' || v_link.payer_name || '.', 'payment', v_payment.id);
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_link.organization_id, null, 'gateway_payment_recorded', 'payments', v_payment.id,
    jsonb_build_object('provider', v_link.provider, 'amount', p_amount, 'link_id', v_link.link_id));
  perform app.emit_payment_event('payment.received', v_link.organization_id, v_link.associate_id,
    jsonb_build_object('payment_id', v_payment.id, 'amount', p_amount, 'reconciled', v_payment.student_course_id is not null));
  return jsonb_build_object('status', 'recorded', 'payment_id', v_payment.id, 'placed', v_payment.student_course_id is not null);
end;
$$;
revoke all on function public.gateway_record_payment(text, text, numeric, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.gateway_record_payment(text, text, numeric, text, timestamptz, text) to service_role;

-- the payments list names Cashfree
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
        when pg.source = 'cashfree' then 'CASHFREE'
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
        when pg.source = 'cashfree' then 'Cashfree'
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
