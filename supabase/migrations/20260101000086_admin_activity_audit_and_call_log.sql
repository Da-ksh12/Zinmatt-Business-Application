-- ---------------------------------------------------------------------------
-- Phase 10: /admin/activity (business timeline + a separate audit tab --
-- brief section 33/34 explicitly keeps these two concepts distinct, never
-- merged), payment sync-failure visibility (section 17/18), and /admin/calls
-- (a raw call activity log, distinct from the existing aggregate
-- /admin/call-analytics page built in Phase 8).
-- ---------------------------------------------------------------------------

create function public.list_organization_activity(
  p_entity_type text default null,
  p_page        integer default 1,
  p_page_size   integer default 20
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select a.*, pr.full_name as actor_name
    from activity_logs a
    left join profiles pr on pr.id = a.actor_id
    where a.organization_id = app.current_organization_id()
      and (p_entity_type is null or a.entity_type = p_entity_type)
  ),
  paged as (
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.created_at desc
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'actor_id', paged.actor_id, 'actor_name', paged.actor_name, 'action', paged.action,
      'entity_type', paged.entity_type, 'entity_id', paged.entity_id, 'entity_name', paged.entity_name,
      'detail', paged.detail, 'created_at', paged.created_at
    ) order by paged.created_at desc), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

revoke all on function public.list_organization_activity from public, anon;
grant execute on function public.list_organization_activity to authenticated;

comment on function public.list_organization_activity is
  'The business-facing timeline (activity_logs) -- distinct from '
  'list_audit_logs below (audit_logs, security/compliance). SECURITY '
  'INVOKER: activity_logs_select already allows any org member to see the '
  'whole organization''s activity (a deliberate Phase 1 design, not '
  'admin-only), so this RPC does not additionally restrict it.';

-- ---------------------------------------------------------------------------
-- Audit log (brief section 34) -- admin-only, already enforced entirely by
-- audit_logs_select RLS (organization_id match AND is_admin_or_above()) --
-- no additional check needed here, same reasoning as above. old_values/
-- new_values are ordinary business field snapshots (role changes, status
-- changes, template bodies, ...), never a credential/secret -- nothing here
-- needs scrubbing (confirmed: no INSERT into audit_logs anywhere in this
-- schema ever writes a password/token/API key).
-- ---------------------------------------------------------------------------

create function public.list_audit_logs(
  p_table_name text default null,
  p_page       integer default 1,
  p_page_size  integer default 20
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select au.*, pr.full_name as actor_name
    from audit_logs au
    left join profiles pr on pr.id = au.actor_id
    where au.organization_id = app.current_organization_id()
      and (p_table_name is null or au.table_name = p_table_name)
  ),
  paged as (
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.created_at desc
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'actor_id', paged.actor_id, 'actor_name', paged.actor_name, 'action', paged.action,
      'table_name', paged.table_name, 'record_id', paged.record_id,
      'old_values', paged.old_values, 'new_values', paged.new_values, 'created_at', paged.created_at
    ) order by paged.created_at desc), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

revoke all on function public.list_audit_logs from public, anon;
grant execute on function public.list_audit_logs to authenticated;

-- ---------------------------------------------------------------------------
-- Payment sync issues (brief section 17/18) -- payment_webhook_events rows
-- that never reconciled cleanly. Confirmed via repo-wide search: nothing in
-- the frontend has ever read this table before this phase.
-- ---------------------------------------------------------------------------

create function public.list_payment_sync_issues(p_page integer default 1, p_page_size integer default 20)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select e.* from payment_webhook_events e
    where e.organization_id = app.current_organization_id() and e.processing_status in ('failed', 'ignored', 'pending')
  ),
  paged as (
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.received_at desc
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'provider', paged.provider, 'provider_event_id', paged.provider_event_id,
      'event_type', paged.event_type, 'processing_status', paged.processing_status,
      'processing_error', paged.processing_error, 'payment_id', paged.payment_id,
      'received_at', paged.received_at, 'processed_at', paged.processed_at
    ) order by paged.received_at desc), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

revoke all on function public.list_payment_sync_issues from public, anon;
grant execute on function public.list_payment_sync_issues to authenticated;

comment on function public.list_payment_sync_issues is
  'SECURITY INVOKER: payment_webhook_events_select RLS is already '
  'admin-only (app.is_admin_or_above() and organization match) -- a '
  'non-admin caller gets zero rows, not an error.';

-- ---------------------------------------------------------------------------
-- Call activity log (brief section 21) -- a raw, filterable list of
-- individual call attempts, distinct from get_admin_call_analytics'
-- aggregate summary (Phase 8). Never fabricates duration/connected/
-- recording -- returns exactly what calls/call_attempts actually hold.
-- ---------------------------------------------------------------------------

create function public.search_call_activity(
  p_associate_id uuid[] default null,
  p_date_from    date default null,
  p_date_to      date default null,
  p_outcome      call_outcome[] default null,
  p_lead_id      uuid default null,
  p_webinar_id   uuid[] default null,
  p_page         integer default 1,
  p_page_size    integer default 20
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select
      ca.id, ca.lead_id, ca.associate_id, ca.outcome, ca.notes, ca.attempted_at,
      c.id as call_id, c.status as call_status, c.duration_seconds, c.provider, c.session_id,
      l.name as lead_name, l.phone as lead_phone, l.webinar_id,
      pr.full_name as associate_name,
      exists (select 1 from followups f where f.lead_id = ca.lead_id and f.created_at >= ca.attempted_at and f.created_at < ca.attempted_at + interval '5 minutes') as followup_created
    from call_attempts ca
    left join calls c on c.id = ca.call_id
    left join leads l on l.id = ca.lead_id
    left join profiles pr on pr.id = ca.associate_id
    where ca.organization_id = app.current_organization_id()
      and (p_associate_id is null or ca.associate_id = any (p_associate_id))
      and (p_date_from is null or (ca.attempted_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (ca.attempted_at at time zone 'Asia/Kolkata')::date <= p_date_to)
      and (p_outcome is null or ca.outcome = any (p_outcome))
      and (p_lead_id is null or ca.lead_id = p_lead_id)
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
  ),
  paged as (
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.attempted_at desc
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'lead_id', paged.lead_id, 'lead_name', paged.lead_name, 'lead_phone', paged.lead_phone,
      'associate_id', paged.associate_id, 'associate_name', paged.associate_name,
      'outcome', paged.outcome, 'notes', paged.notes, 'attempted_at', paged.attempted_at,
      'call_status', paged.call_status, 'duration_seconds', paged.duration_seconds, 'provider', paged.provider,
      'session_id', paged.session_id, 'followup_created', paged.followup_created
    ) order by paged.attempted_at desc), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

revoke all on function public.search_call_activity from public, anon;
grant execute on function public.search_call_activity to authenticated;

comment on function public.search_call_activity is
  'duration_seconds/call_status/provider are returned exactly as stored --'
  ' null/''initiated'' for every native call this app can create today, '
  'never fabricated (brief section 21/29). followup_created is a best-effort '
  'proximity heuristic (a follow-up created within 5 minutes of this '
  'attempt for the same lead), not a stored foreign key -- there is no '
  'direct call_attempts -> followups link in the schema.';

create index if not exists call_attempts_attempted_at_idx on call_attempts(attempted_at desc);
