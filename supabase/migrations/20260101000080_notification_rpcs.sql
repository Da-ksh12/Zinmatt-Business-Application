-- ---------------------------------------------------------------------------
-- Phase 9 public RPC surface: Notification Center (list/count/read),
-- preferences, admin warnings, message templates, push subscriptions.
-- ---------------------------------------------------------------------------

create function public.list_notifications(
  p_category    text default null,
  p_unread_only boolean default false,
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
    select n.* from notifications n
    where n.user_id = app.current_user_id()
      and (p_category is null or app.notification_category(n.type) = p_category)
      and (not p_unread_only or n.read_at is null)
  ),
  paged as (
    select f.*, count(*) over () as total_count
    from filtered f
    order by f.created_at desc
    limit least(greatest(coalesce(p_page_size, 20), 1), 100)
    offset greatest(coalesce(p_page, 1) - 1, 0) * least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  select jsonb_build_object(
    'notifications', coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id, 'type', paged.type, 'title', paged.title, 'body', paged.body,
      'entity_type', paged.entity_type, 'entity_id', paged.entity_id,
      'action_url', paged.action_url, 'priority', paged.priority,
      'category', app.notification_category(paged.type),
      'read_at', paged.read_at, 'created_at', paged.created_at, 'expires_at', paged.expires_at
    ) order by paged.created_at desc), '[]'::jsonb),
    'total_count', coalesce(max(paged.total_count), 0),
    'page', greatest(coalesce(p_page, 1), 1),
    'page_size', least(greatest(coalesce(p_page_size, 20), 1), 100)
  )
  from paged;
$$;

revoke all on function public.list_notifications from public, anon;
grant execute on function public.list_notifications to authenticated;

comment on function public.list_notifications is
  'SECURITY INVOKER: relies entirely on notifications_select RLS -- always '
  'scoped to app.current_user_id() explicitly too, so it can never be asked '
  'for someone else''s notifications regardless.';

-- The one query the badge/sidebar/bottom-nav all call (brief section 5) --
-- a partial index (notifications_unread_idx, migration 0077) keeps this
-- fast regardless of how much notification history exists.
create function public.get_unread_notification_count()
returns integer
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select count(*)::integer from notifications where user_id = app.current_user_id() and read_at is null;
$$;

revoke all on function public.get_unread_notification_count from public, anon;
grant execute on function public.get_unread_notification_count to authenticated;

create function public.mark_notification_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update notifications set read_at = coalesce(read_at, now()), status = 'read'
  where id = p_id and user_id = auth.uid();
  -- No error if not found/not owned -- silently a no-op, matching the
  -- brief's "do not mark unrelated notifications as read" by construction
  -- (the where clause is the only thing that could ever match, and it only
  -- ever matches the caller's own row).
end;
$$;

revoke all on function public.mark_notification_read from public, anon;
grant execute on function public.mark_notification_read to authenticated;

create function public.mark_all_notifications_read(p_category text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  with updated as (
    update notifications set read_at = now(), status = 'read'
    where user_id = auth.uid() and read_at is null
      and (p_category is null or app.notification_category(type) = p_category)
    returning 1
  )
  select count(*) into v_count from updated;
  return v_count;
end;
$$;

revoke all on function public.mark_all_notifications_read from public, anon;
grant execute on function public.mark_all_notifications_read to authenticated;

-- ---------------------------------------------------------------------------
-- Preferences (brief section 7) -- one toggle per category, applied to both
-- channels this phase actually uses (in_app, push). Admin messages/warnings
-- are intentionally not offered as a toggle at all (app.is_notification_critical
-- means the preference is never consulted for them either way).
-- ---------------------------------------------------------------------------

create function public.get_notification_preferences()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(category, enabled), '{}'::jsonb)
  from (
    select cat as category, coalesce(bool_and(np.enabled), true) as enabled
    from unnest(array['leads', 'followups', 'payments', 'webinars', 'calls', 'students']) as cat
    left join notification_preferences np on np.user_id = app.current_user_id() and np.event_type = cat and np.channel = 'in_app'
    group by cat
  ) prefs;
$$;

revoke all on function public.get_notification_preferences from public, anon;
grant execute on function public.get_notification_preferences to authenticated;

create function public.set_notification_preference(p_category text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_category not in ('leads', 'followups', 'payments', 'webinars', 'calls', 'students') then
    raise exception 'INVALID_CATEGORY: % is not a configurable notification category', p_category;
  end if;

  insert into notification_preferences (user_id, event_type, channel, enabled)
  values (auth.uid(), p_category, 'in_app', p_enabled), (auth.uid(), p_category, 'push', p_enabled)
  on conflict (user_id, event_type, channel) do update set enabled = excluded.enabled;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'notification_preference_changed', 'associate', null,
    format('%s notifications turned %s.', initcap(p_category), case when p_enabled then 'on' else 'off' end));
end;
$$;

revoke all on function public.set_notification_preference from public, anon;
grant execute on function public.set_notification_preference to authenticated;

-- ---------------------------------------------------------------------------
-- Admin warnings (brief section 15) -- real storage + a real notification,
-- where before this was mock-only (setAssociateStatus('warned', ...) in
-- src/services/mockApi.ts, never reaching a real backend).
-- ---------------------------------------------------------------------------

create function public.create_associate_warning(
  p_associate_id uuid,
  p_title        text,
  p_message      text,
  p_priority     notification_priority default 'urgent'
)
returns associate_warnings
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_warning associate_warnings;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can issue a warning';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: not an active member of this organization';
  end if;
  if p_title is null or length(trim(p_title)) = 0 then
    raise exception 'INVALID_WARNING: title is required';
  end if;
  if p_message is null or length(trim(p_message)) = 0 then
    raise exception 'INVALID_WARNING: message is required';
  end if;

  insert into associate_warnings (organization_id, associate_id, title, message, priority, created_by)
  values (v_org, p_associate_id, p_title, p_message, p_priority, v_actor)
  returning * into v_warning;

  perform app.create_notification(
    v_org, p_associate_id, 'ADMIN_WARNING', p_title, p_message,
    'associate_warning', v_warning.id, p_priority, '/profile'
  );

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, v_actor, 'ASSOCIATE_WARNING_ISSUED', 'associate_warnings', v_warning.id,
    jsonb_build_object('associate_id', p_associate_id, 'title', p_title));

  return v_warning;
end;
$$;

revoke all on function public.create_associate_warning from public, anon;
grant execute on function public.create_associate_warning to authenticated;

create function public.list_associate_warnings(p_associate_id uuid default null)
returns setof associate_warnings
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select * from associate_warnings
  where associate_id = coalesce(p_associate_id, app.current_user_id())
  order by created_at desc;
$$;

revoke all on function public.list_associate_warnings from public, anon;
grant execute on function public.list_associate_warnings to authenticated;

comment on function public.list_associate_warnings is
  'SECURITY INVOKER: relies on associate_warnings_select RLS -- an associate '
  'passing someone else''s id gets nothing back (RLS), an admin gets the '
  'organization.';

-- ---------------------------------------------------------------------------
-- Message templates (brief section 16)
-- ---------------------------------------------------------------------------

create function public.list_message_templates()
returns setof message_templates
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select * from message_templates where organization_id = app.current_organization_id() order by name;
$$;

revoke all on function public.list_message_templates from public, anon;
grant execute on function public.list_message_templates to authenticated;

create function public.upsert_message_template(
  p_key       text,
  p_name      text,
  p_channel   notification_channel,
  p_body      text,
  p_variables text[] default '{}'
)
returns message_templates
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
  v_template message_templates;
begin
  if not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can manage message templates';
  end if;
  if p_key is null or length(trim(p_key)) = 0 then
    raise exception 'INVALID_TEMPLATE: key is required';
  end if;
  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'INVALID_TEMPLATE: body is required';
  end if;

  insert into message_templates (organization_id, key, name, channel, body, variables, created_by)
  values (v_org, upper(trim(p_key)), p_name, p_channel, p_body, p_variables, v_actor)
  on conflict (organization_id, key) do update set
    name = excluded.name, channel = excluded.channel, body = excluded.body,
    variables = excluded.variables, updated_at = now()
  returning * into v_template;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, v_actor, 'MESSAGE_TEMPLATE_SAVED', 'message_templates', v_template.id, jsonb_build_object('key', v_template.key));

  return v_template;
end;
$$;

revoke all on function public.upsert_message_template from public, anon;
grant execute on function public.upsert_message_template to authenticated;

-- ---------------------------------------------------------------------------
-- Push subscriptions (brief section 20) -- storage + management only; no
-- send path exists yet (no VAPID keys configured -- see docs).
-- ---------------------------------------------------------------------------

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
begin
  if v_actor is null or v_org is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  insert into push_subscriptions (organization_id, user_id, endpoint, p256dh, auth, user_agent)
  values (v_org, v_actor, p_endpoint, p_p256dh, p_auth, p_user_agent)
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, last_seen_at = now();

  insert into audit_logs (organization_id, actor_id, action, table_name, new_values)
  values (v_org, v_actor, 'PUSH_SUBSCRIPTION_SAVED', 'push_subscriptions', jsonb_build_object('endpoint', p_endpoint));
end;
$$;

revoke all on function public.save_push_subscription from public, anon;
grant execute on function public.save_push_subscription to authenticated;

create function public.remove_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_org uuid := app.current_organization_id();
begin
  delete from push_subscriptions where endpoint = p_endpoint and user_id = v_actor;

  insert into audit_logs (organization_id, actor_id, action, table_name, new_values)
  values (v_org, v_actor, 'PUSH_SUBSCRIPTION_REMOVED', 'push_subscriptions', jsonb_build_object('endpoint', p_endpoint));
end;
$$;

revoke all on function public.remove_push_subscription from public, anon;
grant execute on function public.remove_push_subscription to authenticated;
