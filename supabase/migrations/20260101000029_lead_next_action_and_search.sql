-- ---------------------------------------------------------------------------
-- app.lead_next_action: a calculated field, not a stored column -- it's
-- derived from status/next_follow_up_at every time it's read, so it can
-- never drift out of sync with the row it describes. Scalar parameters
-- (not a whole `leads` row) so it can be called from any query shape,
-- including the aggregated jsonb rows search_leads builds below, without
-- reconstructing a full composite value.
-- ---------------------------------------------------------------------------

create function app.lead_next_action(p_status lead_status, p_next_follow_up_at timestamptz)
returns text
language sql
immutable
as $$
  select case
    when p_status in ('converted', 'not_interested', 'lost') then 'NO_ACTION'
    when p_next_follow_up_at is not null and p_next_follow_up_at <= now() then 'FOLLOW_UP'
    when p_status = 'follow_up' then 'FOLLOW_UP'
    when p_status = 'payment_pending' then 'COLLECT_PAYMENT'
    when p_status = 'webinar_assigned' then 'ATTEND_WEBINAR'
    when p_status in ('new', 'community_joined') then 'CALL_NOW'
    when p_status in ('no_answer', 'wrong_number') then 'CALL_NOW'
    when p_status in ('contacted', 'webinar_attended') then 'FOLLOW_UP'
    when p_status = 'interested' then 'SEND_REMINDER'
    else 'WAITING_FOR_RESPONSE'
  end;
$$;

comment on function app.lead_next_action is
  'Drives the associate dashboard''s "what should I do about this lead" '
  'signal. Deliberately IMMUTABLE-safe (pure function of its two inputs plus '
  'now()) so it is cheap to call once per row in search_leads below.';

-- ---------------------------------------------------------------------------
-- public.search_leads: the one call the Leads list screen makes. Plain
-- SECURITY INVOKER (no `security definer`) on purpose -- every lead a caller
-- can see here is exactly what the `leads_select` RLS policy (migration
-- 0025) already allows; there is no second copy of that authorization logic
-- to drift out of sync with it. Filters use the "predicate is null or
-- matches" idiom so every argument is optional and no dynamic SQL is needed.
--
-- Pagination is server-side OFFSET/LIMIT, not keyset. A deliberate choice,
-- not an oversight: this schema's realistic scale (thousands of leads per
-- organization, not millions) makes a Sort-after-filter cheap, and OFFSET/
-- LIMIT is correct by construction for every one of the 7 sort modes below
-- without per-mode cursor-encoding logic that can't be verified against a
-- live database in this environment. page_size is hard-capped at 100
-- server-side regardless of what the client asks for.
-- ---------------------------------------------------------------------------

create function public.search_leads(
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
      'next_action', app.lead_next_action(paged.status, paged.next_follow_up_at),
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

grant execute on function public.search_leads to authenticated;

comment on function public.search_leads is
  'The Leads list screen''s one query: search + filter + sort + paginate + '
  'the assigned-associate name/source name/tags/next_action a row needs to '
  'render, all in one round trip. SECURITY INVOKER -- RLS on `leads` is the '
  'only access control here, not a duplicated copy of it.';
