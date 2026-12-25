-- ---------------------------------------------------------------------------
-- IST day boundaries -- timestamps stay UTC in storage (section 7); this is
-- the one place "what does 'today' mean in Asia/Kolkata" is computed, reused
-- by every bucket query below instead of repeating the timezone arithmetic.
-- ---------------------------------------------------------------------------

create function app.ist_day_start(p_at timestamptz default now())
returns timestamptz
language sql
stable
as $$
  select date_trunc('day', p_at at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
$$;

comment on function app.ist_day_start is
  'Start of the IST calendar day containing p_at, returned as a UTC instant. '
  '"Today" everywhere in the follow-up engine means [ist_day_start(now()), '
  'ist_day_start(now()) + 1 day) -- never a hard-coded UTC offset, and never '
  'a naive date column.';

-- ---------------------------------------------------------------------------
-- public.search_followups: the one query the Follow-ups workspace, Lead
-- Profile's follow-up history, and the Webinar lead workspace all use.
-- SECURITY INVOKER -- followups_select RLS (already status-gated via
-- app.current_user_id(), migration 0025) is the only access control.
-- ---------------------------------------------------------------------------

create function public.search_followups(
  p_query       text default null,
  p_bucket      text default null, -- 'today' | 'upcoming' | 'overdue' | 'completed' | 'cancelled' | null (all)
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
           f.reason ilike '%' || p_query || '%')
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

-- ---------------------------------------------------------------------------
-- Dashboard "Today's Work" (section 32) -- one small, cheap summary, not a
-- second analytics dashboard. Defaults to the caller's own follow-ups;
-- app.current_user_id() is null for a suspended/deactivated account, which
-- correctly yields all-zero counts rather than an error.
-- ---------------------------------------------------------------------------

create function public.get_followup_work_summary(p_assigned_to uuid default null)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'total_active_count', count(*) filter (where status in ('pending', 'in_progress', 'snoozed')),
    'overdue_count', count(*) filter (where status in ('pending', 'in_progress', 'overdue') and app.followup_due_at(f) < now()),
    'due_today_count', count(*) filter (
      where status in ('pending', 'in_progress', 'snoozed', 'overdue')
        and app.followup_due_at(f) >= app.ist_day_start(now()) and app.followup_due_at(f) < app.ist_day_start(now()) + interval '1 day'
    ),
    'upcoming_count', count(*) filter (
      where status in ('pending', 'in_progress', 'snoozed') and app.followup_due_at(f) >= app.ist_day_start(now()) + interval '1 day'
    ),
    'completed_today_count', count(*) filter (
      where status = 'completed' and completed_at >= app.ist_day_start(now()) and completed_at < app.ist_day_start(now()) + interval '1 day'
    )
  )
  from followups f
  where f.associate_id = coalesce(p_assigned_to, app.current_user_id());
$$;

grant execute on function public.get_followup_work_summary to authenticated;

-- ---------------------------------------------------------------------------
-- Bulk operations (section 36) -- assign / reschedule / cancel only.
-- Deliberately NOT bulk-complete: completing carries an outcome and drives
-- next-action confirmation, which isn't something to do unattended across a
-- multi-select.
-- ---------------------------------------------------------------------------

create function public.bulk_assign_followups(p_ids uuid[], p_assigned_to uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_failure int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_org_id uuid := app.current_organization_id();
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not (app.is_admin_or_above() or app.has_permission('followups.assign')) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: missing followups.assign permission';
  end if;
  if not exists (select 1 from organization_members where user_id = p_assigned_to and organization_id = v_org_id and is_active) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: target user is not an active member of this organization';
  end if;

  foreach v_id in array p_ids loop
    begin
      update followups set associate_id = p_assigned_to, assigned_by = auth.uid(), assigned_at = now(), updated_at = now()
      where id = v_id and organization_id = v_org_id;
      if not found then
        v_failure := v_failure + 1;
        v_errors := v_errors || jsonb_build_object('id', v_id, 'error', 'LEAD_NOT_FOUND');
      else
        v_success := v_success + 1;
      end if;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('id', v_id, 'error', sqlerrm);
    end;
  end loop;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (v_org_id, auth.uid(), 'FOLLOWUP_REASSIGNED', 'follow_up', null,
    format('Bulk-assigned %s follow-ups (%s failed).', v_success, v_failure));

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', 0, 'errors', v_errors);
end;
$$;

grant execute on function public.bulk_assign_followups to authenticated;

create function public.bulk_reschedule_followups(p_ids uuid[], p_new_scheduled_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_failure int := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_new_scheduled_at is null then
    raise exception 'INVALID_FOLLOWUP: new scheduled time is required';
  end if;

  foreach v_id in array p_ids loop
    begin
      perform public.reschedule_followup(v_id, p_new_scheduled_at);
      v_success := v_success + 1;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('id', v_id, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', 0, 'errors', v_errors);
end;
$$;

grant execute on function public.bulk_reschedule_followups to authenticated;

create function public.bulk_cancel_followups(p_ids uuid[], p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_success int := 0;
  v_failure int := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  foreach v_id in array p_ids loop
    begin
      perform public.cancel_followup(v_id, p_reason);
      v_success := v_success + 1;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('id', v_id, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', 0, 'errors', v_errors);
end;
$$;

grant execute on function public.bulk_cancel_followups to authenticated;
