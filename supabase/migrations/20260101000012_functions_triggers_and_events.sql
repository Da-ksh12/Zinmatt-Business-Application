-- ---------------------------------------------------------------------------
-- updated_at: one trigger function, applied to every table with that column
-- ---------------------------------------------------------------------------

create function app.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  for t in
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'updated_at'
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function app.set_updated_at()',
      t
    );
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS helper functions -- kept SECURITY DEFINER + STABLE so they can be used
-- freely inside policies without recursively re-checking RLS on the tables
-- they read (organization_members, roles, org_units).
-- ---------------------------------------------------------------------------

create function app.current_membership()
returns organization_members
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select * from organization_members
  where user_id = auth.uid() and is_active
  order by created_at asc
  limit 1;
$$;

create function app.current_organization_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select organization_id from app.current_membership();
$$;

create function app.current_role()
returns app_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select role from app.current_membership();
$$;

create function app.current_org_unit_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select org_unit_id from app.current_membership();
$$;

-- Lower role level = more authority (see roles.level). "at least as senior as"
create function app.has_min_role(p_role app_role)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select r1.level <= r2.level
       from roles r1, roles r2
       where r1.name = app.current_role() and r2.name = p_role),
    false
  );
$$;

create function app.is_super_admin() returns boolean language sql stable as $$ select app.current_role() = 'super_admin'; $$;
create function app.is_admin_or_above() returns boolean language sql stable as $$ select app.has_min_role('admin'); $$;

-- True when p_node is p_ancestor itself, or sits anywhere beneath it in the
-- org_units tree. Used to let a franchise see its sub-franchises/associates.
create function app.org_unit_is_within(p_ancestor uuid, p_node uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with recursive chain as (
    select id, parent_id from org_units where id = p_node
    union all
    select o.id, o.parent_id from org_units o join chain c on o.id = c.parent_id
  )
  select p_ancestor in (select id from chain);
$$;

-- The main "can this caller see/manage rows scoped to this org_unit" check.
-- super_admin/admin: anything in their organization.
-- franchise/sub_franchise: their own node or anything beneath it.
-- associate: false here -- associates are scoped by direct ownership
-- (assigned_to / associate_id), checked separately in each table's policy.
create function app.can_access_org_unit(p_org_unit_id uuid, p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when app.is_super_admin() then true
    when app.current_organization_id() is distinct from p_organization_id then false
    when app.is_admin_or_above() then true
    when app.current_role() in ('franchise', 'sub_franchise') then
      p_org_unit_id is not null and app.org_unit_is_within(app.current_org_unit_id(), p_org_unit_id)
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- Generic audit trigger -- attached selectively (see migration 0014) to
-- tables where before/after values matter for compliance (role/ownership
-- changes, payments, refunds), not to every table in the schema.
-- ---------------------------------------------------------------------------

create function app.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (
    app.current_organization_id(),
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(new.id, old.id),
    case when tg_op in ('update', 'delete') then to_jsonb(old) else null end,
    case when tg_op in ('update', 'insert') then to_jsonb(new) else null end
  );
  return coalesce(new, old);
end;
$$;

-- ---------------------------------------------------------------------------
-- Event log -- the seam our own TypeScript automation (Edge Functions) hangs
-- off, instead of Make/Zapier/n8n. events.emit() both persists the event
-- (so a worker can catch up after downtime) and pg_notify()s it for anything
-- listening in real time.
-- ---------------------------------------------------------------------------

create table events.event_log (
  id           uuid primary key default gen_random_uuid(),
  event_type   text not null, -- e.g. 'payment.received', see docs/events-and-automations.md
  organization_id uuid references organizations(id) on delete cascade,
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);

create index event_log_type_idx on events.event_log(event_type, created_at desc);
create index event_log_unprocessed_idx on events.event_log(created_at) where processed_at is null;

create function events.emit(p_event_type text, p_payload jsonb default '{}'::jsonb, p_organization_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into events.event_log (event_type, organization_id, payload)
  values (p_event_type, coalesce(p_organization_id, app.current_organization_id()), p_payload)
  returning id into v_id;

  perform pg_notify('app_events', jsonb_build_object('id', v_id, 'event_type', p_event_type, 'payload', p_payload)::text);

  return v_id;
end;
$$;

comment on function events.emit is 'Single entry point for domain events. Edge Functions subscribe via Realtime on events.event_log (broadcast) or poll processed_at is null; see docs/events-and-automations.md.';
