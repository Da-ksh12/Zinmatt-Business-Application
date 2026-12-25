-- ---------------------------------------------------------------------------
-- public.search_followups (0050) had no way to fetch a single follow-up by
-- id -- unlike public.search_leads, which matches `l.id::text = p_query`
-- (0029), it only matched person name/phone/reason. The frontend follow-up
-- service needs an efficient single-row reload right after create_followup
-- (mirroring leadService.getLeadById). Adding the same id-match clause here.
--
-- CREATE OR REPLACE resets a function's search_path (the same regression
-- 0054 already had to fix once for search_leads after 0048's replace), so
-- this migration re-applies it in the same breath.
-- ---------------------------------------------------------------------------

create or replace function public.search_followups(
  p_query       text default null,
  p_bucket      text default null,
  p_status      followup_status[] default null,
  p_priority    followup_priority[] default null,
  p_type        followup_type[] default null,
  p_assigned_to uuid[] default null,
  p_lead_id     uuid default null,
  p_student_id  uuid default null,
  p_webinar_id  uuid default null,
  p_sort        text default 'scheduled_asc',
  p_page        integer default 1,
  p_page_size   integer default 20
)
returns jsonb
language sql
stable
as $$
  with filtered as (
    select f.*, coalesce(l.name, s.name) as person_name, coalesce(l.phone, s.phone) as person_phone,
           l.webinar_id as lead_webinar_id, l.status as lead_status
    from followups f
    left join leads l on l.id = f.lead_id
    left join students s on s.id = f.student_id
    where (p_query is null or p_query = '' or
           coalesce(l.name, s.name) ilike '%' || p_query || '%' or
           coalesce(l.phone, s.phone) ilike '%' || p_query || '%' or
           f.reason ilike '%' || p_query || '%' or
           f.id::text = p_query)
      and (p_status is null or f.status = any (p_status))
      and (p_priority is null or f.priority = any (p_priority))
      and (p_type is null or f.type = any (p_type))
      and (p_assigned_to is null or f.associate_id = any (p_assigned_to))
      and (p_lead_id is null or f.lead_id = p_lead_id)
      and (p_student_id is null or f.student_id = p_student_id)
      and (p_webinar_id is null or l.webinar_id = p_webinar_id)
      and (
        p_bucket is null
        or (p_bucket = 'completed' and f.status = 'completed')
        or (p_bucket = 'cancelled' and f.status = 'cancelled')
        or (p_bucket = 'overdue' and f.status in ('pending', 'in_progress', 'overdue')
            and app.followup_due_at(f) < now())
        or (p_bucket = 'today' and f.status in ('pending', 'in_progress', 'snoozed', 'overdue')
            and app.followup_due_at(f) >= app.ist_day_start(now())
            and app.followup_due_at(f) < app.ist_day_start(now()) + interval '1 day')
        or (p_bucket = 'upcoming' and f.status in ('pending', 'in_progress', 'snoozed')
            and app.followup_due_at(f) >= app.ist_day_start(now()) + interval '1 day')
      )
  ),
  paged as (
    select f.*, count(*) over () as total_count,
      row_number() over (
        order by
          case when p_sort = 'scheduled_asc' then coalesce(f.due_at, f.scheduled_at) end asc,
          case when p_sort = 'scheduled_desc' then coalesce(f.due_at, f.scheduled_at) end desc,
          case when p_sort = 'priority' then
            case f.priority when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end
          end asc,
          case when p_sort = 'created_desc' then f.created_at end desc,
          coalesce(f.due_at, f.scheduled_at) asc, f.id desc
      ) as rn
    from filtered f
    order by rn
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'followups', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'organization_id', paged.organization_id,
      'lead_id', paged.lead_id, 'student_id', paged.student_id,
      'person_name', paged.person_name, 'person_phone', paged.person_phone,
      'lead_webinar_id', paged.lead_webinar_id, 'lead_status', paged.lead_status,
      'associate_id', paged.associate_id, 'created_by', paged.created_by,
      'type', paged.type, 'title', paged.reason, 'description', paged.description,
      'scheduled_at', paged.scheduled_at, 'due_at', coalesce(paged.due_at, paged.scheduled_at),
      'priority', paged.priority, 'status', paged.status,
      'is_overdue', (paged.status in ('pending', 'in_progress', 'overdue') and coalesce(paged.due_at, paged.scheduled_at) < now()),
      'completed_at', paged.completed_at, 'completed_by', paged.completed_by, 'outcome', paged.outcome,
      'notes', paged.notes, 'source', paged.source, 'source_entity_id', paged.source_entity_id,
      'snooze_count', paged.snooze_count, 'cancel_reason', paged.cancel_reason,
      'created_at', paged.created_at, 'updated_at', paged.updated_at
    ) order by paged.rn), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

grant execute on function public.search_followups to authenticated;
alter function public.search_followups(text, text, followup_status[], followup_priority[], followup_type[], uuid[], uuid, uuid, uuid, text, integer, integer)
  set search_path = public, pg_temp;
