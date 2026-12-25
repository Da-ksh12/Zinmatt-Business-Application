create table webinars (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  title           text not null,
  topic           text,
  description     text,
  status          webinar_status not null default 'upcoming',
  mode            webinar_mode not null default 'online',
  platform        text, -- Zoom / Google Meet / YouTube Live / offline venue name
  batch           text,
  scheduled_date  date not null,
  scheduled_time  time not null,
  capacity        integer,
  cover_image_url text,
  live_link       text,
  recording_url   text,
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index webinars_organization_id_idx on webinars(organization_id);
create index webinars_status_idx on webinars(status);
create index webinars_scheduled_date_idx on webinars(scheduled_date);

alter table leads
  add constraint leads_webinar_id_fkey foreign key (webinar_id) references webinars(id) on delete set null;

create index leads_webinar_id_idx on leads(webinar_id);

create table webinar_registrations (
  id           uuid primary key default gen_random_uuid(),
  webinar_id   uuid not null references webinars(id) on delete cascade,
  lead_id      uuid references leads(id) on delete cascade,
  status       registration_status not null default 'registered',
  registered_at timestamptz not null default now(),
  unique (webinar_id, lead_id)
);

create index webinar_registrations_webinar_id_idx on webinar_registrations(webinar_id);
create index webinar_registrations_lead_id_idx on webinar_registrations(lead_id);

create table webinar_attendance (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references webinar_registrations(id) on delete cascade,
  joined_at       timestamptz,
  left_at         timestamptz,
  duration_minutes integer,
  interest_marked boolean not null default false,
  created_at      timestamptz not null default now()
);

create index webinar_attendance_registration_id_idx on webinar_attendance(registration_id);
