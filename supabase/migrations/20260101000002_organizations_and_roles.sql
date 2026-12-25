-- ---------------------------------------------------------------------------
-- Roles (reference table describing the fixed app_role enum)
-- ---------------------------------------------------------------------------

create table roles (
  name        app_role primary key,
  label       text not null,
  level       smallint not null, -- 0 = highest authority, larger = narrower scope
  description text
);

insert into roles (name, label, level, description) values
  ('super_admin',   'Super Admin',   0, 'Full platform authority across every organization.'),
  ('admin',         'Admin',        10, 'Full authority within one organization.'),
  ('franchise',     'Franchise',    20, 'Owns a franchise and everything under it.'),
  ('sub_franchise', 'Sub-Franchise',30, 'Owns a sub-franchise under a franchise.'),
  ('associate',     'Associate',    40, 'Owns their own lead/student pipeline.');

-- ---------------------------------------------------------------------------
-- Organizations + hierarchy (org_units is a self-referencing tree so the
-- franchise -> sub-franchise chain can grow without new tables/migrations).
-- ---------------------------------------------------------------------------

create table organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       text not null unique,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table org_units (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  parent_id       uuid references org_units(id) on delete restrict,
  node_type       org_node_type not null,
  name            text not null,
  code            text, -- short human code, e.g. "JAIPUR-01"
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint org_units_root_has_no_parent
    check (node_type <> 'organization' or parent_id is null),
  constraint org_units_child_has_parent
    check (node_type = 'organization' or parent_id is not null)
);

create index org_units_organization_id_idx on org_units(organization_id);
create index org_units_parent_id_idx on org_units(parent_id);

-- Enforce franchise nodes parent to an organization root, and sub_franchise
-- nodes parent to a franchise. Validated in a trigger since it needs to read
-- the parent row's node_type.
create function app.check_org_unit_parent_type()
returns trigger
language plpgsql
as $$
declare
  parent_type org_node_type;
begin
  if new.parent_id is null then
    return new;
  end if;

  select node_type into parent_type from org_units where id = new.parent_id;

  if new.node_type = 'franchise' and parent_type is distinct from 'organization' then
    raise exception 'A franchise must be parented to an organization node.';
  end if;

  if new.node_type = 'sub_franchise' and parent_type is distinct from 'franchise' then
    raise exception 'A sub-franchise must be parented to a franchise node.';
  end if;

  return new;
end;
$$;

create trigger org_units_check_parent_type
  before insert or update of parent_id, node_type on org_units
  for each row execute function app.check_org_unit_parent_type();

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users) + membership + role-specific extensions
-- ---------------------------------------------------------------------------

create table profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null,
  phone      text,
  email      text,
  avatar_url text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A user can belong to one organization with one role. (Kept 1:1 rather than
-- many-to-many for now -- flip to a join-friendly model later if a person
-- ever needs two roles at once; nothing downstream assumes uniqueness beyond
-- this table.)
create table organization_members (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references profiles(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  org_unit_id     uuid references org_units(id) on delete set null,
  role            app_role not null references roles(name),
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, organization_id)
);

create index organization_members_org_unit_id_idx on organization_members(org_unit_id);
create index organization_members_role_idx on organization_members(role);

create table franchise_profiles (
  org_unit_id  uuid primary key references org_units(id) on delete cascade,
  owner_user_id uuid references profiles(id) on delete set null,
  contact_phone text,
  contact_email text,
  address      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table sub_franchise_profiles (
  org_unit_id  uuid primary key references org_units(id) on delete cascade,
  owner_user_id uuid references profiles(id) on delete set null,
  contact_phone text,
  contact_email text,
  address      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Check constraints can't subquery, so node_type is enforced with a trigger
-- shared by both extension tables.
create function app.check_org_unit_node_type()
returns trigger
language plpgsql
as $$
declare
  expected org_node_type := case tg_table_name
    when 'franchise_profiles' then 'franchise'::org_node_type
    when 'sub_franchise_profiles' then 'sub_franchise'::org_node_type
  end;
  actual org_node_type;
begin
  select node_type into actual from org_units where id = new.org_unit_id;
  if actual is distinct from expected then
    raise exception '% requires an org_unit of type %, got %', tg_table_name, expected, actual;
  end if;
  return new;
end;
$$;

create trigger franchise_profiles_check_node_type
  before insert or update of org_unit_id on franchise_profiles
  for each row execute function app.check_org_unit_node_type();

create trigger sub_franchise_profiles_check_node_type
  before insert or update of org_unit_id on sub_franchise_profiles
  for each row execute function app.check_org_unit_node_type();

create table associate_profiles (
  user_id          uuid primary key references profiles(id) on delete cascade,
  org_unit_id      uuid references org_units(id) on delete set null,
  employee_code    text unique,
  bio              text,
  date_of_birth    date,
  gender           text,
  location         text,
  work_area        text,
  experience_years numeric(4,1),
  cover_url        text,
  tagline          text,
  socials          jsonb not null default '{}'::jsonb, -- { linkedin, instagram, youtube, website }
  availability     jsonb not null default '{}'::jsonb, -- { working_hours, working_days: [...] }
  joined_date      date not null default current_date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table org_units is 'Self-referencing tree: organization (root) -> franchise -> sub_franchise. Associates hang off whichever node actually owns them via associate_profiles.org_unit_id.';
comment on table organization_members is 'One row per user per organization: the role that user holds and where they sit in the org_units tree.';

-- ---------------------------------------------------------------------------
-- auth.users -> profiles bridge
-- ---------------------------------------------------------------------------

create function app.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, full_name, phone, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    new.raw_user_meta_data ->> 'phone',
    new.email
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_auth_user();
