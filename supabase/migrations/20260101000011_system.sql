-- ---------------------------------------------------------------------------
-- Activity (business-facing feed, e.g. "Rahul Sharma recorded a ₹6,000
-- payment from Priya Verma") vs. Audit (security/compliance record with
-- before/after values). Kept as two tables per the architecture brief --
-- they serve different readers and different retention rules.
-- lead_activities from the brief is folded into activity_logs
-- (entity_type = 'lead') rather than duplicated as its own table.
-- ---------------------------------------------------------------------------

create table activity_logs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  actor_id        uuid references profiles(id) on delete set null,
  action          text not null, -- e.g. 'lead_created', 'payment_recorded' -- see docs/events-and-automations.md
  entity_type     text not null, -- 'lead' | 'student' | 'payment' | 'webinar' | 'associate' | 'follow_up'
  entity_id       uuid,
  entity_name     text,
  detail          text,
  created_at      timestamptz not null default now()
);

create index activity_logs_organization_id_idx on activity_logs(organization_id, created_at desc);
create index activity_logs_entity_idx on activity_logs(entity_type, entity_id);

create table audit_logs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid references organizations(id) on delete cascade,
  actor_id        uuid references profiles(id) on delete set null,
  action          text not null, -- 'insert' | 'update' | 'delete' | domain-specific e.g. 'role_changed'
  table_name      text not null,
  record_id       uuid,
  old_values      jsonb,
  new_values      jsonb,
  created_at      timestamptz not null default now()
);

create index audit_logs_table_record_idx on audit_logs(table_name, record_id);
create index audit_logs_created_at_idx on audit_logs(created_at desc);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

create table notifications (
  id          uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id     uuid not null references profiles(id) on delete cascade,
  channel     notification_channel not null default 'in_app',
  status      notification_status not null default 'queued',
  type        text not null, -- matches an events.event_type, e.g. 'followup.due'
  title       text not null,
  body        text,
  entity_type text,
  entity_id   uuid,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index notifications_user_id_idx on notifications(user_id, created_at desc);
create index notifications_status_idx on notifications(status);

create table notification_preferences (
  user_id    uuid not null references profiles(id) on delete cascade,
  event_type text not null,
  channel    notification_channel not null,
  enabled    boolean not null default true,
  primary key (user_id, event_type, channel)
);

-- ---------------------------------------------------------------------------
-- Attachments (polymorphic pointer into Supabase Storage -- see 0015 for
-- bucket + storage policy definitions)
-- ---------------------------------------------------------------------------

create table attachments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entity_type     text not null, -- 'lead' | 'student' | 'webinar' | 'bill' | 'profile'
  entity_id       uuid not null,
  bucket_id       text not null,
  storage_path    text not null,
  file_name       text not null,
  file_size_bytes bigint,
  mime_type       text,
  uploaded_by     uuid references profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);

create index attachments_entity_idx on attachments(entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- System settings (key/value; organization_id null = platform-wide default)
-- ---------------------------------------------------------------------------

create table system_settings (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid references organizations(id) on delete cascade, -- null = platform-wide default
  key             text not null,
  value           jsonb not null,
  updated_by      uuid references profiles(id),
  updated_at      timestamptz not null default now()
);

create unique index system_settings_global_key_idx on system_settings(key) where organization_id is null;
create unique index system_settings_org_key_idx on system_settings(organization_id, key) where organization_id is not null;

comment on table system_settings is 'organization_id NULL rows are platform-wide defaults; a per-org row (same key) overrides the default for that org.';
