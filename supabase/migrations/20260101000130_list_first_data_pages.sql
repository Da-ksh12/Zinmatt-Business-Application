-- ---------------------------------------------------------------------------
-- List-first data pages (Finance / Admin / Associate). Every list here is a
-- SECURITY INVOKER read: it reuses the existing table RLS unchanged, so each
-- role only ever sees the rows it already can see. Server-side filtering,
-- search and pagination -- the browser never receives the whole table.
--
-- Small SECURITY DEFINER helpers return only a status word / a role word
-- (never a raw KYC number or any other row data), and are not exposed to
-- PostgREST (they live in the app schema), so they cannot widen what a
-- caller can read -- they only let an invoker list show a value (KYC status,
-- who recorded a payment) that the caller's own RLS could not compute.
-- ---------------------------------------------------------------------------

create function app.kyc_status_for_student(p_student_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when bool_or(k.document_type = 'aadhaar' and (k.document_number is not null or k.file_path is not null))
     and bool_or(k.document_type = 'pan' and (k.document_number is not null or k.file_path is not null)) then 'verified'
    when bool_or(k.document_type in ('aadhaar', 'pan') and (k.document_number is not null or k.file_path is not null)) then 'incomplete'
    else 'pending'
  end
  from student_kyc_documents k
  where k.student_id = p_student_id;
$$;

create function app.org_role_of(p_user_id uuid, p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select om.role::text
  from organization_members om
  where om.user_id = p_user_id and om.organization_id = p_organization_id and om.is_active
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Payment ledger: every payment row with its student, associate, franchise
-- hierarchy, source, refund status and who recorded it. Backs Finance's
-- Payments + Manual Payments lists, Admin's Payments list, and the
-- Associate's transaction list.
-- ---------------------------------------------------------------------------

create function public.list_payment_ledger(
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
    case when p.recorded_by is null then 'System (Razorpay)' else coalesce(rb.full_name, 'Finance team') end as created_by_name,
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

revoke all on function public.list_payment_ledger from public, anon;
grant execute on function public.list_payment_ledger to authenticated;

-- ---------------------------------------------------------------------------
-- Enrolled students: one row per enrollment with fee/paid/remaining, payment
-- status (same app.compute_payment_status the profile uses), KYC status
-- (helper above), tools status and refund status, plus the hierarchy names.
-- ---------------------------------------------------------------------------

create function public.list_enrolled_students(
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
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name,
    c.id as course_id,
    c.name as course_name,
    b.name as batch_name,
    (sc.enrolled_at at time zone 'Asia/Kolkata')::date as enrolled_date,
    sc.status::text as enrollment_status,
    sc.course_fee,
    sc.amount_paid,
    greatest(sc.course_fee - sc.amount_paid, 0) as remaining,
    case app.compute_payment_status(sc.id)
      when 'PAID' then 'paid'
      when 'OVERDUE' then 'overdue'
      when 'PARTIALLY_PAID' then 'partial'
      else 'pending'
    end as payment_status,
    app.kyc_status_for_student(st.id) as kyc_status,
    coalesce(ts.status::text, 'not_eligible') as tools_status,
    coalesce((select sum(r.amount) from payments p join refunds r on r.payment_id = p.id
              where p.student_course_id = sc.id and r.status <> 'failed'), 0) as refunded_amount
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
ledger as (
  select base.*,
    case
      when refunded_amount <= 0 then 'none'
      when amount_paid <= 0 then 'refunded'
      else 'partially_refunded'
    end as refund_status
  from base
),
filtered as (
  select * from ledger
  where (p_payment_status is null or payment_status = p_payment_status)
    and (p_kyc_status is null or kyc_status = p_kyc_status)
    and (p_tools_status is null or tools_status = p_tools_status)
    and (p_refund_status is null or refund_status = p_refund_status)
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'student_course_id', f.student_course_id,
      'student_id', f.student_id,
      'student_name', f.student_name,
      'student_phone', f.student_phone,
      'student_email', f.student_email,
      'associate_id', f.associate_id,
      'associate_name', f.associate_name,
      'associate_code', f.associate_code,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'course_id', f.course_id,
      'course_name', f.course_name,
      'batch_name', f.batch_name,
      'enrolled_date', f.enrolled_date,
      'enrollment_status', f.enrollment_status,
      'course_fee', f.course_fee,
      'amount_paid', f.amount_paid,
      'remaining', f.remaining,
      'payment_status', f.payment_status,
      'kyc_status', f.kyc_status,
      'tools_status', f.tools_status,
      'refunded_amount', f.refunded_amount,
      'refund_status', f.refund_status
    ) order by f.enrolled_date desc, f.student_name)
    from (
      select * from filtered order by enrolled_date desc, student_name
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;

revoke all on function public.list_enrolled_students from public, anon;
grant execute on function public.list_enrolled_students to authenticated;

-- ---------------------------------------------------------------------------
-- Associates with their hierarchy, student count, revenue collected and
-- commission figures. Commission columns come from the same ledger formulas
-- get_commission_summary uses; RLS on commissions decides what each caller
-- sees (a role without commission visibility gets zeros, and the UI hides
-- those columns for such roles rather than presenting zeros as real).
-- ---------------------------------------------------------------------------

create function public.list_associate_financials(
  p_search            text default null,
  p_main_franchise_id uuid default null,
  p_sub_franchise_id  uuid default null,
  p_status            text default null,
  p_limit             int default 50,
  p_offset            int default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
with assoc as (
  select
    om.user_id as associate_id,
    pr.full_name as name,
    pr.email,
    pr.phone,
    pr.avatar_url,
    ap.employee_code,
    pr.status as account_status,
    om.created_at as joined_at,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name,
    (select count(*) from students st join student_courses sc on sc.student_id = st.id where st.associate_id = om.user_id) as students_count,
    coalesce((select sum(p.amount) from payments p where p.associate_id = om.user_id and p.status = 'paid'), 0) as revenue_collected,
    coalesce((select sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0))
              from commissions c where c.associate_id = om.user_id), 0) as commission_generated,
    coalesce((select sum(t.amount) from commission_transactions t join commissions c on c.id = t.commission_id
              where c.associate_id = om.user_id and t.type = 'payout'), 0) as commission_transferred,
    coalesce((select sum(c.amount
                - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0)
                - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0))
              from commissions c where c.associate_id = om.user_id and c.status = 'pending'), 0) as commission_pending
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  where om.organization_id = app.current_organization_id()
    and om.role = 'associate'
),
filtered as (
  select * from assoc
  where (p_main_franchise_id is null or main_franchise_id = p_main_franchise_id)
    and (p_sub_franchise_id is null or sub_franchise_id = p_sub_franchise_id)
    and (p_status is null or account_status::text = p_status)
    and (
      p_search is null or p_search = ''
      or name ilike '%' || p_search || '%'
      or coalesce(email, '') ilike '%' || p_search || '%'
      or coalesce(phone, '') ilike '%' || p_search || '%'
      or coalesce(employee_code, '') ilike '%' || p_search || '%'
    )
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'associate_id', f.associate_id,
      'name', f.name,
      'email', f.email,
      'phone', f.phone,
      'avatar_url', f.avatar_url,
      'employee_code', f.employee_code,
      'account_status', f.account_status,
      'joined_at', f.joined_at,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'students_count', f.students_count,
      'revenue_collected', f.revenue_collected,
      'commission_generated', f.commission_generated,
      'commission_transferred', f.commission_transferred,
      'commission_pending', f.commission_pending
    ) order by f.name)
    from (
      select * from filtered order by name
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;

revoke all on function public.list_associate_financials from public, anon;
grant execute on function public.list_associate_financials to authenticated;

-- ---------------------------------------------------------------------------
-- Commission records, now paginated and searchable. Same row shape and the
-- same inline access rules as before (associate sees own; admin and
-- finance-with-commission-view see org-wide); returns {total, rows}.
-- ---------------------------------------------------------------------------

drop function public.list_commission_details(uuid, date, date, uuid, uuid, text);

create function public.list_commission_details(
  p_associate_id      uuid default null,
  p_date_from         date default null,
  p_date_to           date default null,
  p_student_id        uuid default null,
  p_course_id         uuid default null,
  p_commission_status text default null,
  p_search            text default null,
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
    c.id as commission_id,
    st.id as student_id,
    st.name as student_name,
    sc.course_id,
    co.name as course_name,
    c.payment_id,
    p.occurred_at as payment_date,
    c.basis_amount as revenue_amount,
    cr.rate as commission_rate,
    c.amount as commission_generated,
    coalesce(rev.total, 0) as refund_adjustment,
    coalesce(payout.total, 0) as transferred,
    c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0) as pending,
    c.status::text as status,
    payout.last_at as last_transfer_date
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  join students st on st.id = sc.student_id
  left join courses co on co.id = sc.course_id
  left join payments p on p.id = c.payment_id
  left join commission_rules cr on cr.id = c.rule_id
  left join (
    select commission_id, sum(amount) as total from commission_transactions where type = 'reversal' group by commission_id
  ) rev on rev.commission_id = c.id
  left join (
    select commission_id, sum(amount) as total, max(created_at) as last_at from commission_transactions where type = 'payout' group by commission_id
  ) payout on payout.commission_id = c.id
  where c.organization_id = app.current_organization_id()
    and (c.associate_id = auth.uid() or app.is_admin_or_above() or app.has_permission('finance.commission.view'))
    and (p_associate_id is null or c.associate_id = p_associate_id)
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    and (p_student_id is null or st.id = p_student_id)
    and (p_course_id is null or sc.course_id = p_course_id)
    and (p_commission_status is null or c.status = p_commission_status::commission_status)
    and (p_search is null or p_search = '' or st.name ilike '%' || p_search || '%' or coalesce(co.name, '') ilike '%' || p_search || '%')
),
filtered as (select * from base)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'revenue', coalesce((select sum(revenue_amount) from filtered), 0),
    'generated', coalesce((select sum(commission_generated) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0)
  ),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'commission_id', f.commission_id,
      'student_id', f.student_id,
      'student_name', f.student_name,
      'course_id', f.course_id,
      'course_name', f.course_name,
      'payment_id', f.payment_id,
      'payment_date', f.payment_date,
      'revenue_amount', f.revenue_amount,
      'commission_rate', f.commission_rate,
      'commission_generated', f.commission_generated,
      'refund_adjustment', f.refund_adjustment,
      'transferred', f.transferred,
      'pending', f.pending,
      'status', f.status,
      'last_transfer_date', f.last_transfer_date
    ) order by f.payment_date desc nulls last, f.commission_id)
    from (
      select * from filtered order by payment_date desc nulls last, commission_id
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$$;

revoke all on function public.list_commission_details from public, anon;
grant execute on function public.list_commission_details to authenticated;
