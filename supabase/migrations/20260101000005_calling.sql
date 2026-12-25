-- call_outcomes is intentionally an enum (call_outcome, see 0001) rather than
-- a reference table: the outcome set is fixed by product behaviour, not
-- something admins configure per organization.

create table call_lists (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name            text not null, -- e.g. "Hot", "Webinar Attended"
  filter          jsonb not null default '{}'::jsonb, -- serialized lead filter that builds this segment
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now()
);

-- One dialer session for one associate. call_queue rows are the ordered
-- leads that session will work through.
create table call_queue (
  id           uuid primary key default gen_random_uuid(),
  call_list_id uuid references call_lists(id) on delete set null,
  associate_id uuid not null references profiles(id) on delete cascade,
  lead_id      uuid not null references leads(id) on delete cascade,
  position     integer not null,
  status       call_queue_status not null default 'pending',
  started_at   timestamptz,
  completed_at timestamptz,
  created_at   timestamptz not null default now()
);

create index call_queue_associate_id_idx on call_queue(associate_id);
create index call_queue_lead_id_idx on call_queue(lead_id);
create unique index call_queue_associate_lead_open_idx
  on call_queue(associate_id, lead_id) where (status in ('pending', 'in_progress'));

-- Real telephony call detail records. Populated only once a telephony
-- provider is wired up (see docs/events-and-automations.md); left empty by
-- app-only logged attempts.
create table calls (
  id               uuid primary key default gen_random_uuid(),
  provider         text, -- e.g. 'exotel', 'twilio' -- null until telephony ships
  provider_call_id text,
  direction        call_direction not null default 'outbound',
  from_number      text,
  to_number        text,
  started_at       timestamptz,
  ended_at         timestamptz,
  duration_seconds integer,
  recording_url    text,
  created_at       timestamptz not null default now()
);

-- The business-level record of "an associate tried to reach this lead" --
-- created every time an outcome is logged in the UI, whether or not a real
-- telephony call backs it.
create table call_attempts (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references leads(id) on delete cascade,
  associate_id uuid not null references profiles(id) on delete cascade,
  call_id      uuid references calls(id) on delete set null,
  queue_id     uuid references call_queue(id) on delete set null,
  outcome      call_outcome not null,
  notes        text,
  attempted_at timestamptz not null default now()
);

create index call_attempts_lead_id_idx on call_attempts(lead_id);
create index call_attempts_associate_id_idx on call_attempts(associate_id);
