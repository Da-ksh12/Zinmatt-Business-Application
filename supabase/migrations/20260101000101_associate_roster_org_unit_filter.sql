-- ---------------------------------------------------------------------------
-- get_associate_roster gains an optional p_org_unit_id: the Main/Sub
-- Franchise detail pages need "just this unit's associates", and the roster
-- doesn't return org_unit_id per row for the frontend to filter client-side.
-- Backward compatible: existing callers (Associates.tsx) pass nothing and
-- get exactly what they got before (everything RLS already lets them see).
-- ---------------------------------------------------------------------------

create or replace function public.get_associate_roster(p_org_unit_id uuid default null)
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
    'org_unit_id', om.org_unit_id,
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
  where om.organization_id = app.current_organization_id() and om.role = 'associate'
    and (p_org_unit_id is null or (app.can_access_org_unit(p_org_unit_id, om.organization_id) and app.org_unit_is_within(p_org_unit_id, om.org_unit_id)));
$$;

revoke all on function public.get_associate_roster(uuid) from public, anon;
grant execute on function public.get_associate_roster(uuid) to authenticated;

comment on function public.get_associate_roster(uuid) is
  'Descriptive operational data only -- no ranking, no performance score, no '
  'commission (brief section 8/29/44, commission remains parked). Returned '
  'alphabetically. p_org_unit_id (migration 0101) restricts to one Main/Sub '
  'Franchise''s own associates for its detail page -- omitted, this returns '
  'everything RLS already lets the caller see, unchanged from before.';
