-- ---------------------------------------------------------------------------
-- Registration status state machine -- same data-driven pattern again.
-- ---------------------------------------------------------------------------

create table registration_status_transitions (
  from_status registration_status not null,
  to_status   registration_status not null,
  primary key (from_status, to_status)
);

insert into registration_status_transitions (from_status, to_status) values
  ('invited', 'registered'), ('invited', 'cancelled'),
  ('registered', 'confirmed'), ('registered', 'attended'), ('registered', 'no_show'), ('registered', 'cancelled'),
  ('confirmed', 'attended'), ('confirmed', 'no_show'), ('confirmed', 'cancelled'),
  ('no_show', 'registered'), ('no_show', 'cancelled'),
  ('cancelled', 'registered');

alter table registration_status_transitions enable row level security;
create policy registration_status_transitions_select on registration_status_transitions for select using (true);

create function app.guard_registration_status_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not exists (
    select 1 from registration_status_transitions where from_status = old.status and to_status = new.status
  ) then
    raise exception 'INVALID_STATUS_TRANSITION: % -> % is not a permitted registration status transition', old.status, new.status;
  end if;
  if new.status = 'attended' and new.attended_at is null then
    new.attended_at := now();
  end if;
  return new;
end;
$$;

create trigger webinar_registrations_guard_status_transition
  before update of status on webinar_registrations
  for each row execute function app.guard_registration_status_transition();

-- ---------------------------------------------------------------------------
-- app.can_access_webinar / app.webinar_registration_count -- small shared
-- helpers the RPCs below all need.
-- ---------------------------------------------------------------------------

create function app.can_access_webinar(p_webinar_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from webinars where id = p_webinar_id and organization_id = app.current_organization_id());
$$;

create function app.webinar_registration_count(p_webinar_id uuid)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::integer from webinar_registrations where webinar_id = p_webinar_id and status <> 'cancelled';
$$;

-- ---------------------------------------------------------------------------
-- Add an existing lead to a webinar. Re-activates a previously cancelled
-- registration instead of blocking on the (webinar_id, lead_id) unique
-- index; a genuinely still-active registration is reported back as a
-- duplicate, not silently no-op'd or duplicated.
-- ---------------------------------------------------------------------------

create function public.add_lead_to_webinar(p_webinar_id uuid, p_lead_id uuid, p_status registration_status default 'registered')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_existing webinar_registrations;
  v_registration webinar_registrations;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.can_access_webinar(p_webinar_id) then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;
  if not (app.owns_lead(p_lead_id) or app.is_admin_or_above() or exists (
    select 1 from leads l where l.id = p_lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)
  )) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to add this lead';
  end if;

  select * into v_existing from webinar_registrations where webinar_id = p_webinar_id and lead_id = p_lead_id;

  if v_existing.id is not null and v_existing.status <> 'cancelled' then
    return jsonb_build_object('duplicate', true, 'registration_id', v_existing.id, 'status', v_existing.status);
  end if;

  if (select capacity from webinars where id = p_webinar_id) is not null
     and app.webinar_registration_count(p_webinar_id) >= (select capacity from webinars where id = p_webinar_id)
  then
    raise exception 'WEBINAR_FULL: this webinar has reached its capacity';
  end if;

  if v_existing.id is not null then
    update webinar_registrations set status = p_status, assigned_by = v_actor, assigned_at = now(), updated_at = now()
    where id = v_existing.id
    returning * into v_registration;
  else
    insert into webinar_registrations (webinar_id, lead_id, status, assigned_by, assigned_at)
    values (p_webinar_id, p_lead_id, p_status, v_actor, now())
    returning * into v_registration;
  end if;

  -- leads.webinar_id stays the fast-path "current/most recent webinar" --
  -- exactly the same denormalized-pointer + full-history pattern as
  -- leads.assigned_to / lead_assignments (migration 0003). The real,
  -- multi-webinar-safe history is webinar_registrations above; this is
  -- only kept in sync so the existing lead filter-by-webinar (Phase 3,
  -- search_leads p_webinar_id) keeps working without every caller needing
  -- to know about the join table.
  update leads set
    webinar_id = p_webinar_id,
    status = case when status = 'new' then 'webinar_assigned'::lead_status else status end,
    updated_at = now()
  where id = p_lead_id;

  return jsonb_build_object('duplicate', false, 'registration', to_jsonb(v_registration));
end;
$$;

grant execute on function public.add_lead_to_webinar to authenticated;

create function public.bulk_add_leads_to_webinar(p_webinar_id uuid, p_lead_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_result jsonb;
  v_success int := 0;
  v_failure int := 0;
  v_skipped int := 0;
  v_errors jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_lead_ids is null or array_length(p_lead_ids, 1) is null then
    raise exception 'INVALID_LEAD: no leads specified';
  end if;

  foreach v_id in array p_lead_ids loop
    begin
      v_result := public.add_lead_to_webinar(p_webinar_id, v_id);
      if (v_result ->> 'duplicate')::boolean then
        v_skipped := v_skipped + 1;
      else
        v_success := v_success + 1;
      end if;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', sqlerrm);
    end;
  end loop;

  -- Per-lead 'webinar.lead_added' realtime/event emission already happened
  -- inside add_lead_to_webinar's own INSERT, via app.on_registration_change()
  -- (migration 0040) -- this summary row is additional detail, not a
  -- duplicate of that.
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'WEBINAR_LEADS_BULK_ADDED', 'webinar', p_webinar_id, null,
    format('Bulk-added leads: %s succeeded, %s duplicate, %s failed.', v_success, v_skipped, v_failure));

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', v_skipped, 'errors', v_errors);
end;
$$;

grant execute on function public.bulk_add_leads_to_webinar to authenticated;

-- Reuses public.create_lead() itself (Phase 3, migration 0030) -- never a
-- second, less-validated lead-creation path just because it happens inside
-- a webinar workspace.
create function public.create_lead_for_webinar(
  p_webinar_id uuid,
  p_name       text,
  p_phone      text,
  p_email      text default null,
  p_source_id  uuid default null,
  p_campaign   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_result jsonb;
  v_lead_id uuid;
  v_reg jsonb;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not app.can_access_webinar(p_webinar_id) then
    raise exception 'WEBINAR_NOT_FOUND: webinar not found';
  end if;

  v_result := public.create_lead(
    p_name => p_name, p_phone => p_phone, p_email => p_email,
    p_source_id => p_source_id, p_campaign => p_campaign, p_webinar_id => p_webinar_id
  );

  v_lead_id := case when (v_result ->> 'duplicate')::boolean
    then (v_result ->> 'existing_lead_id')::uuid
    else ((v_result -> 'lead') ->> 'id')::uuid
  end;

  v_reg := public.add_lead_to_webinar(p_webinar_id, v_lead_id);

  return v_result || jsonb_build_object('registration', v_reg);
end;
$$;

grant execute on function public.create_lead_for_webinar to authenticated;

-- Preserves history -- only ever cancels the registration, never deletes the
-- lead or the registration row itself.
create function public.remove_lead_from_webinar(p_webinar_id uuid, p_lead_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_registration webinar_registrations;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;

  select * into v_registration from webinar_registrations where webinar_id = p_webinar_id and lead_id = p_lead_id;
  if v_registration.id is null then
    raise exception 'WEBINAR_NOT_FOUND: this lead is not registered for this webinar';
  end if;
  if not (app.owns_lead(p_lead_id) or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to remove this lead from the webinar';
  end if;

  update webinar_registrations set status = 'cancelled', updated_at = now() where id = v_registration.id;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (app.current_organization_id(), auth.uid(), 'WEBINAR_LEAD_REMOVED', 'webinar', p_webinar_id, null, 'A lead''s registration was cancelled.');
  perform events.emit('webinar.lead_removed', jsonb_build_object('webinar_id', p_webinar_id, 'lead_id', p_lead_id), app.current_organization_id());
end;
$$;

grant execute on function public.remove_lead_from_webinar to authenticated;

create function public.update_registration_status(p_webinar_id uuid, p_lead_id uuid, p_status registration_status)
returns webinar_registrations
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_registration webinar_registrations;
begin
  select * into v_registration from webinar_registrations where webinar_id = p_webinar_id and lead_id = p_lead_id;
  if v_registration.id is null then
    raise exception 'WEBINAR_NOT_FOUND: this lead is not registered for this webinar';
  end if;
  if not (app.owns_lead(p_lead_id) or app.is_admin_or_above()) then
    raise exception 'LEAD_ACCESS_DENIED: not authorized to update this registration';
  end if;

  -- app.on_registration_change() (migration 0040) emits
  -- 'webinar.registration_updated' (always) and 'webinar.attendance_updated'
  -- (when the new status is attended/no_show) uniformly from the status
  -- change below -- not duplicated here.
  update webinar_registrations set status = p_status, updated_at = now()
  where id = v_registration.id
  returning * into v_registration;

  return v_registration;
end;
$$;

grant execute on function public.update_registration_status to authenticated;

-- ---------------------------------------------------------------------------
-- Assign webinar leads to an associate -- reassigns the underlying lead's
-- global assigned_to (app.reassign_lead, Phase 1) for whichever of this
-- webinar's registered leads the caller is authorized to reassign, and
-- separately records who made the webinar-level assignment call.
-- ---------------------------------------------------------------------------

create function public.assign_webinar_leads(p_webinar_id uuid, p_lead_ids uuid[], p_assigned_to uuid)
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
  if not app.has_permission('webinars.assign_leads') then
    raise exception 'WEBINAR_ACCESS_DENIED: missing webinars.assign_leads permission';
  end if;
  if not exists (
    select 1 from organization_members where user_id = p_assigned_to and organization_id = v_org_id and is_active
  ) then
    raise exception 'UNAUTHORIZED_ASSIGNMENT: target user is not an active member of this organization';
  end if;

  foreach v_id in array p_lead_ids loop
    if not exists (select 1 from webinar_registrations where webinar_id = p_webinar_id and lead_id = v_id) then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', 'LEAD_NOT_FOUND');
      continue;
    end if;
    begin
      perform app.reassign_lead(v_id, p_assigned_to, auth.uid());
      update webinar_registrations set assigned_by = auth.uid(), assigned_at = now(), updated_at = now()
      where webinar_id = p_webinar_id and lead_id = v_id;
      v_success := v_success + 1;
    exception when others then
      v_failure := v_failure + 1;
      v_errors := v_errors || jsonb_build_object('lead_id', v_id, 'error', sqlerrm);
    end;
  end loop;

  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_org_id, auth.uid(), 'WEBINAR_LEADS_ASSIGNED', 'webinar', p_webinar_id, null,
    format('%s leads assigned within this webinar (%s failed).', v_success, v_failure));

  return jsonb_build_object('success_count', v_success, 'failure_count', v_failure, 'skipped_count', 0, 'errors', v_errors);
end;
$$;

grant execute on function public.assign_webinar_leads to authenticated;
