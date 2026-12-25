-- ---------------------------------------------------------------------------
-- The Next Action Engine (section 21). One centralized computation per
-- entity type -- app.compute_lead_next_action() / app.compute_student_next_action()
-- -- used everywhere a next action is shown (search_leads below, the Lead
-- Profile RPC, the Dashboard's Today's Work query in migration 0050) so
-- there is exactly one place this logic lives, not one per frontend screen.
--
-- Supersedes Phase 3's app.lead_next_action(status, next_follow_up_at)
-- (migration 0029), which only looked at the denormalized
-- leads.next_follow_up_at timestamp. This version looks at the real,
-- authoritative source -- the soonest active (pending/in_progress/snoozed)
-- followups row -- so a next action always reflects an actual scheduled
-- task, not just a timestamp that could drift from it. The old function is
-- left in place (harmless, still correct as far as it goes) but nothing new
-- calls it after this migration.
-- ---------------------------------------------------------------------------

create function app.compute_lead_next_action(p_lead_id uuid, p_lead_status lead_status)
returns text
language sql
stable
as $$
  with active_followup as (
    select f.type, app.followup_due_at(f) as due_at
    from followups f
    where f.lead_id = p_lead_id and f.status in ('pending', 'in_progress', 'snoozed')
    order by f.scheduled_at asc
    limit 1
  )
  select case
    when p_lead_status in ('converted', 'not_interested', 'lost') then 'NO_ACTION'
    when (select due_at from active_followup) is not null and (select due_at from active_followup) <= now() then
      case (select type from active_followup)
        when 'payment_reminder' then 'SEND_PAYMENT_REMINDER'
        when 'emi_collection' then 'COLLECT_PAYMENT'
        when 'webinar_reminder' then 'ATTEND_WEBINAR'
        when 'webinar_followup' then 'WEBINAR_FOLLOWUP'
        else 'CALL'
      end
    when (select due_at from active_followup) is not null then 'WAIT'
    when p_lead_status = 'payment_pending' then 'COLLECT_PAYMENT'
    when p_lead_status = 'webinar_assigned' then 'ATTEND_WEBINAR'
    when p_lead_status in ('new', 'community_joined', 'no_answer', 'wrong_number') then 'CALL'
    when p_lead_status in ('contacted', 'webinar_attended', 'interested') then 'FOLLOW_UP'
    else 'WAIT'
  end;
$$;

comment on function app.compute_lead_next_action is
  'The one next-action computation for leads: converted/lost/not_interested '
  'terminal -> NO_ACTION; an active follow-up already due -> an action typed '
  'by that follow-up''s type; an active follow-up not yet due -> WAIT; '
  'otherwise derived from the lead''s own CRM status. Not stored -- always '
  'computed fresh, can never drift from the rows it describes.';

-- Students: prepares the payment-aware branch for Phase 7 (EMI/payment
-- engine) without building any new payment logic here -- it only reads the
-- installments/payment_plans tables Phase 1 already created.
create function app.compute_student_next_action(p_student_id uuid)
returns text
language sql
stable
as $$
  with active_followup as (
    select f.type, app.followup_due_at(f) as due_at
    from followups f
    where f.student_id = p_student_id and f.status in ('pending', 'in_progress', 'snoozed')
    order by f.scheduled_at asc
    limit 1
  ),
  overdue_installment as (
    select i.id from installments i
    join payment_plans pp on pp.id = i.payment_plan_id
    join student_courses sc on sc.id = pp.student_course_id
    where sc.student_id = p_student_id and i.status in ('due', 'overdue')
    limit 1
  )
  select case
    when (select due_at from active_followup) is not null and (select due_at from active_followup) <= now() then
      case (select type from active_followup)
        when 'payment_reminder' then 'SEND_PAYMENT_REMINDER'
        when 'emi_collection' then 'COLLECT_PAYMENT'
        else 'CALL'
      end
    when (select due_at from active_followup) is not null then 'WAIT'
    when exists (select 1 from overdue_installment) then 'COLLECT_PAYMENT'
    else 'NO_ACTION'
  end;
$$;

-- ---------------------------------------------------------------------------
-- public.search_leads is redefined here with exactly one change: the
-- next_action field now calls app.compute_lead_next_action(id, status)
-- instead of the old app.lead_next_action(status, next_follow_up_at).
-- Everything else in the function body is unchanged from migration 0029.
-- ---------------------------------------------------------------------------

create or replace function public.search_leads(
  p_query                text default null,
  p_status               lead_status[] default null,
  p_temperature          lead_temperature[] default null,
  p_source_id            uuid[] default null,
  p_assigned_to          uuid[] default null,
  p_webinar_id           uuid[] default null,
  p_batch                text default null,
  p_community_joined     boolean default null,
  p_created_after        timestamptz default null,
  p_created_before       timestamptz default null,
  p_last_contacted_after timestamptz default null,
  p_next_followup_before timestamptz default null,
  p_tag_ids              uuid[] default null,
  p_sort                 text default 'newest',
  p_page                 integer default 1,
  p_page_size            integer default 20
)
returns jsonb
language sql
stable
as $$
  with filtered as (
    select l.*
    from leads l
    where (p_query is null or p_query = '' or
           l.name ilike '%' || p_query || '%' or
           l.phone ilike '%' || p_query || '%' or
           l.phone_normalized ilike '%' || p_query || '%' or
           l.email ilike '%' || p_query || '%' or
           coalesce(l.campaign, '') ilike '%' || p_query || '%' or
           l.id::text = p_query)
      and (p_status is null or l.status = any (p_status))
      and (p_temperature is null or l.temperature = any (p_temperature))
      and (p_source_id is null or l.source_id = any (p_source_id))
      and (p_assigned_to is null or l.assigned_to = any (p_assigned_to))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
      and (p_batch is null or l.batch = p_batch)
      and (p_community_joined is null or l.community_joined = p_community_joined)
      and (p_created_after is null or l.created_at >= p_created_after)
      and (p_created_before is null or l.created_at <= p_created_before)
      and (p_last_contacted_after is null or l.last_contact_at >= p_last_contacted_after)
      and (p_next_followup_before is null or l.next_follow_up_at <= p_next_followup_before)
      and (p_tag_ids is null or exists (
        select 1 from lead_tags lt where lt.lead_id = l.id and lt.tag_id = any (p_tag_ids)
      ))
  ),
  paged as (
    select f.*, count(*) over () as total_count,
      row_number() over (
        order by
          case when p_sort = 'oldest' then f.created_at end asc,
          case when p_sort = 'newest' then f.created_at end desc,
          case when p_sort = 'recently_contacted' then f.last_contact_at end desc nulls last,
          case when p_sort = 'least_recently_contacted' then f.last_contact_at end asc nulls first,
          case when p_sort = 'next_followup' then f.next_follow_up_at end asc nulls last,
          case when p_sort = 'name_asc' then f.name end asc,
          case when p_sort = 'name_desc' then f.name end desc,
          f.created_at desc, f.id desc
      ) as rn
    from filtered f
    order by rn
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'leads', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'organization_id', paged.organization_id, 'org_unit_id', paged.org_unit_id,
      'assigned_to', paged.assigned_to, 'assigned_to_name', p.full_name,
      'name', paged.name, 'phone', paged.phone, 'phone_normalized', paged.phone_normalized, 'email', paged.email,
      'source_id', paged.source_id, 'source_name', src.name, 'source_reference', paged.source_reference,
      'campaign', paged.campaign, 'campaign_id', paged.campaign_id, 'ad_name', paged.ad_name, 'ad_id', paged.ad_id,
      'community_joined', paged.community_joined, 'community_joined_at', paged.community_joined_at,
      'webinar_id', paged.webinar_id, 'batch', paged.batch,
      'status', paged.status, 'temperature', paged.temperature, 'call_attempts', paged.call_attempts,
      'last_contact_at', paged.last_contact_at, 'last_activity_at', paged.last_activity_at,
      'next_follow_up_at', paged.next_follow_up_at,
      'converted_student_id', paged.converted_student_id, 'converted_at', paged.converted_at, 'converted_by', paged.converted_by,
      'lost_reason', paged.lost_reason, 'created_by', paged.created_by,
      'created_at', paged.created_at, 'updated_at', paged.updated_at,
      'next_action', app.compute_lead_next_action(paged.id, paged.status),
      'tags', coalesce((
        select jsonb_agg(jsonb_build_object('id', tg.id, 'name', tg.name, 'color', tg.color))
        from lead_tags lt join tags tg on tg.id = lt.tag_id where lt.lead_id = paged.id
      ), '[]'::jsonb)
    ) order by paged.rn), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged
  left join profiles p on p.id = paged.assigned_to
  left join lead_sources src on src.id = paged.source_id;
$$;

-- ---------------------------------------------------------------------------
-- Profile-page RPCs: one lead/student's next action + the active follow-up
-- driving it, in one call (avoids the Lead/Student Profile screen needing to
-- separately fetch followups and re-derive this itself).
-- ---------------------------------------------------------------------------

create function public.get_lead_next_action(p_lead_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_lead leads;
  v_followup followups;
begin
  select * into v_lead from leads where id = p_lead_id;
  if v_lead.id is null then
    raise exception 'LEAD_NOT_FOUND: lead not found';
  end if;

  select * into v_followup from followups
  where lead_id = p_lead_id and status in ('pending', 'in_progress', 'snoozed')
  order by scheduled_at asc limit 1;

  return jsonb_build_object(
    'next_action', app.compute_lead_next_action(p_lead_id, v_lead.status),
    'active_followup', case when v_followup.id is not null then to_jsonb(v_followup) else null end
  );
end;
$$;

grant execute on function public.get_lead_next_action to authenticated;

create function public.get_student_next_action(p_student_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_followup followups;
begin
  if not exists (select 1 from students where id = p_student_id) then
    raise exception 'LEAD_NOT_FOUND: student not found';
  end if;

  select * into v_followup from followups
  where student_id = p_student_id and status in ('pending', 'in_progress', 'snoozed')
  order by scheduled_at asc limit 1;

  return jsonb_build_object(
    'next_action', app.compute_student_next_action(p_student_id),
    'active_followup', case when v_followup.id is not null then to_jsonb(v_followup) else null end
  );
end;
$$;

grant execute on function public.get_student_next_action to authenticated;

comment on function public.get_lead_next_action is
  'SECURITY INVOKER: relies entirely on leads_select/followups_select RLS -- '
  'a caller who cannot see the lead cannot call this usefully (the initial '
  'select finds nothing and raises LEAD_NOT_FOUND).';
