-- ---------------------------------------------------------------------------
-- Phase 10: a day-by-day revenue trend for /admin/analytics' chart (brief
-- section 31) -- the aggregate get_revenue_analytics (0085) intentionally
-- has no time-series shape, so this is a small, separate query rather than
-- overloading that one with two different return shapes.
-- ---------------------------------------------------------------------------

create function public.get_revenue_trend(
  p_date_from date default null,
  p_date_to   date default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'amount', amt) order by d), '[]'::jsonb)
  from (
    select (occurred_at at time zone 'Asia/Kolkata')::date as d, sum(amount) as amt
    from payments
    where organization_id = app.current_organization_id() and status = 'paid' and student_course_id is not null
      and (p_date_from is null or (occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    group by 1
  ) x;
$$;

revoke all on function public.get_revenue_trend from public, anon;
grant execute on function public.get_revenue_trend to authenticated;
