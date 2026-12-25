-- ---------------------------------------------------------------------------
-- Final hierarchy UX pass: list_organization_activity gains an optional
-- p_actor_id filter so a Main/Sub Franchise or Associate detail page's
-- "View Activity" link can show just THAT entity's activity, not the
-- viewer's entire (already correctly RLS-scoped) feed. Same additive-
-- overload pattern as get_associate_roster (migration 0101) -- existing
-- callers that don't pass p_actor_id are unaffected.
-- ---------------------------------------------------------------------------

create function public.list_organization_activity(
  p_entity_type text default null,
  p_page        integer default 1,
  p_page_size   integer default 20,
  p_actor_id    uuid[] default null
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
      and (p_actor_id is null or a.actor_id = any (p_actor_id))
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

revoke all on function public.list_organization_activity(text, integer, integer, uuid[]) from public, anon;
grant execute on function public.list_organization_activity(text, integer, integer, uuid[]) to authenticated;

comment on function public.list_organization_activity(text, integer, integer, uuid[]) is
  'p_actor_id (migration 0102) narrows to specific actors for a detail '
  'page''s "View Activity" drill-down -- RLS (activity_logs_select, '
  'migration 0098) is still the only real access control either way.';
