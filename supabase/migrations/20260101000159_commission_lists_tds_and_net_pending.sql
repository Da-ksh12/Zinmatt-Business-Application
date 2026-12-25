-- Commission lists: TDS at each associate's own rate (20% without a PAN), and
-- Pending shown after TDS. The transfer screens still work on the gross amount.

CREATE OR REPLACE FUNCTION public.list_commission_details(p_associate_id uuid DEFAULT NULL::uuid, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_student_id uuid DEFAULT NULL::uuid, p_course_id uuid DEFAULT NULL::uuid, p_commission_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with base as (
  select
    c.id as commission_id,
    st.id as student_id,
    st.name as student_name,
    sc.course_id,
    co.name as course_name,
    c.payment_id,
    p.occurred_at as payment_date,
    c.basis_amount as gross_amount,
    c.basis_amount - app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as refunded_amount,
    app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as revenue_amount,
    cr.rate as commission_rate,
    c.amount as commission_generated,
    coalesce(rev.total, 0) as refund_adjustment,
    c.amount - coalesce(rev.total, 0) as net_generated,
    app.tds_rate(c.organization_id, c.associate_id) as tds_rate,
    -- TDS already taken on what was paid, plus TDS still to be taken on what is pending
    coalesce(payout.tds, 0) + round(greatest(c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0), 0) * app.tds_rate(c.organization_id, c.associate_id) / 100, 2) as tds_amount,
    (c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0))
      - round(greatest(c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0), 0) * app.tds_rate(c.organization_id, c.associate_id) / 100, 2) as net_pending,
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
    select t.commission_id, sum(t.amount) as total, max(t.created_at) as last_at,
           coalesce(sum(t.amount * cp.tds_amount / nullif(cp.gross_amount, 0)), 0) as tds
    from commission_transactions t left join commission_payouts cp on cp.id = t.payout_id
    where t.type = 'payout' group by t.commission_id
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
filtered as (select * from base),
by_course as (
  select course_id, course_name,
         sum(revenue_amount) as revenue,
         sum(refunded_amount) as refunded,
         sum(net_generated) as generated,
         count(*) filter (where revenue_amount > 0) as payments_count
  from filtered
  group by course_id, course_name
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'gross', coalesce((select sum(gross_amount) from filtered), 0),
    'refunded', coalesce((select sum(refunded_amount) from filtered), 0),
    'revenue', coalesce((select sum(revenue_amount) from filtered), 0),
    'generated', coalesce((select sum(commission_generated) from filtered), 0),
    'refund_adjustment', coalesce((select sum(refund_adjustment) from filtered), 0),
    'net_generated', coalesce((select sum(net_generated) from filtered), 0),
    'tds', coalesce((select sum(tds_amount) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0),
    'net_pending', coalesce((select sum(net_pending) from filtered), 0)
  ),
  'by_course', coalesce((
    select jsonb_agg(jsonb_build_object(
      'course_id', b.course_id,
      'course_name', b.course_name,
      'revenue', b.revenue,
      'refunded', b.refunded,
      'generated', b.generated,
      'rate', case when b.revenue > 0 then round(b.generated / b.revenue * 100, 2) end,
      'payments_count', b.payments_count
    ) order by b.revenue desc, b.course_name)
    from by_course b
  ), '[]'::jsonb),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'commission_id', f.commission_id,
      'student_id', f.student_id,
      'student_name', f.student_name,
      'course_id', f.course_id,
      'course_name', f.course_name,
      'payment_id', f.payment_id,
      'payment_date', f.payment_date,
      'gross_amount', f.gross_amount,
      'refunded_amount', f.refunded_amount,
      'revenue_amount', f.revenue_amount,
      'commission_rate', f.commission_rate,
      'commission_generated', f.commission_generated,
      'refund_adjustment', f.refund_adjustment,
      'net_generated', f.net_generated,
      'tds_amount', f.tds_amount,
      'tds_rate', f.tds_rate,
      'net_pending', f.net_pending,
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
$function$;

CREATE OR REPLACE FUNCTION public.list_commission_associates(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_main_franchise_id uuid DEFAULT NULL::uuid, p_sub_franchise_id uuid DEFAULT NULL::uuid, p_associate_id uuid DEFAULT NULL::uuid, p_commission_status text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with assoc as (
  select
    om.user_id as associate_id,
    pr.full_name as name,
    ap.employee_code,
    mf.id as main_franchise_id,
    mf.name as main_franchise_name,
    sf.id as sub_franchise_id,
    sf.name as sub_franchise_name
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = ap.org_unit_id
  left join org_units mf on mf.id = case when ou.node_type = 'franchise' then ou.id when ou.node_type = 'sub_franchise' then ou.parent_id end
  left join org_units sf on sf.id = case when ou.node_type = 'sub_franchise' then ou.id end
  where om.organization_id = app.current_organization_id()
    and om.role = 'associate'
),
rev as (
  select commission_id, sum(amount) as total from commission_transactions where type = 'reversal' group by commission_id
),
pay as (
  select commission_id, sum(amount) as total from commission_transactions where type = 'payout' group by commission_id
),
cm as (
  select
    c.associate_id,
    sc.student_id,
    c.amount,
    c.basis_amount,
    app.net_of_refunds(c.basis_amount, p.amount, p.refunded_amount) as net_basis,
    coalesce(rev.total, 0) as reversed,
    coalesce(pay.total, 0) as paid_out
  from commissions c
  join student_courses sc on sc.id = c.student_course_id
  left join payments p on p.id = c.payment_id
  left join rev on rev.commission_id = c.id
  left join pay on pay.commission_id = c.id
  where c.organization_id = app.current_organization_id()
    and (c.associate_id = auth.uid() or app.is_admin_or_above() or app.has_permission('finance.commission.view'))
    and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
    and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
),
agg as (
  select
    cm.associate_id,
    sum(cm.net_basis) as revenue,
    sum(cm.basis_amount - cm.net_basis) as refunded,
    sum(cm.amount - cm.reversed) as generated,
    sum(cm.paid_out) as transferred,
    sum(cm.amount - cm.reversed - cm.paid_out) as pending,
    count(*) filter (where cm.net_basis > 0) as payments_count,
    count(distinct cm.student_id) filter (where cm.net_basis > 0) as students_count
  from cm
  group by cm.associate_id
),
rows0 as (
  select
    a.*,
    coalesce(g.revenue, 0) as revenue,
    coalesce(g.refunded, 0) as refunded,
    coalesce(g.generated, 0) as generated,
    coalesce(g.transferred, 0) as transferred,
    coalesce(g.pending, 0) as pending,
    app.tds_rate(app.current_organization_id(), a.associate_id) as tds_rate,
    coalesce(g.pending, 0) - round(greatest(coalesce(g.pending, 0), 0) * app.tds_rate(app.current_organization_id(), a.associate_id) / 100, 2) as net_pending,
    coalesce(g.payments_count, 0) as payments_count,
    coalesce(g.students_count, 0) as students_count
  from assoc a
  left join agg g on g.associate_id = a.associate_id
),
rows1 as (
  select
    r.*,
    case
      when r.generated = 0 and r.transferred = 0 then 'none'
      when r.pending < 0 then 'recover'
      when r.pending <= 0.01 then 'transferred'
      when r.transferred > 0.01 then 'partial'
      else 'pending'
    end as commission_status,
    case when r.revenue > 0 then round(r.generated / r.revenue * 100, 2) end as effective_rate
  from rows0 r
),
filtered as (
  select * from rows1 r
  where (p_main_franchise_id is null or r.main_franchise_id = p_main_franchise_id)
    and (p_sub_franchise_id is null or r.sub_franchise_id = p_sub_franchise_id)
    and (p_associate_id is null or r.associate_id = p_associate_id)
    and (p_commission_status is null or r.commission_status = p_commission_status)
    and (
      p_search is null or p_search = ''
      or r.name ilike '%' || p_search || '%'
      or coalesce(r.employee_code, '') ilike '%' || p_search || '%'
    )
)
select jsonb_build_object(
  'total', (select count(*) from filtered),
  'totals', jsonb_build_object(
    'revenue', coalesce((select sum(revenue) from filtered), 0),
    'refunded', coalesce((select sum(refunded) from filtered), 0),
    'generated', coalesce((select sum(generated) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0),
    'net_pending', coalesce((select sum(net_pending) from filtered), 0)
  ),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'associate_id', f.associate_id,
      'name', f.name,
      'employee_code', f.employee_code,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'revenue', f.revenue,
      'refunded', f.refunded,
      'effective_rate', f.effective_rate,
      'generated', f.generated,
      'transferred', f.transferred,
      'pending', f.pending,
      'tds_rate', f.tds_rate,
      'net_pending', f.net_pending,
      'payments_count', f.payments_count,
      'students_count', f.students_count,
      'commission_status', f.commission_status
    ) order by f.generated desc, f.name)
    from (
      select * from filtered
      order by generated desc, name
      limit coalesce(p_limit, 50) offset coalesce(p_offset, 0)
    ) f
  ), '[]'::jsonb)
);
$function$;
