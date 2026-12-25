-- ---------------------------------------------------------------------------
-- Performance pass on the list-first RPCs (same signatures, same results).
-- The first versions computed the expensive per-row values (who recorded a
-- payment, refund totals, KYC and payment status) for EVERY matching row
-- before paging, so a 25-row page took ~4s. Now:
--   - the filter stage only joins cheap keys, and any expensive filter is
--     evaluated lazily (OR short-circuits when its parameter is null);
--   - counts/totals come from the filter stage;
--   - the expensive values are computed only for the page's rows.
-- Visibility is unchanged: every query is still SECURITY INVOKER over the
-- same RLS-protected tables.
-- ---------------------------------------------------------------------------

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
  where p_refund_status is null
     or (case when b.refunded_amount <= 0 then 'none' when b.refunded_amount >= b.amount then 'refunded' else 'partially_refunded' end) = p_refund_status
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
$$;

create or replace function public.list_enrolled_students(
  p_search            text default null,
  p_main_franchise_id uuid default null,
  p_sub_franchise_id  uuid default null,
  p_associate_id      uuid default null,
  p_course_id         uuid default null,
  p_payment_status    text default null,
  p_kyc_status        text default null,
  p_tools_status      text default null,
  p_refund_status     text default null,
  p_enrolled_from     date default null,
  p_enrolled_to       date default null,
  p_limit             int default 50,
  p_offset            int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with base as (
  select
    sc.id as student_course_id,
    st.id as student_id,
    st.name as student_name,
    st.phone as student_phone,
    st.email as student_email,
    st.associate_id,
    a.full_name as associate_name,
    ap.employee_code as associate_code,
    mf.name as main_franchise_name,
    sf.name as sub_franchise_name,
    c.id as course_id,
    c.name as course_name,
    b.name as batch_name,
    (sc.enrolled_at at time zone 'Asia/Kolkata')::date as enrolled_date,
    sc.status::text as enrollment_status,
    sc.course_fee,
    sc.amount_paid,
    ts.status::text as tools_status_raw
  from student_courses sc
  join students st on st.id = sc.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles a on a.id = st.associate_id
  left join associate_profiles ap on ap.user_id = st.associate_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  left join student_tools_status ts on ts.student_course_id = sc.id
  where st.organization_id = app.current_organization_id()
    and (p_main_franchise_id is null or mf.id = p_main_franchise_id)
    and (p_sub_franchise_id is null or sf.id = p_sub_franchise_id)
    and (p_associate_id is null or st.associate_id = p_associate_id)
    and (p_course_id is null or c.id = p_course_id)
    and (p_enrolled_from is null or (sc.enrolled_at at time zone 'Asia/Kolkata')::date >= p_enrolled_from)
    and (p_enrolled_to is null or (sc.enrolled_at at time zone 'Asia/Kolkata')::date <= p_enrolled_to)
    and (
      p_search is null or p_search = ''
      or st.name ilike '%' || p_search || '%'
      or st.phone ilike '%' || p_search || '%'
      or coalesce(st.email, '') ilike '%' || p_search || '%'
    )
),
filtered as (
  select b.* from base b
  where (p_payment_status is null or (case app.compute_payment_status(b.student_course_id)
            when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' else 'pending' end) = p_payment_status)
    and (p_kyc_status is null or app.kyc_status_for_student(b.student_id) = p_kyc_status)
    and (p_tools_status is null or coalesce(b.tools_status_raw, 'not_eligible') = p_tools_status)
    and (p_refund_status is null or (case
            when coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                           where p.student_course_id = b.student_course_id and r.status <> 'failed'), 0) <= 0 then 'none'
            when b.amount_paid <= 0 then 'refunded'
            else 'partially_refunded' end) = p_refund_status)
),
totals as (select count(*) as total from filtered),
page as (
  select f.* from filtered f
  order by f.enrolled_date desc, f.student_name
  limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
)
select jsonb_build_object(
  'total', (select total from totals),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'student_course_id', pg.student_course_id,
      'student_id', pg.student_id,
      'student_name', pg.student_name,
      'student_phone', pg.student_phone,
      'student_email', pg.student_email,
      'associate_id', pg.associate_id,
      'associate_name', pg.associate_name,
      'associate_code', pg.associate_code,
      'main_franchise_name', pg.main_franchise_name,
      'sub_franchise_name', pg.sub_franchise_name,
      'course_id', pg.course_id,
      'course_name', pg.course_name,
      'batch_name', pg.batch_name,
      'enrolled_date', pg.enrolled_date,
      'enrollment_status', pg.enrollment_status,
      'course_fee', pg.course_fee,
      'amount_paid', pg.amount_paid,
      'remaining', greatest(pg.course_fee - pg.amount_paid, 0),
      'payment_status', case app.compute_payment_status(pg.student_course_id)
        when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' else 'pending' end,
      'kyc_status', app.kyc_status_for_student(pg.student_id),
      'tools_status', coalesce(pg.tools_status_raw, 'not_eligible'),
      'refunded_amount', coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                                   where p.student_course_id = pg.student_course_id and r.status <> 'failed'), 0),
      'refund_status', case
        when coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
                       where p.student_course_id = pg.student_course_id and r.status <> 'failed'), 0) <= 0 then 'none'
        when pg.amount_paid <= 0 then 'refunded'
        else 'partially_refunded' end
    ) order by pg.enrolled_date desc, pg.student_name)
    from page pg
  ), '[]'::jsonb)
);
$$;
