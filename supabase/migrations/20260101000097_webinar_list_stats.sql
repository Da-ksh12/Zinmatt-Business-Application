-- ---------------------------------------------------------------------------
-- Webinar list cards showed 0 for interested / converted / revenue because
-- search_webinars (SECURITY INVOKER, so RLS-scoped) only ever returned the
-- registration count. This returns the same org-wide numbers the detail page
-- already shows (get_webinar_analytics), for many webinars in one call.
--
-- SECURITY DEFINER for the same reason as get_webinar_analytics: the counts
-- are webinar-wide even though an associate only sees their own leads. Row
-- visibility mirrors webinars_select: same organization, and drafts are
-- admin-only.
-- ---------------------------------------------------------------------------

create function public.get_webinar_list_stats(p_webinar_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'webinar_id', w.id,
    'registered_count', s.registered_count,
    'interested_count', s.interested_count,
    'converted_count', s.converted_count,
    'revenue', s.revenue
  )), '[]'::jsonb)
  from webinars w
  cross join lateral (
    select
      count(*) filter (where r.status <> 'cancelled') as registered_count,
      count(*) filter (where l.status = 'interested') as interested_count,
      count(*) filter (where l.converted_student_id is not null) as converted_count,
      coalesce((
        select sum(p.amount) from payments p
        join student_courses sc on sc.id = p.student_course_id
        join students st on st.id = sc.student_id
        where st.source_lead_id in (select wr.lead_id from webinar_registrations wr where wr.webinar_id = w.id)
      ), 0) as revenue
    from webinar_registrations r
    join leads l on l.id = r.lead_id
    where r.webinar_id = w.id
  ) s
  where w.id = any (p_webinar_ids)
    and w.organization_id = app.current_organization_id()
    and (w.status <> 'draft' or app.is_admin_or_above());
$$;

revoke all on function public.get_webinar_list_stats(uuid[]) from public, anon;
grant execute on function public.get_webinar_list_stats(uuid[]) to authenticated;
