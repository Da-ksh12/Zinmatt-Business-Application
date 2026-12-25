create function public.get_tools_department_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'pending_requests', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'requested'
    ),
    'requests_today', (
      select count(*) from student_tools_status
      where organization_id = app.current_organization_id() and requested_at is not null
        and requested_at >= app.ist_day_start(now()) and requested_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'provided_today', (
      select count(*) from student_tools_status
      where organization_id = app.current_organization_id() and provided_at is not null
        and provided_at >= app.ist_day_start(now()) and provided_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'total_requested', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and requested_at is not null
    ),
    'total_provided', (
      select count(*) from student_tools_status where organization_id = app.current_organization_id() and status = 'provided'
    )
  );
$$;

revoke all on function public.get_tools_department_dashboard_summary from public, anon;
grant execute on function public.get_tools_department_dashboard_summary to authenticated;
