-- ---------------------------------------------------------------------------
-- public.search_webinars: the list screen's one query, same shape as Phase
-- 3's search_leads -- SECURITY INVOKER, RLS (webinars_select, migration
-- 0042) is the only access control, so an associate never sees a draft
-- webinar here even though nothing in this function itself filters status.
-- ---------------------------------------------------------------------------

create function public.search_webinars(
  p_query      text default null,
  p_status     webinar_status[] default null,
  p_batch      text default null,
  p_from_date  date default null,
  p_to_date    date default null,
  p_page       integer default 1,
  p_page_size  integer default 20
)
returns jsonb
language sql
stable
as $$
  with filtered as (
    select w.* from webinars w
    where (p_query is null or p_query = '' or w.title ilike '%' || p_query || '%' or coalesce(w.batch, '') ilike '%' || p_query || '%' or w.id::text = p_query)
      and (p_status is null or w.status = any (p_status))
      and (p_batch is null or w.batch = p_batch)
      and (p_from_date is null or w.scheduled_date >= p_from_date)
      and (p_to_date is null or w.scheduled_date <= p_to_date)
  ),
  paged as (
    select f.*, count(*) over () as total_count,
      row_number() over (order by f.scheduled_date asc, f.scheduled_time asc) as rn
    from filtered f
    order by rn
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'webinars', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'organization_id', paged.organization_id, 'title', paged.title, 'topic', paged.topic,
      'description', paged.description, 'cover_image_url', paged.cover_image_url,
      'status', paged.status, 'mode', paged.mode, 'platform', paged.platform,
      'scheduled_date', paged.scheduled_date, 'scheduled_time', paged.scheduled_time, 'end_time', paged.end_time,
      'timezone', paged.timezone, 'batch', paged.batch, 'capacity', paged.capacity,
      'live_link', paged.live_link, 'published_at', paged.published_at,
      'created_by', paged.created_by, 'created_at', paged.created_at, 'updated_at', paged.updated_at,
      'registered_count', (select count(*) from webinar_registrations r where r.webinar_id = paged.id and r.status <> 'cancelled')
    ) order by paged.rn), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

grant execute on function public.search_webinars to authenticated;

-- ---------------------------------------------------------------------------
-- public.get_webinar_analytics: everything a detail/workspace screen needs
-- in one call -- the webinar row, org-wide stats (registered/attended/
-- no-show/interested/follow-up/converted/contacted, attendance & conversion
-- rate with explicit denominators, revenue), the per-associate distribution
-- (admin's "associate -> lead distribution -> progress"), and the calling
-- associate's own workload (for "Resume work: 31/50 leads worked"). Every
-- number is a live count against webinar_registrations/leads/payments --
-- nothing is a stored, driftable metric. SECURITY DEFINER because the
-- aggregate counts are webinar-wide (matching the brief's workspace mockup,
-- which shows associates the same aggregate numbers admin sees) even though
-- an associate's own `leads` visibility is row-scoped -- the one explicit
-- check is that the caller can see the webinar at all.
-- ---------------------------------------------------------------------------

create function public.get_webinar_analytics(p_webinar_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
  v_stats jsonb;
  v_associates jsonb;
  v_my jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select * into v_webinar from webinars where id = p_webinar_id and organization_id = app.current_organization_id();
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  with regs as (
    select r.status, l.status as lead_status, l.assigned_to, l.last_contact_at, l.call_attempts, l.converted_student_id
    from webinar_registrations r join leads l on l.id = r.lead_id
    where r.webinar_id = p_webinar_id
  )
  select jsonb_build_object(
    'registered_count', count(*) filter (where status <> 'cancelled'),
    'attended_count', count(*) filter (where status = 'attended'),
    'no_show_count', count(*) filter (where status = 'no_show'),
    'interested_count', count(*) filter (where lead_status = 'interested'),
    'followup_count', count(*) filter (where lead_status = 'follow_up'),
    'converted_count', count(*) filter (where converted_student_id is not null),
    'contacted_count', count(*) filter (where last_contact_at is not null or call_attempts > 0),
    'capacity', v_webinar.capacity,
    'is_full', (v_webinar.capacity is not null and count(*) filter (where status <> 'cancelled') >= v_webinar.capacity),
    'attendance_rate', case when count(*) filter (where status <> 'cancelled') > 0
      then round(100.0 * count(*) filter (where status = 'attended') / count(*) filter (where status <> 'cancelled'), 1) else 0 end,
    'conversion_rate', case when count(*) filter (where status <> 'cancelled') > 0
      then round(100.0 * count(*) filter (where converted_student_id is not null) / count(*) filter (where status <> 'cancelled'), 1) else 0 end,
    'revenue', coalesce((
      select sum(p.amount) from payments p
      join student_courses sc on sc.id = p.student_course_id
      join students s on s.id = sc.student_id
      where s.source_lead_id in (select lead_id from webinar_registrations where webinar_id = p_webinar_id)
    ), 0)
  ) into v_stats
  from regs;

  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', assigned_to, 'associate_name', full_name,
    'assigned_count', assigned_count, 'contacted_count', contacted_count,
    'interested_count', interested_count, 'followup_count', followup_count, 'converted_count', converted_count
  )), '[]'::jsonb) into v_associates
  from (
    select
      l.assigned_to,
      p.full_name,
      count(*) as assigned_count,
      count(*) filter (where l.last_contact_at is not null or l.call_attempts > 0) as contacted_count,
      count(*) filter (where l.status = 'interested') as interested_count,
      count(*) filter (where l.status = 'follow_up') as followup_count,
      count(*) filter (where l.converted_student_id is not null) as converted_count
    from webinar_registrations r
    join leads l on l.id = r.lead_id
    left join profiles p on p.id = l.assigned_to
    where r.webinar_id = p_webinar_id and r.status <> 'cancelled' and l.assigned_to is not null
    group by l.assigned_to, p.full_name
  ) x;

  select jsonb_build_object(
    'assigned_count', count(*),
    'contacted_count', count(*) filter (where l.last_contact_at is not null or l.call_attempts > 0),
    'interested_count', count(*) filter (where l.status = 'interested'),
    'followup_count', count(*) filter (where l.status = 'follow_up'),
    'converted_count', count(*) filter (where l.converted_student_id is not null)
  ) into v_my
  from webinar_registrations r join leads l on l.id = r.lead_id
  where r.webinar_id = p_webinar_id and r.status <> 'cancelled' and l.assigned_to = auth.uid();

  return jsonb_build_object('webinar', to_jsonb(v_webinar), 'stats', v_stats, 'associates', v_associates, 'my_workload', v_my);
end;
$$;

grant execute on function public.get_webinar_analytics to authenticated;

comment on function public.get_webinar_analytics is
  '"Worked" is defined as last_contact_at is not null or call_attempts > 0 -- '
  'a real activity signal, never "the associate merely opened the lead". '
  'See docs/webinar-management.md.';
