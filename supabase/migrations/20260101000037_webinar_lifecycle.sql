-- ---------------------------------------------------------------------------
-- Webinar status state machine -- same pattern as lead_status_transitions
-- (migration 0028): the graph is data, not a hardcoded CASE tree.
-- ---------------------------------------------------------------------------

create table webinar_status_transitions (
  from_status webinar_status not null,
  to_status   webinar_status not null,
  primary key (from_status, to_status)
);

insert into webinar_status_transitions (from_status, to_status) values
  ('draft', 'published'), ('draft', 'cancelled'),
  ('published', 'live'), ('published', 'cancelled'),
  ('live', 'completed'),
  ('completed', 'archived'),
  ('cancelled', 'archived'),
  -- Defensive only: nothing writes 'upcoming' after this phase (see 0036),
  -- but a pre-existing row in that state should still be transitionable.
  ('upcoming', 'published'), ('upcoming', 'cancelled');

alter table webinar_status_transitions enable row level security;
create policy webinar_status_transitions_select on webinar_status_transitions for select using (true);

create function app.guard_webinar_status_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not exists (
    select 1 from webinar_status_transitions where from_status = old.status and to_status = new.status
  ) then
    raise exception 'INVALID_STATUS_TRANSITION: % -> % is not a permitted webinar status transition', old.status, new.status;
  end if;
  return new;
end;
$$;

create trigger webinars_guard_status_transition
  before update of status on webinars
  for each row execute function app.guard_webinar_status_transition();

-- ---------------------------------------------------------------------------
-- Admin-only webinar CRUD + lifecycle RPCs. Every one checks
-- app.is_admin_or_above() explicitly -- RLS (migration 0042) also restricts
-- writes to admin+, so this is defense in depth, not the only gate.
-- ---------------------------------------------------------------------------

create function public.create_webinar(
  p_title           text,
  p_description     text default null,
  p_topic           text default null,
  p_cover_image_url text default null,
  p_scheduled_date  date default null,
  p_start_time      time default null,
  p_end_time        time default null,
  p_timezone        text default 'Asia/Kolkata',
  p_mode            webinar_mode default 'online',
  p_platform        text default null,
  p_meeting_url     text default null,
  p_batch           text default null,
  p_capacity        integer default null
)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_webinar webinars;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.is_admin_or_above() then
    raise exception 'WEBINAR_ACCESS_DENIED: only admins can create webinars';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_title is null or length(trim(p_title)) = 0 then
    raise exception 'INVALID_WEBINAR: title is required';
  end if;
  if p_scheduled_date is null then
    raise exception 'INVALID_WEBINAR: scheduled date is required';
  end if;
  if p_start_time is null then
    raise exception 'INVALID_WEBINAR: start time is required';
  end if;
  if p_end_time is not null and p_end_time <= p_start_time then
    raise exception 'INVALID_WEBINAR: end time must be after start time';
  end if;
  if p_capacity is not null and p_capacity <= 0 then
    raise exception 'INVALID_WEBINAR: capacity must be a positive number';
  end if;
  if p_meeting_url is not null and length(trim(p_meeting_url)) > 0 and p_meeting_url !~* '^https?://' then
    raise exception 'INVALID_WEBINAR: meeting URL must start with http:// or https://';
  end if;

  insert into webinars (
    organization_id, title, description, topic, cover_image_url, status, mode,
    scheduled_date, scheduled_time, end_time, timezone, platform, live_link, batch, capacity, created_by
  ) values (
    v_org_id, trim(p_title), p_description, p_topic, p_cover_image_url, 'draft', p_mode,
    p_scheduled_date, p_start_time, p_end_time, coalesce(p_timezone, 'Asia/Kolkata'), p_platform, p_meeting_url, p_batch, p_capacity, auth.uid()
  )
  returning * into v_webinar;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, auth.uid(), 'WEBINAR_CREATED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' created as a draft.');

  return v_webinar;
end;
$$;

grant execute on function public.create_webinar to authenticated;

create function public.update_webinar(
  p_webinar_id      uuid,
  p_title           text default null,
  p_description     text default null,
  p_topic           text default null,
  p_cover_image_url text default null,
  p_scheduled_date  date default null,
  p_start_time      time default null,
  p_end_time        time default null,
  p_timezone        text default null,
  p_mode            webinar_mode default null,
  p_platform        text default null,
  p_meeting_url     text default null,
  p_batch           text default null,
  p_capacity        integer default null
)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not app.is_admin_or_above() then
    raise exception 'WEBINAR_ACCESS_DENIED: only admins can edit webinars';
  end if;

  select * into v_webinar from webinars
  where id = p_webinar_id and organization_id = app.current_organization_id()
  for update;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;
  if v_webinar.status in ('cancelled', 'archived') then
    raise exception 'WEBINAR_CLOSED: a % webinar cannot be edited', v_webinar.status;
  end if;
  if p_end_time is not null and p_end_time <= coalesce(p_start_time, v_webinar.scheduled_time) then
    raise exception 'INVALID_WEBINAR: end time must be after start time';
  end if;
  if p_capacity is not null and p_capacity <= 0 then
    raise exception 'INVALID_WEBINAR: capacity must be a positive number';
  end if;
  if p_meeting_url is not null and length(trim(p_meeting_url)) > 0 and p_meeting_url !~* '^https?://' then
    raise exception 'INVALID_WEBINAR: meeting URL must start with http:// or https://';
  end if;

  update webinars set
    title = coalesce(p_title, title),
    description = coalesce(p_description, description),
    topic = coalesce(p_topic, topic),
    cover_image_url = coalesce(p_cover_image_url, cover_image_url),
    scheduled_date = coalesce(p_scheduled_date, scheduled_date),
    scheduled_time = coalesce(p_start_time, scheduled_time),
    end_time = coalesce(p_end_time, end_time),
    timezone = coalesce(p_timezone, timezone),
    mode = coalesce(p_mode, mode),
    platform = coalesce(p_platform, platform),
    live_link = coalesce(p_meeting_url, live_link),
    batch = coalesce(p_batch, batch),
    capacity = coalesce(p_capacity, capacity),
    updated_at = now()
  where id = p_webinar_id
  returning * into v_webinar;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_UPDATED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' was updated.');

  return v_webinar;
end;
$$;

grant execute on function public.update_webinar to authenticated;

-- ---------------------------------------------------------------------------
-- Lifecycle transitions -- each is a thin, permission-checked wrapper around
-- a status UPDATE; app.guard_webinar_status_transition() (above) is what
-- actually enforces the graph, so these can't be used to skip a state.
-- ---------------------------------------------------------------------------

create function public.publish_webinar(p_webinar_id uuid)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not (app.is_admin_or_above() and app.has_permission('webinars.publish')) then
    raise exception 'WEBINAR_ACCESS_DENIED: not authorized to publish webinars';
  end if;
  update webinars set status = 'published', published_at = now(), updated_at = now()
  where id = p_webinar_id and organization_id = app.current_organization_id()
  returning * into v_webinar;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  -- Realtime + event-log emission for 'webinar.published' is handled
  -- uniformly by app.on_webinar_change() (migration 0040) reacting to the
  -- status change above, not duplicated here.
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_PUBLISHED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' was published.');

  return v_webinar;
end;
$$;

grant execute on function public.publish_webinar to authenticated;

create function public.start_webinar(p_webinar_id uuid)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not app.is_admin_or_above() then
    raise exception 'WEBINAR_ACCESS_DENIED: not authorized to start webinars';
  end if;
  update webinars set status = 'live', updated_at = now()
  where id = p_webinar_id and organization_id = app.current_organization_id()
  returning * into v_webinar;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_STARTED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' went live.');

  return v_webinar;
end;
$$;

grant execute on function public.start_webinar to authenticated;

create function public.complete_webinar(p_webinar_id uuid)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not app.is_admin_or_above() then
    raise exception 'WEBINAR_ACCESS_DENIED: not authorized to complete webinars';
  end if;
  update webinars set status = 'completed', updated_at = now()
  where id = p_webinar_id and organization_id = app.current_organization_id()
  returning * into v_webinar;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_COMPLETED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' was marked completed.');

  return v_webinar;
end;
$$;

grant execute on function public.complete_webinar to authenticated;

create function public.cancel_webinar(p_webinar_id uuid, p_reason text default null)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not (app.is_admin_or_above() and app.has_permission('webinars.cancel')) then
    raise exception 'WEBINAR_ACCESS_DENIED: not authorized to cancel webinars';
  end if;
  update webinars set status = 'cancelled', updated_at = now()
  where id = p_webinar_id and organization_id = app.current_organization_id()
  returning * into v_webinar;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_CANCELLED', 'webinar', v_webinar.id, v_webinar.title,
    coalesce(p_reason, v_webinar.title || ' was cancelled.'));

  return v_webinar;
end;
$$;

grant execute on function public.cancel_webinar to authenticated;

create function public.archive_webinar(p_webinar_id uuid)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_webinar webinars;
begin
  if not (app.is_admin_or_above() and app.has_permission('webinars.archive')) then
    raise exception 'WEBINAR_ACCESS_DENIED: not authorized to archive webinars';
  end if;
  update webinars set status = 'archived', updated_at = now()
  where id = p_webinar_id and organization_id = app.current_organization_id()
  returning * into v_webinar;
  if v_webinar.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_webinar.organization_id, auth.uid(), 'WEBINAR_ARCHIVED', 'webinar', v_webinar.id, v_webinar.title, v_webinar.title || ' was archived.');

  return v_webinar;
end;
$$;

grant execute on function public.archive_webinar to authenticated;

-- Section 6: "Duplicate" -- copies the reusable configuration (title gets a
-- "(Copy)" suffix, description/platform/mode/batch/capacity/timezone) into
-- a fresh draft; date/time are intentionally left for the admin to re-pick.
create function public.duplicate_webinar(p_webinar_id uuid)
returns webinars
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_source webinars;
  v_copy webinars;
begin
  if not app.is_admin_or_above() then
    raise exception 'WEBINAR_ACCESS_DENIED: only admins can duplicate webinars';
  end if;
  select * into v_source from webinars where id = p_webinar_id and organization_id = app.current_organization_id();
  if v_source.id is null then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  insert into webinars (
    organization_id, title, description, topic, cover_image_url, status, mode,
    scheduled_date, scheduled_time, timezone, platform, batch, capacity, created_by
  ) values (
    v_source.organization_id, v_source.title || ' (Copy)', v_source.description, v_source.topic, v_source.cover_image_url,
    'draft', v_source.mode, v_source.scheduled_date, v_source.scheduled_time, v_source.timezone,
    v_source.platform, v_source.batch, v_source.capacity, auth.uid()
  )
  returning * into v_copy;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_copy.organization_id, auth.uid(), 'WEBINAR_CREATED', 'webinar', v_copy.id, v_copy.title, 'Duplicated from ' || v_source.title || '.');

  return v_copy;
end;
$$;

grant execute on function public.duplicate_webinar to authenticated;
