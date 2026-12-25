-- ---------------------------------------------------------------------------
-- Detailed, filterable commission records for the Associate Commission tab
-- (brief section 28-32) -- filtering happens here in SQL (date range,
-- student, course, status), never by fetching the whole history into React.
-- Reuses commissions/commission_rules/commission_transactions exactly as
-- they are; no second commission table.
-- ---------------------------------------------------------------------------

create function public.list_commission_details(
  p_associate_id      uuid default null,
  p_date_from         date default null,
  p_date_to           date default null,
  p_student_id        uuid default null,
  p_course_id         uuid default null,
  p_commission_status text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'commission_id', c.id,
    'student_id', st.id,
    'student_name', st.name,
    'course_id', sc.course_id,
    'course_name', co.name,
    'payment_id', c.payment_id,
    'payment_date', p.occurred_at,
    'revenue_amount', c.basis_amount,
    'commission_rate', cr.rate,
    'commission_generated', c.amount,
    'refund_adjustment', coalesce(rev.total, 0),
    'transferred', coalesce(payout.total, 0),
    'pending', c.amount - coalesce(rev.total, 0) - coalesce(payout.total, 0),
    'status', c.status,
    'last_transfer_date', payout.last_at
  ) order by p.occurred_at desc), '[]'::jsonb)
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
    and (p_commission_status is null or c.status = p_commission_status::commission_status);
$$;

revoke all on function public.list_commission_details from public, anon;
grant execute on function public.list_commission_details to authenticated;
