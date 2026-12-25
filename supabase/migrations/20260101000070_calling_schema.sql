-- ---------------------------------------------------------------------------
-- Phase 8 schema. Extends Phase 1's call_queue/calls/call_attempts (migration
-- 0005) rather than creating parallel tables. All four tables are confirmed
-- empty in production (never wired to a working RPC beyond
-- bulk_add_to_call_queue), so every new column below is added NOT NULL
-- directly with no backfill step needed.
--
-- call_sessions is the one genuinely new table: "one associate's calling
-- run" (brief section 2), grouping an ordered batch of call_queue rows so
-- pause/resume/progress ("7/18 completed") has something to hang off. A
-- lead can be queued (call_queue row, session_id null) before any session
-- exists -- public.start_call_session() (migration 0072) is what attaches
-- currently-queued rows to a freshly started/resumed session.
-- ---------------------------------------------------------------------------

create table call_sessions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  associate_id    uuid not null references profiles(id) on delete cascade,
  status          call_session_status not null default 'active',
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  total_queued    integer not null default 0,
  total_completed integer not null default 0,
  total_skipped   integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index call_sessions_organization_id_idx on call_sessions(organization_id);
-- "does this associate already have an open session to resume" -- the
-- lookup every start_call_session()/get_current_call_session() call does.
create index call_sessions_associate_open_idx on call_sessions(associate_id, status) where status in ('active', 'paused');

-- ---------------------------------------------------------------------------
-- call_queue: organization_id for RLS scoping (brief section 26 -- the
-- existing policy never checked it, fixed in migration 0071); session_id
-- nullable (queued-but-not-yet-attached-to-a-run); skipped_at/removed_at so
-- SKIPPED vs REMOVED (brief section 2/11) are both real, distinct, timestamped
-- terminal states, matching completed_at's existing shape.
-- ---------------------------------------------------------------------------

alter table call_queue
  add column organization_id uuid not null references organizations(id) on delete cascade,
  add column session_id uuid references call_sessions(id) on delete set null,
  add column skipped_at timestamptz,
  add column removed_at timestamptz;

create index call_queue_organization_id_idx on call_queue(organization_id);
create index call_queue_session_id_idx on call_queue(session_id);
-- "this associate's not-yet-attached queue" -- what start_call_session() scans.
create index call_queue_unattached_idx on call_queue(associate_id) where session_id is null and status = 'pending';

-- ---------------------------------------------------------------------------
-- calls: repurposes the Phase 1 "real telephony CDR" table (previously
-- populated by nothing) to also record native/device call attempts, exactly
-- as the brief's CALL entity describes (section 2) -- organization_id,
-- associate_id, lead_id, session_id, queue_item_id, status, outcome, notes.
-- provider/provider_call_id/direction/from_number/to_number/started_at/
-- ended_at/duration_seconds/recording_url/created_at already existed and are
-- untouched; recording_provider_id is added alongside recording_url per
-- brief section 19 (both stay null until a real provider exists).
-- ---------------------------------------------------------------------------

alter table calls
  add column organization_id    uuid not null references organizations(id) on delete cascade,
  add column associate_id       uuid not null references profiles(id) on delete cascade,
  add column lead_id            uuid not null references leads(id) on delete cascade,
  add column session_id         uuid references call_sessions(id) on delete set null,
  add column queue_item_id      uuid references call_queue(id) on delete set null,
  add column status             call_status not null default 'initiated',
  add column outcome            call_outcome,
  add column notes              text,
  add column recording_provider_id text;

create index calls_organization_id_idx on calls(organization_id, started_at desc);
create index calls_lead_id_idx on calls(lead_id);
create index calls_associate_id_idx on calls(associate_id);
create index calls_session_id_idx on calls(session_id);

comment on column calls.status is
  'INITIATED is the only state this app ever sets itself (an explicit '
  'associate action -- opening tel: or confirming a native call started). '
  'RINGING/CONNECTED are never set without real provider data. ENDED means '
  'the associate confirmed they finished the interaction (still an explicit '
  'action, never an inferred timer) -- see app.save_call_outcome. duration_seconds '
  'stays null for every native call: there is no reliable signal to derive it '
  'from, and it is never fabricated (brief section 18/29).';

-- ---------------------------------------------------------------------------
-- call_attempts: the durable "an associate tried to reach this lead" record
-- (unchanged shape) -- organization_id added only for RLS scoping, matching
-- every sibling table above.
-- ---------------------------------------------------------------------------

alter table call_attempts
  add column organization_id uuid not null references organizations(id) on delete cascade;

create index call_attempts_organization_id_idx on call_attempts(organization_id);
