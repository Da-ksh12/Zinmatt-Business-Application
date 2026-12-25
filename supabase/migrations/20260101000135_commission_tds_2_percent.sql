-- ---------------------------------------------------------------------------
-- TDS shown on the student-level commission table: 2% of the commission
-- actually generated (net of any refund reversals), e.g. generated 700 -> TDS
-- 14, net 686. It is a derived, display-level figure computed here in the
-- database so every screen gets the same number. It does not change how
-- commission is generated, the rate, transfers, pending, refunds, or any
-- stored commission record. Existing fields are kept; new fields are added.
-- ---------------------------------------------------------------------------

create function app.commission_tds(p_net_generated numeric)
returns numeric
language sql
immutable
set search_path = public, pg_temp
as $$
  select round(greatest(coalesce(p_net_generated, 0), 0) * 0.02, 2);
$$;

create or replace function public.list_commission_details(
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
    c.amount - coalesce(rev.total, 0) as net_generated,
    app.commission_tds(c.amount - coalesce(rev.total, 0)) as tds_amount,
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
    'refund_adjustment', coalesce((select sum(refund_adjustment) from filtered), 0),
    'net_generated', coalesce((select sum(net_generated) from filtered), 0),
    'tds', coalesce((select sum(tds_amount) from filtered), 0),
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
      'net_generated', f.net_generated,
      'tds_amount', f.tds_amount,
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
