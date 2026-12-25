-- ---------------------------------------------------------------------------
-- Phase 10: /admin/analytics's backend. Every RPC shares the same filter
-- shape (date range + associate/webinar/course/batch/source arrays) so the
-- frontend's one filter bar (brief section 23) can drive all of them
-- identically. All SECURITY INVOKER, same RLS-reliance precedent as
-- get_admin_call_analytics/get_payment_collection_summary/
-- get_admin_dashboard_summary (0084) above.
-- ---------------------------------------------------------------------------

create function public.get_lead_funnel_analytics(
  p_date_from   date default null,
  p_date_to     date default null,
  p_associate_id uuid[] default null,
  p_webinar_id  uuid[] default null,
  p_source_id   uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with scoped as (
    select l.* from leads l
    where l.organization_id = app.current_organization_id()
      and (p_date_from is null or (l.created_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (l.created_at at time zone 'Asia/Kolkata')::date <= p_date_to)
      and (p_associate_id is null or l.assigned_to = any (p_associate_id))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
      and (p_source_id is null or l.source_id = any (p_source_id))
  ),
  by_status as (
    select status, count(*) as cnt from scoped group by status
  ),
  by_source as (
    select src.name as source_name, count(*) as cnt
    from scoped s left join lead_sources src on src.id = s.source_id
    group by src.name
  ),
  total as (select count(*) as cnt from scoped)
  select jsonb_build_object(
    'total', (select cnt from total),
    'by_status', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', status, 'count', cnt,
        -- Safe percentage: never NaN/Infinity on a zero denominator (brief
        -- section 24/52).
        'percentage', case when (select cnt from total) = 0 then 0 else round(cnt * 100.0 / (select cnt from total), 1) end
      ) order by status)
      from by_status
    ), '[]'::jsonb),
    'by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(source_name, 'No Source'), 'count', cnt) order by cnt desc)
      from by_source
    ), '[]'::jsonb),
    'converted', (select cnt from by_status where status = 'converted'),
    'conversion_rate', case when (select cnt from total) = 0 then 0
      else round(coalesce((select cnt from by_status where status = 'converted'), 0) * 100.0 / (select cnt from total), 1) end
  );
$$;

revoke all on function public.get_lead_funnel_analytics from public, anon;
grant execute on function public.get_lead_funnel_analytics to authenticated;

-- ---------------------------------------------------------------------------
-- Revenue (brief section 26): "collected" means status='paid' AND already
-- reconciled to an enrollment -- never an expected/pending/failed payment,
-- never an unattached webhook row (the same rule as the dashboard summary,
-- 0084).
-- ---------------------------------------------------------------------------

create function public.get_revenue_analytics(
  p_date_from    date default null,
  p_date_to      date default null,
  p_associate_id uuid[] default null,
  p_course_id    uuid[] default null,
  p_batch_id     uuid[] default null,
  p_webinar_id   uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with scoped as (
    select p.*, sc.course_id, sc.batch_id, l.webinar_id
    from payments p
    join student_courses sc on sc.id = p.student_course_id
    left join students st on st.id = sc.student_id
    left join leads l on l.id = st.source_lead_id
    where p.organization_id = app.current_organization_id()
      and p.status = 'paid' and p.student_course_id is not null
      and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
      and (p_associate_id is null or p.associate_id = any (p_associate_id))
      and (p_course_id is null or sc.course_id = any (p_course_id))
      and (p_batch_id is null or sc.batch_id = any (p_batch_id))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
  )
  select jsonb_build_object(
    'total_collected', (select coalesce(sum(amount), 0) from scoped),
    'manual_collected', (select coalesce(sum(amount), 0) from scoped where provider = 'manual'),
    'razorpay_collected', (select coalesce(sum(amount), 0) from scoped where provider = 'razorpay'),
    'by_course', coalesce((
      select jsonb_agg(jsonb_build_object('course_id', c.id, 'course_name', c.name, 'amount', x.amt) order by x.amt desc)
      from (select course_id, sum(amount) as amt from scoped group by course_id) x
      join courses c on c.id = x.course_id
    ), '[]'::jsonb),
    'by_associate', coalesce((
      select jsonb_agg(jsonb_build_object('associate_id', pr.id, 'associate_name', pr.full_name, 'amount', x.amt) order by pr.full_name)
      from (select associate_id, sum(amount) as amt from scoped group by associate_id) x
      join profiles pr on pr.id = x.associate_id
    ), '[]'::jsonb),
    'outstanding', (
      select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc
      where sc.organization_id = app.current_organization_id() and sc.status = 'active'
        and (p_course_id is null or sc.course_id = any (p_course_id))
        and (p_batch_id is null or sc.batch_id = any (p_batch_id))
        and (p_associate_id is null or sc.associate_id = any (p_associate_id))
    ),
    'overdue', (
      select coalesce(sum(pe.expected_amount), 0) from payment_expectations pe
      where pe.organization_id = app.current_organization_id()
        and pe.status in ('pending', 'in_progress') and pe.expected_date < (app.ist_day_start(now()))::date
        and (p_associate_id is null or pe.associate_id = any (p_associate_id))
    )
  );
$$;

revoke all on function public.get_revenue_analytics from public, anon;
grant execute on function public.get_revenue_analytics to authenticated;

-- ---------------------------------------------------------------------------
-- Collections (brief section 19/27): expected/collected/outstanding/overdue
-- kept as four explicitly separate numbers, never combined (per the
-- brief's own explicit warning).
-- ---------------------------------------------------------------------------

create function public.get_collection_analytics(
  p_date_from    date default null,
  p_date_to      date default null,
  p_associate_id uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with expectations as (
    select * from payment_expectations pe
    where pe.organization_id = app.current_organization_id()
      and (p_date_from is null or pe.expected_date >= p_date_from)
      and (p_date_to is null or pe.expected_date <= p_date_to)
      and (p_associate_id is null or pe.associate_id = any (p_associate_id))
  )
  select jsonb_build_object(
    'expected', (select coalesce(sum(expected_amount), 0) from expectations where status in ('pending', 'in_progress', 'completed')),
    'collected', (select coalesce(sum(expected_amount), 0) from expectations where status = 'completed'),
    'outstanding', (select coalesce(sum(expected_amount), 0) from expectations where status in ('pending', 'in_progress')),
    'overdue', (select coalesce(sum(expected_amount), 0) from expectations where status in ('pending', 'in_progress') and expected_date < (app.ist_day_start(now()))::date),
    'completion_rate', (
      select case when count(*) filter (where status in ('completed', 'pending', 'in_progress')) = 0 then 0
        else round(count(*) filter (where status = 'completed') * 100.0 / count(*) filter (where status in ('completed', 'pending', 'in_progress')), 1)
      end
      from expectations
    )
  );
$$;

revoke all on function public.get_collection_analytics from public, anon;
grant execute on function public.get_collection_analytics to authenticated;

-- ---------------------------------------------------------------------------
-- Source analytics (brief section 30)
-- ---------------------------------------------------------------------------

create function public.get_source_analytics(
  p_date_from date default null,
  p_date_to   date default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'leads_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'count', x.cnt) order by x.cnt desc)
      from (
        select source_id, count(*) as cnt from leads
        where organization_id = app.current_organization_id()
          and (p_date_from is null or (created_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (created_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb),
    'students_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'count', x.cnt) order by x.cnt desc)
      from (
        select l.source_id, count(distinct s.id) as cnt
        from students s left join leads l on l.id = s.source_lead_id
        where s.organization_id = app.current_organization_id()
          and (p_date_from is null or (s.created_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (s.created_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by l.source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb),
    'revenue_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', coalesce(src.name, 'No Source'), 'amount', x.amt) order by x.amt desc)
      from (
        select l.source_id, sum(p.amount) as amt
        from payments p
        join student_courses sc on sc.id = p.student_course_id
        join students s on s.id = sc.student_id
        left join leads l on l.id = s.source_lead_id
        where p.organization_id = app.current_organization_id() and p.status = 'paid' and p.student_course_id is not null
          and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
          and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
        group by l.source_id
      ) x
      left join lead_sources src on src.id = x.source_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_source_analytics from public, anon;
grant execute on function public.get_source_analytics to authenticated;

-- ---------------------------------------------------------------------------
-- Associate roster with real stats (brief section 8/29) -- replaces
-- Associates.tsx's mock `stats.{leads,students,revenue,...}`. Descriptive
-- only: alphabetical, never sorted/labeled by performance (brief section
-- 29's explicit "no ranking/leaderboard" instruction) -- any sorting by a
-- specific stat is a frontend presentation choice, not a "best associate"
-- label baked into the query.
-- ---------------------------------------------------------------------------

create function public.get_associate_roster()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', om.user_id,
    'name', pr.full_name,
    'email', pr.email,
    'phone', pr.phone,
    'avatar_url', pr.avatar_url,
    'status', pr.status,
    'joined_at', om.created_at,
    'leads_count', (select count(*) from leads l where l.assigned_to = om.user_id and l.organization_id = om.organization_id),
    'calls_count', (select count(*) from calls c where c.associate_id = om.user_id and c.organization_id = om.organization_id),
    'followups_count', (select count(*) from followups f where f.associate_id = om.user_id and f.organization_id = om.organization_id and f.status in ('pending', 'in_progress')),
    'students_count', (select count(*) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.associate_id = om.user_id and p.organization_id = om.organization_id and p.status = 'paid' and p.student_course_id is not null),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id and sc.status = 'active'),
    'last_activity_at', (select max(created_at) from activity_logs a where a.actor_id = om.user_id and a.organization_id = om.organization_id),
    'current_webinar_id', (select webinar_id from associate_current_webinar acw where acw.user_id = om.user_id)
  ) order by pr.full_name), '[]'::jsonb)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate';
$$;

revoke all on function public.get_associate_roster from public, anon;
grant execute on function public.get_associate_roster to authenticated;

comment on function public.get_associate_roster is
  'Descriptive operational data only -- no ranking, no performance score, no '
  'commission (brief section 8/29/44, commission remains parked). Returned '
  'alphabetically; any "top N by revenue" view is a frontend sort over this '
  'same data, never a second query or a labeled ranking.';
