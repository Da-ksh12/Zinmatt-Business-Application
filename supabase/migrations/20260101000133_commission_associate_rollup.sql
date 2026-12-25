-- ---------------------------------------------------------------------------
-- Commission, Level 1: one row per associate. Answers "how much commission
-- has each associate generated?" without changing how commission is
-- calculated. The same ledger formulas the existing summaries use:
--   generated   = sum(commission amount - reversals)
--   transferred = sum(payouts)
--   pending     = sum(amount - reversals - payouts) over pending commissions
-- Visibility is the same inline rule list_commission_details already applies
-- (associate sees own; admin and finance-with-commission-view see org-wide),
-- and the associate list itself comes from organization_members' own RLS.
-- SECURITY INVOKER, server-side filters and pagination. No new table.
-- ---------------------------------------------------------------------------

create function public.list_commission_associates(
  p_date_from         date default null,
  p_date_to           date default null,
  p_main_franchise_id uuid default null,
  p_sub_franchise_id  uuid default null,
  p_associate_id      uuid default null,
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
    c.status::text as status,
    c.amount,
    c.basis_amount,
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
    sum(cm.basis_amount) as revenue,
    sum(cm.amount - cm.reversed) as generated,
    sum(cm.paid_out) as transferred,
    sum(case when cm.status = 'pending' then cm.amount - cm.reversed - cm.paid_out else 0 end) as pending,
    count(*) as payments_count,
    count(distinct cm.student_id) as students_count
  from cm
  group by cm.associate_id
),
rows0 as (
  select
    a.*,
    coalesce(g.revenue, 0) as revenue,
    coalesce(g.generated, 0) as generated,
    coalesce(g.transferred, 0) as transferred,
    coalesce(g.pending, 0) as pending,
    coalesce(g.payments_count, 0) as payments_count,
    coalesce(g.students_count, 0) as students_count
  from assoc a
  left join agg g on g.associate_id = a.associate_id
),
rows1 as (
  select
    r.*,
    case
      when r.payments_count = 0 then 'none'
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
    'generated', coalesce((select sum(generated) from filtered), 0),
    'transferred', coalesce((select sum(transferred) from filtered), 0),
    'pending', coalesce((select sum(pending) from filtered), 0)
  ),
  'rows', coalesce((
    select jsonb_agg(jsonb_build_object(
      'associate_id', f.associate_id,
      'name', f.name,
      'employee_code', f.employee_code,
      'main_franchise_name', f.main_franchise_name,
      'sub_franchise_name', f.sub_franchise_name,
      'revenue', f.revenue,
      'effective_rate', f.effective_rate,
      'generated', f.generated,
      'transferred', f.transferred,
      'pending', f.pending,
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
$$;

revoke all on function public.list_commission_associates from public, anon;
grant execute on function public.list_commission_associates to authenticated;
