-- ---------------------------------------------------------------------------
-- Phase 8: operational call metrics (brief section 24). Both functions are
-- SECURITY INVOKER, relying entirely on call_attempts_select/calls_select
-- RLS -- the same trust model as public.get_followup_work_summary (migration
-- 0050): an associate's own rows come back regardless of which id is
-- passed, and an admin's org-wide access comes from the RLS policy itself,
-- not a role check duplicated in the function body. Every number here is a
-- real count from calls/call_attempts -- nothing here ranks or labels any
-- associate "best"/"worst" (brief section 24's explicit instruction).
-- ---------------------------------------------------------------------------

create function public.get_call_metrics(
  p_associate_id uuid default null,
  p_date_from    date default current_date,
  p_date_to      date default current_date
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'calls_initiated', (
      select count(*) from calls c
      where c.associate_id = coalesce(p_associate_id, app.current_user_id())
        and (c.started_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'connected', (
      select count(*) from calls c
      where c.associate_id = coalesce(p_associate_id, app.current_user_id())
        and c.status = 'connected'
        and (c.started_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'completed_attempts', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id())
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'interested', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id()) and a.outcome = 'interested'
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'call_backs', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id()) and a.outcome = 'call_back'
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'not_interested', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id()) and a.outcome = 'not_interested'
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'no_answer', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id()) and a.outcome = 'no_answer'
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'wrong_number', (
      select count(*) from call_attempts a
      where a.associate_id = coalesce(p_associate_id, app.current_user_id()) and a.outcome = 'wrong_number'
        and (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    )
  );
$$;

revoke all on function public.get_call_metrics from public, anon;
grant execute on function public.get_call_metrics to authenticated;

-- Admin operational view (brief section 24): org volume, by-associate,
-- by-webinar, by-date, outcome distribution -- one cheap call rather than
-- four round trips. Ordered alphabetically/chronologically only, never by
-- a "performance" metric.
create function public.get_admin_call_analytics(
  p_date_from date default current_date,
  p_date_to   date default current_date
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with scoped as (
    select a.* from call_attempts a
    where (a.attempted_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
  )
  select jsonb_build_object(
    'total_calls', (
      select count(*) from calls c where (c.started_at at time zone 'Asia/Kolkata')::date between p_date_from and p_date_to
    ),
    'total_attempts', (select count(*) from scoped),
    'by_outcome', coalesce((
      select jsonb_agg(jsonb_build_object('outcome', outcome, 'count', cnt) order by outcome)
      from (select outcome, count(*) as cnt from scoped group by outcome) o
    ), '[]'::jsonb),
    'by_associate', coalesce((
      select jsonb_agg(jsonb_build_object('associate_id', p.id, 'associate_name', p.full_name, 'count', s.cnt) order by p.full_name)
      from (select associate_id, count(*) as cnt from scoped group by associate_id) s
      join profiles p on p.id = s.associate_id
    ), '[]'::jsonb),
    'by_date', coalesce((
      select jsonb_agg(jsonb_build_object('date', d, 'count', cnt) order by d)
      from (select (attempted_at at time zone 'Asia/Kolkata')::date as d, count(*) as cnt from scoped group by 1) x
    ), '[]'::jsonb),
    'by_webinar', coalesce((
      select jsonb_agg(jsonb_build_object('webinar_id', w.id, 'webinar_title', w.title, 'count', x.cnt) order by w.title)
      from (
        select l.webinar_id, count(*) as cnt
        from scoped s join leads l on l.id = s.lead_id
        where l.webinar_id is not null
        group by l.webinar_id
      ) x
      join webinars w on w.id = x.webinar_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_admin_call_analytics from public, anon;
grant execute on function public.get_admin_call_analytics to authenticated;

comment on function public.get_admin_call_analytics is
  'SECURITY INVOKER: relies entirely on call_attempts_select RLS. An '
  'associate calling this only ever sees their own rows aggregated (RLS, '
  'not a role check, is what restricts it) -- an admin sees the whole '
  'organization because can_access_org_unit(null, organization_id) already '
  'grants that in call_attempts_select (migration 0071).';
