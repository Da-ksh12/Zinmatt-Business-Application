-- ---------------------------------------------------------------------------
-- record_pending_payment never stored who recorded the payment, so every
-- Finance manual payment showed no creator in the payment list. Store the
-- actor (same posture as process_refund / record_payment already do).
-- ---------------------------------------------------------------------------

create or replace function public.record_pending_payment(
  p_associate_id uuid,
  p_amount       numeric,
  p_method       payment_method,
  p_reference    text default null,
  p_occurred_at  timestamptz default now(),
  p_student_name  text default null,
  p_student_phone text default null,
  p_student_email text default null,
  p_notes         text default null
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
$$;

-- Manual rows recorded before this fix have no recorded_by; they must not be
-- labelled "System (Razorpay)". Only Razorpay rows are system-recorded.
create or replace function public.list_payment_ledger(
  p_date_from               date default null,
  p_date_to                 date default null,
  p_main_franchise_id       uuid default null,
  p_sub_franchise_id        uuid default null,
  p_associate_id            uuid default null,
  p_student_id              uuid default null,
  p_course_id               uuid default null,
  p_method                  text default null,
  p_source                  text default null,
  p_status                  text default null,
  p_refund_status           text default null,
  p_student_details_pending boolean default null,
  p_search                  text default null,
  p_limit                   int default 50,
  p_offset                  int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with base as (
  select
    p.id,
    p.occurred_at,
    p.amount,
    p.method::text as method,
    p.provider as source,
    case
      when p.provider = 'razorpay' then 'RAZORPAY'
      when app.org_role_of(p.recorded_by, p.organization_id) in ('finance', 'admin', 'super_admin') then 'FINANCE MANUAL'
      else 'MANUAL'
    end as source_label,
    p.status::text as status,
    p.reference,
    p.notes,
    p.student_course_id,
    sc.student_id,
    coalesce(st.name, p.payer_name) as student_name,
    coalesce(st.phone, p.payer_phone) as student_phone,
    c.name as course_name,
    p.associate_id,
    a.full_name as associate_name,
    ap.employee_code as associate_code,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name,
    case
      when p.provider = 'razorpay' then 'Razorpay'
      when p.recorded_by is null then 'Unknown'
      else coalesce(rb.full_name, 'Finance team')
    end as created_by_name,
    (p.student_course_id is null) as student_details_pending,
    coalesce((select sum(r.amount) from refunds r where r.payment_id = p.id and r.status <> 'failed'), 0) as refunded_amount
  from payments p
  left join student_courses sc on sc.id = p.student_course_id
  left join students st on st.id = sc.student_id
  left join courses c on c.id = sc.course_id
  left join profiles a on a.id = p.associate_id
  left join profiles rb on rb.id = p.recorded_by
  left join associate_profiles ap on ap.user_id = p.associate_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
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
ledger as (
  select base.*,
    case
      when refunded_amount <= 0 then 'none'
      when refunded_amount >= amount then 'refunded'
      else 'partially_refunded'
    end as refund_status
  from base
),
filtered as (
  select * from ledger
  where p_refund_status is null or refund_status = p_refund_status
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'total_amount', coalesce((select sum(amount) from filtered), 0),
  'total_refunded', coalesce((select sum(refunded_amount) from filtered), 0),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id,
      'occurred_at', f.occurred_at,
      'amount', f.amount,
      'method', f.method,
      'source', f.source,
      'source_label', f.source_label,
      'status', f.status,
      'reference', f.reference,
      'notes', f.notes,
      'student_course_id', f.student_course_id,
      'student_id', f.student_id,
      'student_name', f.student_name,
      'student_phone', f.student_phone,
      'course_name', f.course_name,
      'associate_id', f.associate_id,
      'associate_name', f.associate_name,
      'associate_code', f.associate_code,
      'main_franchise_id', f.main_franchise_id,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_id', f.sub_franchise_id,
      'sub_franchise_name', f.sub_franchise_name,
      'created_by_name', f.created_by_name,
      'student_details_pending', f.student_details_pending,
      'refunded_amount', f.refunded_amount,
      'refund_status', f.refund_status
    ) order by f.occurred_at desc, f.id)
    from (
      select * from filtered order by occurred_at desc, id
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;
