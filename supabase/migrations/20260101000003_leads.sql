-- ---------------------------------------------------------------------------
-- Lead sources (reference table -- lets admins add new sources without a
-- migration, while still keeping referential integrity on leads.source_id)
-- ---------------------------------------------------------------------------

create table lead_sources (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

insert into lead_sources (name) values
  ('Facebook Ad'), ('Google Ad'), ('Instagram'), ('YouTube'),
  ('WhatsApp'), ('Referral'), ('Organic'), ('Webinar');

-- ---------------------------------------------------------------------------
-- Tags (many-to-many via lead_tags)
-- ---------------------------------------------------------------------------

create table tags (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name            text not null,
  color           text,
  created_at      timestamptz not null default now(),
  unique (organization_id, name)
);

-- ---------------------------------------------------------------------------
-- Leads
-- ---------------------------------------------------------------------------

create table leads (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  org_unit_id     uuid references org_units(id) on delete set null,
  assigned_to     uuid references profiles(id) on delete set null, -- current owner, denormalized for fast RLS/list queries
  name            text not null,
  phone           text not null,
  email           text,
  source_id       uuid references lead_sources(id),
  campaign        text,
  status          lead_status not null default 'new',
  temperature     lead_temperature not null default 'cold',
  webinar_id      uuid, -- FK added in 0004 after webinars exists
  batch           text,
  call_attempts   integer not null default 0,
  last_contact_at timestamptz,
  next_follow_up_at timestamptz,
  converted_student_id uuid, -- FK added in 0006 after students exists
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index leads_organization_id_idx on leads(organization_id);
create index leads_org_unit_id_idx on leads(org_unit_id);
create index leads_assigned_to_idx on leads(assigned_to);
create index leads_status_idx on leads(status);
create index leads_phone_idx on leads(phone);
create index leads_name_trgm_idx on leads using gin (name extensions.gin_trgm_ops);

create table lead_tags (
  lead_id uuid not null references leads(id) on delete cascade,
  tag_id  uuid not null references tags(id) on delete cascade,
  primary key (lead_id, tag_id)
);

create table lead_notes (
  id         uuid primary key default gen_random_uuid(),
  lead_id    uuid not null references leads(id) on delete cascade,
  author_id  uuid references profiles(id) on delete set null,
  body       text not null,
  created_at timestamptz not null default now()
);

create index lead_notes_lead_id_idx on lead_notes(lead_id);

-- Full reassignment history. leads.assigned_to always reflects the latest
-- (unassigned_at is null) row here -- kept in sync by app.reassign_lead().
create table lead_assignments (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null references leads(id) on delete cascade,
  assigned_to   uuid not null references profiles(id) on delete cascade,
  assigned_by   uuid references profiles(id) on delete set null,
  assigned_at   timestamptz not null default now(),
  unassigned_at timestamptz
);

create index lead_assignments_lead_id_idx on lead_assignments(lead_id);
create unique index lead_assignments_one_active_per_lead
  on lead_assignments(lead_id) where (unassigned_at is null);

create function app.reassign_lead(p_lead_id uuid, p_new_owner uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update lead_assignments
    set unassigned_at = now()
    where lead_id = p_lead_id and unassigned_at is null;

  insert into lead_assignments (lead_id, assigned_to, assigned_by)
  values (p_lead_id, p_new_owner, p_actor);

  update leads set assigned_to = p_new_owner, updated_at = now() where id = p_lead_id;
end;
$$;

comment on table leads is 'assigned_to is the fast-path current owner; lead_assignments is the append-only history used for commission attribution audits.';
comment on function app.reassign_lead is 'Single entry point for changing lead ownership -- keeps leads.assigned_to and lead_assignments in sync.';
