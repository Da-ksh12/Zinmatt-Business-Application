-- ---------------------------------------------------------------------------
-- Read side of the 15 Dec requests: refund approvals, payouts and slips,
-- commission break-up, student ledger, due and missed collections, batch and
-- timing views, associate master data, and the report module.
--
-- Who sees what is decided in one place: admin and finance see everything;
-- a franchise or sub-franchise sees its own unit; an associate sees their own.
-- ---------------------------------------------------------------------------

create function app.ist_date(p_at timestamptz)
returns date
language sql
immutable
as $$ select (p_at at time zone 'Asia/Kolkata')::date $$;

create function app.report_students()
returns setof students
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.* from students s
  where s.organization_id = app.current_organization_id()
    and (app.is_admin_or_above() or app.has_permission('finance.payments.view')
         or s.associate_id = auth.uid()
         or app.can_access_org_unit(s.org_unit_id, s.organization_id))
$$;

/** Every associate of the organisation with where they sit. */
create function app.associate_directory()
returns table (user_id uuid, name text, code text, phone text, email text, channel text,
               franchise_name text, sub_franchise_name text, org_unit_id uuid, visible boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select om.user_id, pr.full_name, ap.employee_code, pr.phone, pr.email,
    case ou.node_type when 'sub_franchise' then 'Sub-franchise' when 'franchise' then 'Franchise' else 'Direct associate' end,
    case when ou.node_type = 'franchise' then ou.name when ou.node_type = 'sub_franchise' then parent.name end,
    case when ou.node_type = 'sub_franchise' then ou.name end,
    om.org_unit_id,
    app.is_admin_or_above() or app.has_permission('finance.commission.view') or om.user_id = auth.uid()
      or app.can_access_org_unit(om.org_unit_id, om.organization_id)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  left join associate_profiles ap on ap.user_id = om.user_id
  left join org_units ou on ou.id = om.org_unit_id
  left join org_units parent on parent.id = ou.parent_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate'
$$;

-- Refund requests --------------------------------------------------------------
create function public.list_refund_requests(p_status text default null, p_student_course_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with rows as (
    select r.id, r.student_course_id, r.amount, r.reason,
      case when app.refund_request_expired(r) then 'expired' else r.status end as status,
      r.requested_at, r.requested_by, p1.full_name as requested_by_name,
      r.l1_by, p2.full_name as l1_by_name, r.l1_at, r.l1_note,
      p3.full_name as l2_by_name, r.l2_at, r.l2_note,
      p4.full_name as closed_by_name, r.closed_at, r.close_note,
      s.id as student_id, s.name as student_name, s.phone as student_phone,
      c.name as course_name, b.name as batch_name, pa.full_name as associate_name, sc.amount_paid
    from refund_requests r
    join student_courses sc on sc.id = r.student_course_id
    join app.report_students() s on s.id = sc.student_id
    join courses c on c.id = sc.course_id
    left join batches b on b.id = sc.batch_id
    left join profiles pa on pa.id = s.associate_id
    left join profiles p1 on p1.id = r.requested_by
    left join profiles p2 on p2.id = r.l1_by
    left join profiles p3 on p3.id = r.l2_by
    left join profiles p4 on p4.id = r.closed_by
    where r.organization_id = app.current_organization_id()
      and (p_student_course_id is null or r.student_course_id = p_student_course_id)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc), '[]'::jsonb)
  from rows x
  where p_status is null or x.status = p_status or (p_status = 'pending' and x.status in ('pending_l1', 'pending_l2'))
$$;

-- Payouts ------------------------------------------------------------------------
create function public.list_payouts(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.paid_at desc, x.slip_number desc), '[]'::jsonb)
  from (
    select p.id, p.slip_number, p.paid_at, p.associate_id, a.name as associate_name, a.code as associate_code, a.channel,
      p.gross_amount, p.tds_rate, p.tds_amount, p.net_amount, p.method, p.reference, p.batch_id, pr.full_name as paid_by_name, k.pan
    from commission_payouts p
    join app.associate_directory() a on a.user_id = p.associate_id and a.visible
    left join profiles pr on pr.id = p.created_by
    left join associate_bank_accounts k on k.user_id = p.associate_id
    where p.organization_id = app.current_organization_id()
      and (p_associate_id is null or p.associate_id = p_associate_id)
      and (p_date_from is null or app.ist_date(p.paid_at) >= p_date_from)
      and (p_date_to is null or app.ist_date(p.paid_at) <= p_date_to)
  ) x
$$;

create function public.payout_slip(p_payout_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'slip_number', p.slip_number, 'paid_at', p.paid_at, 'gross_amount', p.gross_amount, 'tds_rate', p.tds_rate,
    'tds_amount', p.tds_amount, 'net_amount', p.net_amount, 'method', p.method, 'reference', p.reference,
    'associate_name', a.name, 'associate_code', a.code, 'associate_phone', a.phone, 'associate_email', a.email,
    'channel', a.channel, 'franchise_name', a.franchise_name, 'sub_franchise_name', a.sub_franchise_name,
    'account_holder', k.account_holder, 'account_number', k.account_number, 'ifsc', k.ifsc, 'bank_name', k.bank_name,
    'upi_id', k.upi_id, 'pan', k.pan,
    'company_name', coalesce(b.legal_name, o.name), 'company_address', b.address, 'company_gstin', b.gstin,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('paid_on', pm.occurred_at, 'student_name', s.name, 'course_name', c.name,
                                          'payment_amount', pm.amount, 'commission', t.amount) order by pm.occurred_at, t.created_at)
      from commission_transactions t
      join commissions cm on cm.id = t.commission_id
      join student_courses sc on sc.id = cm.student_course_id
      join students s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join payments pm on pm.id = cm.payment_id
      where t.payout_id = p.id), '[]'::jsonb))
  from commission_payouts p
  join app.associate_directory() a on a.user_id = p.associate_id and a.visible
  join organizations o on o.id = p.organization_id
  left join organization_billing_settings b on b.organization_id = p.organization_id
  left join associate_bank_accounts k on k.user_id = p.associate_id
  where p.id = p_payout_id and p.organization_id = app.current_organization_id()
    and (app.is_admin_or_above() or app.has_permission('finance.commission.view') or p.associate_id = auth.uid())
$$;

-- Commission, payment by payment: what each earned and how much is still unpaid.
create function public.commission_breakup(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with lines as (
    select cm.id, pm.occurred_at as paid_on, cm.associate_id, a.name as associate_name, a.code as associate_code,
      s.id as student_id, s.name as student_name, s.phone as student_phone, c.name as course_name, b.name as batch_name,
      pm.amount as payment_amount, coalesce(pm.refunded_amount, 0) as refunded,
      case when cm.basis_amount > 0 then round(cm.amount * 100 / cm.basis_amount, 2) end as rate,
      cm.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'reversal'), 0) as commission,
      coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'payout'), 0) as paid
    from commissions cm
    join app.associate_directory() a on a.user_id = cm.associate_id and a.visible
    join student_courses sc on sc.id = cm.student_course_id
    join students s on s.id = sc.student_id
    join courses c on c.id = sc.course_id
    left join batches b on b.id = sc.batch_id
    left join payments pm on pm.id = cm.payment_id
    where cm.organization_id = app.current_organization_id()
      and (p_associate_id is null or cm.associate_id = p_associate_id)
      and (p_date_from is null or app.ist_date(pm.occurred_at) >= p_date_from)
      and (p_date_to is null or app.ist_date(pm.occurred_at) <= p_date_to)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.paid_on desc, x.student_name), '[]'::jsonb)
  from (
    select l.*, l.commission - l.paid as unpaid,
      case when l.commission - l.paid < 0 then 'To recover'
           when l.commission <= 0 then 'Reversed'
           when l.commission - l.paid = 0 then 'Paid'
           when l.paid > 0 then 'Part paid'
           else 'Unpaid' end as status
    from lines l
  ) x
$$;

-- Statement: TDS at the organisation's rate, plus what was actually deducted.
create or replace function public.commission_statement(p_date_from date default null, p_date_to date default null, p_associate_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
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
         g.students, g.received, g.refunded, g.revenue, g.commission,
         round(greatest(g.commission, 0) * (select pct from rate) / 100, 2) as tds,
         g.commission - round(greatest(g.commission, 0) * (select pct from rate) / 100, 2) as net_after_tds,
         g.transferred, g.pending, g.tds_deducted, g.transferred - g.tds_deducted as net_paid,
         b.account_holder, b.account_number, b.ifsc, b.bank_name, b.upi_id, b.pan
  from agg g
  join visible v on v.user_id = g.associate_id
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
$$;

-- Student payment ledger -------------------------------------------------------
create function public.student_ledger(p_student_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with student as (select * from app.report_students() where id = p_student_id),
  courses_of as (
    select sc.*, c.name as course_name, b.name as batch_name
    from student_courses sc join courses c on c.id = sc.course_id left join batches b on b.id = sc.batch_id
    where sc.student_id = (select id from student)
  ),
  entries as (
    select sc.id as student_course_id, sc.course_name, sc.enrolled_at as at, 1 as ord, 'Course fee' as particulars,
           coalesce(sc.list_fee, sc.course_fee) as charge, 0::numeric as discount, 0::numeric as received, 0::numeric as refunded,
           null::text as method, null::text as reference
    from courses_of sc
    union all
    select sc.id, sc.course_name, coalesce(sc.discount_at, sc.enrolled_at), 2,
           'Discount' || coalesce(' - ' || sc.discount_reason, ''), 0, sc.discount_amount, 0, 0, null, null
    from courses_of sc where sc.discount_amount > 0
    union all
    select sc.id, sc.course_name, p.occurred_at, 3, 'Payment received', 0, 0, p.amount, 0, p.method::text,
           coalesce(p.reference, p.provider_payment_id)
    from courses_of sc join payments p on p.student_course_id = sc.id and p.status = 'paid'
    union all
    select sc.id, sc.course_name, coalesce(r.refunded_at, r.created_at), 4, 'Refund' || coalesce(' - ' || r.reason, ''),
           0, 0, 0, r.amount, p.method::text, coalesce(p.reference, p.provider_payment_id)
    from courses_of sc join payments p on p.student_course_id = sc.id join refunds r on r.payment_id = p.id and r.status <> 'failed'
    union all
    -- A fully refunded course owes nothing: its remaining fee is written off.
    select sc.id, sc.course_name, sc.updated_at, 5, 'Course closed',
           -greatest(sc.course_fee - sc.amount_paid, 0), 0, 0, 0, null, null
    from courses_of sc where sc.status = 'dropped' and sc.course_fee > sc.amount_paid
  ),
  running as (
    select e.*, sum(charge - discount - received + refunded) over (partition by student_course_id order by at, ord) as balance
    from entries e
  )
  select case when (select id from student) is null then null else jsonb_build_object(
    'student', (select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'email', email) from student),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.course_name, r.student_course_id, r.at, r.ord) from running r), '[]'::jsonb),
    'totals', (select jsonb_build_object(
        'charged', coalesce(sum(charge), 0), 'discount', coalesce(sum(discount), 0), 'received', coalesce(sum(received), 0),
        'refunded', coalesce(sum(refunded), 0), 'balance', coalesce(sum(charge - discount - received + refunded), 0))
      from entries)
  ) end
$$;

-- What is owed by today (or was missed), with everything already said about it.
create function app.open_dues()
returns table (kind text, ref_id uuid, student_id uuid, student_course_id uuid, due_date date, amount numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with mine as (
    select sc.* from student_courses sc join app.report_students() s on s.id = sc.student_id
    where sc.status <> 'dropped' and sc.course_fee > sc.amount_paid
  ),
  emi as (
    select i.id, m.student_id, m.id as student_course_id, i.due_date,
      least(i.amount, greatest(sum(i.amount) over (partition by pp.id order by i.position) - greatest(m.amount_paid - pp.paid_before, 0), 0)) as owed
    from mine m
    join payment_plans pp on pp.student_course_id = m.id
    join installments i on i.payment_plan_id = pp.id
  )
  select 'emi', e.id, e.student_id, e.student_course_id, e.due_date, e.owed from emi e where e.owed > 0
  union all
  select 'expected', pe.id, pe.student_id, pe.student_course_id, pe.expected_date,
         least(coalesce(pe.expected_amount, m.course_fee - m.amount_paid), m.course_fee - m.amount_paid)
  from payment_expectations pe
  join mine m on m.id = pe.student_course_id
  where pe.status in ('pending', 'in_progress', 'snoozed')
$$;

create function public.due_collections(p_missed_only boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with today as (select app.ist_date(now()) as d),
  due as (
    select d.* from app.open_dues() d, today t
    where case when p_missed_only then d.due_date < t.d else d.due_date <= t.d end
    order by d.due_date
    limit 300
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'kind', d.kind, 'ref_id', d.ref_id, 'student_id', s.id, 'student_course_id', sc.id,
    'student_name', s.name, 'phone', s.phone, 'associate_name', pa.full_name, 'associate_id', s.associate_id,
    'course_name', c.name, 'batch_name', b.name, 'due_date', d.due_date, 'amount', d.amount,
    'days_overdue', (select d from today) - d.due_date, 'balance', sc.course_fee - sc.amount_paid,
    'history', (
      select coalesce(jsonb_agg(to_jsonb(h) order by h.at desc), '[]'::jsonb) from (
        select * from (
          select n.created_at as at, 'Note' as kind, n.body as text, pr.full_name as by
          from student_notes n left join profiles pr on pr.id = n.author_id where n.student_id = s.id
          union all
          select ln.created_at, 'Lead note', ln.body, pr.full_name
          from lead_notes ln left join profiles pr on pr.id = ln.author_id where ln.lead_id = s.source_lead_id
          union all
          select coalesce(f.completed_at, f.scheduled_at), 'Follow-up (' || f.status::text || ')',
                 concat_ws(' - ', f.reason, f.outcome, f.notes), pr.full_name
          from followups f left join profiles pr on pr.id = f.associate_id
          where f.student_id = s.id or (s.source_lead_id is not null and f.lead_id = s.source_lead_id)
          union all
          select ca.attempted_at, 'Call', concat_ws(' - ', replace(ca.outcome::text, '_', ' '), ca.notes), pr.full_name
          from call_attempts ca left join profiles pr on pr.id = ca.associate_id where ca.lead_id = s.source_lead_id
          union all
          select al.created_at, 'Reminder', al.detail, pr.full_name
          from activity_logs al left join profiles pr on pr.id = al.actor_id
          where al.entity_id = s.id and al.action = 'whatsapp_initiated'
          union all
          select pm.occurred_at, 'Payment', 'Rs ' || pm.amount || ' by ' || replace(pm.method::text, '_', ' '), null
          from payments pm where pm.student_course_id = sc.id and pm.status = 'paid'
        ) everything order by at desc limit 12
      ) h
    )
  ) order by d.due_date, s.name), '[]'::jsonb)
  from due d
  join student_courses sc on sc.id = d.student_course_id
  join students s on s.id = d.student_id
  join courses c on c.id = sc.course_id
  left join batches b on b.id = sc.batch_id
  left join profiles pa on pa.id = s.associate_id
$$;

-- Students list: batch and batch timing filters ---------------------------------
drop function public.list_enrolled_students(text, uuid, uuid, uuid, uuid, text, text, text, text, date, date, integer, integer);
create function public.list_enrolled_students(
  p_search text default null, p_main_franchise_id uuid default null, p_sub_franchise_id uuid default null,
  p_associate_id uuid default null, p_course_id uuid default null, p_payment_status text default null,
  p_kyc_status text default null, p_tools_status text default null, p_refund_status text default null,
  p_enrolled_from date default null, p_enrolled_to date default null, p_limit integer default 50, p_offset integer default 0,
  p_batch_id uuid default null, p_timing text default null
)
returns jsonb
language sql
stable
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
    b.timing as batch_timing,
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
    and (p_batch_id is null or sc.batch_id = p_batch_id)
    and (p_timing is null or p_timing = '' or b.timing = p_timing)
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
            when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' when 'REFUNDED' then 'refunded' else 'pending' end) = p_payment_status)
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
      'batch_timing', pg.batch_timing,
      'enrolled_date', pg.enrolled_date,
      'enrollment_status', pg.enrollment_status,
      'course_fee', pg.course_fee,
      'amount_paid', pg.amount_paid,
      'remaining', case when pg.enrollment_status = 'dropped' then 0 else greatest(pg.course_fee - pg.amount_paid, 0) end,
      'payment_status', case app.compute_payment_status(pg.student_course_id)
        when 'PAID' then 'paid' when 'OVERDUE' then 'overdue' when 'PARTIALLY_PAID' then 'partial' when 'REFUNDED' then 'refunded' else 'pending' end,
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
grant execute on function public.list_enrolled_students to authenticated;

-- Tools list with what was issued -----------------------------------------------
create or replace function public.list_tools_status(p_status text default null)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'student_course_id', t.student_course_id,
    'student_id', st.id,
    'student_name', st.name,
    'student_phone', st.phone,
    'student_email', st.email,
    'associate_id', st.associate_id,
    'associate_name', pr.full_name,
    'course_fee', sc.course_fee,
    'amount_paid', sc.amount_paid,
    'status', t.status,
    'eligible_at', t.eligible_at,
    'requested_at', t.requested_at,
    'provided_at', t.provided_at,
    'issued_items', t.issued_items,
    'issue_reference', t.issue_reference
  ) order by coalesce(t.requested_at, t.eligible_at) desc nulls last), '[]'::jsonb)
  from student_tools_status t
  join student_courses sc on sc.id = t.student_course_id
  join students st on st.id = sc.student_id
  left join profiles pr on pr.id = st.associate_id
  where t.organization_id = app.current_organization_id()
    and (p_status is null or t.status = p_status)
    and (app.can_access_student_course(t.student_course_id) or app.has_permission('finance.tools.view') or app.has_permission('tools.view'));
$$;

-- Business associate master data -------------------------------------------------
create function public.associate_master()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with sees_bank as (select app.is_admin_or_above() or app.has_permission('finance.commission.view') as yes)
  select coalesce(jsonb_agg(to_jsonb(x) order by x.name), '[]'::jsonb) from (
    select d.user_id, d.code as employee_code, d.name, d.phone, d.email, pr.status::text as status, d.channel,
      d.franchise_name, d.sub_franchise_name, coalesce(ap.joined_date, app.ist_date(pr.created_at)) as joined_date,
      ap.date_of_birth, ap.address, ap.location,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.pan end as pan,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.account_holder end as account_holder,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.account_number end as account_number,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.ifsc end as ifsc,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.bank_name end as bank_name,
      case when (select yes from sees_bank) or d.user_id = auth.uid() then k.upi_id end as upi_id,
      (select l.payment_link_url from razorpay_payment_links l where l.associate_id = d.user_id and l.status = 'active' order by l.created_at desc limit 1) as payment_link,
      (select count(*) from students s where s.associate_id = d.user_id) as students,
      (select count(*) from leads l where l.assigned_to = d.user_id) as leads
    from app.associate_directory() d
    join profiles pr on pr.id = d.user_id
    left join associate_profiles ap on ap.user_id = d.user_id
    left join associate_bank_accounts k on k.user_id = d.user_id
    where d.visible
  ) x
$$;

-- GST invoices -------------------------------------------------------------------
create function public.list_gst_invoices(p_student_course_id uuid default null, p_date_from date default null, p_date_to date default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(to_jsonb(g) order by g.invoice_date desc, g.seq desc), '[]'::jsonb)
  from gst_invoices g
  join app.report_students() s on s.id = g.student_id
  where g.organization_id = app.current_organization_id()
    and (p_student_course_id is null or g.student_course_id = p_student_course_id)
    and (p_date_from is null or g.invoice_date >= p_date_from)
    and (p_date_to is null or g.invoice_date <= p_date_to)
$$;

-- Report module ------------------------------------------------------------------
-- Every report returns a plain list of rows; the screen decides the columns.
create function public.business_report(
  p_report text, p_date_from date default null, p_date_to date default null,
  p_associate_id uuid default null, p_course_id uuid default null, p_batch_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v jsonb;
  v_today date := app.ist_date(now());
begin
  if auth.uid() is null or v_org is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  if p_report in ('students', 'enrollments', 'batches', 'timings', 'products', 'discounts') then
    with e as (
      select sc.id, sc.student_id, sc.course_id, sc.batch_id, sc.status::text as status, sc.enrolled_at,
        s.name, s.phone, s.email, s.associate_id, a.name as associate_name, a.franchise_name, a.sub_franchise_name,
        c.name as course_name, b.name as batch_name, b.timing, b.start_date,
        coalesce(sc.list_fee, sc.course_fee) as list_fee, sc.discount_amount, sc.discount_reason, sc.discount_at, pd.full_name as discount_by_name,
        sc.course_fee, sc.amount_paid,
        case when sc.status = 'dropped' then 0 else greatest(sc.course_fee - sc.amount_paid, 0) end as balance,
        coalesce((select sum(p.refunded_amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0) as refunded,
        coalesce((select sum(cm.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = cm.id and t.type = 'reversal'), 0))
                  from commissions cm where cm.student_course_id = sc.id), 0) as commission
      from student_courses sc
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join app.associate_directory() a on a.user_id = s.associate_id
      left join profiles pd on pd.id = sc.discount_by
      where (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or app.ist_date(sc.enrolled_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(sc.enrolled_at) <= p_date_to)
    )
    select case p_report
      when 'students' then (select jsonb_agg(to_jsonb(x) order by x.name) from (
        select student_id, name, phone, email, associate_name, franchise_name, sub_franchise_name,
          string_agg(course_name, ', ' order by enrolled_at) as courses, app.ist_date(min(enrolled_at)) as enrolled_date,
          sum(course_fee) as course_fee, sum(discount_amount) as discount, sum(amount_paid) as paid, sum(refunded) as refunded,
          sum(balance) as balance, app.kyc_status_for_student(student_id) as kyc_status
        from e group by student_id, name, phone, email, associate_name, franchise_name, sub_franchise_name) x)
      when 'enrollments' then (select jsonb_agg(to_jsonb(x) order by x.course_name, x.batch_name, x.name) from (
        select student_id, name, phone, associate_name, course_name, coalesce(batch_name, 'No batch') as batch_name,
          coalesce(timing, 'Not set') as timing, app.ist_date(enrolled_at) as enrolled_date, course_fee, discount_amount as discount,
          amount_paid as paid, refunded, balance, status
        from e) x)
      when 'batches' then (select jsonb_agg(to_jsonb(x) order by x.course_name, x.batch_name) from (
        select batch_id, course_name, coalesce(batch_name, 'No batch') as batch_name, coalesce(timing, 'Not set') as timing, start_date,
          count(distinct student_id) filter (where status <> 'dropped') as students, sum(course_fee) filter (where status <> 'dropped') as course_fee,
          sum(discount_amount) as discount, sum(amount_paid) as paid, sum(refunded) as refunded, sum(balance) as balance
        from e group by batch_id, course_name, batch_name, timing, start_date) x)
      when 'timings' then (select jsonb_agg(to_jsonb(x) order by x.timing) from (
        select coalesce(timing, 'Not set') as timing, count(distinct batch_id) as batches,
          count(distinct student_id) filter (where status <> 'dropped') as students, sum(course_fee) filter (where status <> 'dropped') as course_fee,
          sum(amount_paid) as paid, sum(balance) as balance
        from e group by coalesce(timing, 'Not set')) x)
      when 'products' then (select jsonb_agg(to_jsonb(x) order by x.course_name) from (
        select course_name, count(distinct student_id) filter (where status <> 'dropped') as students, sum(list_fee) as list_fee,
          sum(discount_amount) as discount, sum(course_fee) as course_fee, sum(amount_paid) as paid, sum(refunded) as refunded,
          sum(balance) as balance, sum(commission) as commission
        from e group by course_name) x)
      else (select jsonb_agg(to_jsonb(x) order by x.discount_date desc) from (
        select student_id, name, phone, course_name, associate_name, list_fee, discount_amount as discount,
          round(discount_amount * 100 / nullif(list_fee, 0), 2) as percent, course_fee, discount_reason as reason,
          discount_by_name as given_by, app.ist_date(coalesce(discount_at, enrolled_at)) as discount_date
        from e where discount_amount > 0) x)
    end into v;

  elsif p_report = 'ledger' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select t.at, t.type, coalesce(s.name, t.payer_name) as name, coalesce(s.phone, t.payer_phone) as phone, c.name as course_name,
        b.name as batch_name, t.amount, t.method, t.reference, pr.full_name as recorded_by, pa.full_name as associate_name, t.student_course_id
      from (
        select p.occurred_at as at, 'Payment' as type, p.student_course_id, p.amount, p.method::text as method,
          coalesce(p.reference, p.provider_payment_id) as reference, p.recorded_by, p.associate_id, p.payer_name, p.payer_phone
        from payments p where p.organization_id = v_org and p.status = 'paid'
        union all
        select coalesce(r.refunded_at, r.created_at), 'Refund', p.student_course_id, r.amount, p.method::text,
          coalesce(p.reference, p.provider_payment_id), r.refunded_by, p.associate_id, p.payer_name, p.payer_phone
        from refunds r join payments p on p.id = r.payment_id where p.organization_id = v_org and r.status <> 'failed'
      ) t
      left join student_courses sc on sc.id = t.student_course_id
      left join students s on s.id = sc.student_id
      left join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join profiles pr on pr.id = t.recorded_by
      left join profiles pa on pa.id = t.associate_id
      where (s.id in (select id from app.report_students())
             or (sc.id is null and (app.is_admin_or_above() or app.has_permission('finance.payments.view') or t.associate_id = auth.uid())))
        and (p_associate_id is null or t.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or app.ist_date(t.at) >= p_date_from)
        and (p_date_to is null or app.ist_date(t.at) <= p_date_to)
    ) x;

  elsif p_report = 'refunds' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select q.requested_at as at, q.student_name as name, q.student_phone as phone, q.course_name, q.associate_name, q.amount,
        q.status, q.requested_by_name as requested_by, q.l1_by_name as level_1, q.l1_at as level_1_at,
        q.l2_by_name as level_2, q.l2_at as level_2_at, q.reason, q.close_note
      from jsonb_to_recordset(public.list_refund_requests()) as q(
        requested_at timestamptz, student_name text, student_phone text, course_name text, associate_name text, amount numeric,
        status text, requested_by_name text, l1_by_name text, l1_at timestamptz, l2_by_name text, l2_at timestamptz, reason text, close_note text)
      union all
      -- Refunds that did not come through a request (Razorpay, or before approvals).
      select coalesce(r.refunded_at, r.created_at), s.name, s.phone, c.name, pa.full_name, r.amount,
        case when r.provider_refund_id is not null then 'refunded by Razorpay' else 'refunded' end,
        pr.full_name, null, null, null, null, r.reason, null
      from refunds r
      join payments p on p.id = r.payment_id
      join student_courses sc on sc.id = p.student_course_id
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join profiles pa on pa.id = s.associate_id
      left join profiles pr on pr.id = r.refunded_by
      where r.status <> 'failed'
        and not exists (select 1 from refund_requests q where r.id = any (q.refund_ids))
    ) x
    where (p_date_from is null or app.ist_date(x.at) >= p_date_from) and (p_date_to is null or app.ist_date(x.at) <= p_date_to);

  elsif p_report = 'transfers' then
    select jsonb_agg(to_jsonb(x) order by x.at desc) into v from (
      select t.created_at as at, s.name, s.phone, c.name as course_name, f.name as from_batch, f.timing as from_timing,
        n.name as to_batch, n.timing as to_timing, t.reason, pr.full_name as moved_by
      from batch_transfers t
      join student_courses sc on sc.id = t.student_course_id
      join app.report_students() s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join batches f on f.id = t.from_batch_id
      left join batches n on n.id = t.to_batch_id
      left join profiles pr on pr.id = t.created_by
      where t.organization_id = v_org
        and (p_date_from is null or app.ist_date(t.created_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(t.created_at) <= p_date_to)
    ) x;

  elsif p_report in ('due', 'missed') then
    select jsonb_agg(to_jsonb(x) order by x.due_date, x.name) into v from (
      select s.id as student_id, s.name, s.phone, pa.full_name as associate_name, c.name as course_name, b.name as batch_name,
        case d.kind when 'emi' then 'EMI' else 'Promised' end as type, d.due_date, d.amount,
        greatest(v_today - d.due_date, 0) as days_overdue,
        (select n.body from student_notes n where n.student_id = s.id order by n.created_at desc limit 1) as last_note
      from app.open_dues() d
      join student_courses sc on sc.id = d.student_course_id
      join students s on s.id = d.student_id
      join courses c on c.id = sc.course_id
      left join batches b on b.id = sc.batch_id
      left join profiles pa on pa.id = s.associate_id
      where (p_report = 'due' or d.due_date < v_today)
        and (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_batch_id is null or sc.batch_id = p_batch_id)
        and (p_date_from is null or d.due_date >= p_date_from)
        and (p_date_to is null or d.due_date <= p_date_to)
    ) x;

  elsif p_report = 'commission_products' then
    select jsonb_agg(to_jsonb(x) order by x.course_name) into v from (
      select q.course_name, count(*) as payments, sum(q.payment_amount - q.refunded) as revenue,
        sum(q.commission) as commission, sum(q.paid) as paid, sum(q.unpaid) as unpaid
      from jsonb_to_recordset(public.commission_breakup(p_date_from, p_date_to, p_associate_id))
        as q(course_name text, payment_amount numeric, refunded numeric, commission numeric, paid numeric, unpaid numeric)
      group by q.course_name
    ) x;

  elsif p_report = 'kyc' then
    select jsonb_agg(to_jsonb(x) order by x.name) into v from (
      select s.id as student_id, s.name, s.phone, pa.full_name as associate_name,
        exists (select 1 from student_kyc_documents k where k.student_id = s.id and k.document_type = 'aadhaar') as aadhaar,
        exists (select 1 from student_kyc_documents k where k.student_id = s.id and k.document_type = 'pan') as pan,
        app.kyc_status_for_student(s.id) as status
      from app.report_students() s
      left join profiles pa on pa.id = s.associate_id
      where p_associate_id is null or s.associate_id = p_associate_id
    ) x;

  elsif p_report = 'tools' then
    select jsonb_agg(to_jsonb(x) order by x.name) into v from (
      select s.id as student_id, s.name, s.phone, c.name as course_name, pa.full_name as associate_name, t.status,
        app.ist_date(t.eligible_at) as eligible_on, app.ist_date(t.requested_at) as requested_on,
        app.ist_date(t.provided_at) as issued_on, t.issued_items, t.issue_reference, pi.full_name as issued_by
      from student_tools_status t
      join student_courses sc on sc.id = t.student_course_id
      join students s on s.id = sc.student_id
      join courses c on c.id = sc.course_id
      left join profiles pa on pa.id = s.associate_id
      left join profiles pi on pi.id = t.provided_by
      where t.organization_id = v_org and t.status <> 'not_eligible'
        and (app.has_permission('tools.view') or app.has_permission('finance.tools.view') or s.id in (select id from app.report_students()))
        and (p_associate_id is null or s.associate_id = p_associate_id)
        and (p_course_id is null or sc.course_id = p_course_id)
        and (p_date_from is null or app.ist_date(coalesce(t.provided_at, t.requested_at, t.eligible_at)) >= p_date_from)
        and (p_date_to is null or app.ist_date(coalesce(t.provided_at, t.requested_at, t.eligible_at)) <= p_date_to)
    ) x;

  elsif p_report = 'leads' then
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) into v from (
      select l.id as lead_id, l.name, l.phone, l.email, l.status::text as status, l.temperature::text as temperature, src.name as source,
        pa.full_name as associate_name, l.created_at, l.last_contact_at, l.next_follow_up_at, l.call_attempts
      from leads l
      left join lead_sources src on src.id = l.source_id
      left join profiles pa on pa.id = l.assigned_to
      where l.organization_id = v_org
        and (app.is_admin_or_above() or l.assigned_to = auth.uid() or app.can_access_org_unit(l.org_unit_id, l.organization_id))
        and (p_associate_id is null or l.assigned_to = p_associate_id)
        and (p_date_from is null or app.ist_date(l.created_at) >= p_date_from)
        and (p_date_to is null or app.ist_date(l.created_at) <= p_date_to)
    ) x;

  else
    raise exception 'UNKNOWN_REPORT: no such report';
  end if;

  return coalesce(v, '[]'::jsonb);
end;
$$;

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'list_refund_requests', 'list_payouts', 'payout_slip', 'commission_breakup', 'commission_statement', 'student_ledger',
      'due_collections', 'list_enrolled_students', 'list_tools_status', 'associate_master', 'list_gst_invoices', 'business_report')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
