-- ---------------------------------------------------------------------------
-- Phase 9: Notifications + Communication Center. Reuses the Phase 1
-- `notifications`/`notification_preferences` tables (migration 0011) --
-- extended, not duplicated. Three genuinely new tables: `push_subscriptions`
-- (brief section 20), `message_templates` (section 16), `associate_warnings`
-- (section 15 -- "Existing Admin functionality allows Admin to warn
-- associates" turned out to be frontend/mock-only with no real table;
-- confirmed by reading src/pages/admin/AssociateProfile.tsx and
-- src/services/mockApi.ts's setAssociateStatus -- this migration gives it a
-- real backing store).
--
-- Note on architecture: this phase continues the Phase 5-8 pattern of
-- inserting `notifications` rows directly from the RPC/sweep that knows the
-- single recipient, rather than routing through the `events.event_log` +
-- `notifications-dispatch` Edge Function path (migrations 0011/0012/0017,
-- confirmed still real but never scheduled -- no cron/pg_net call exists
-- anywhere for it). That path is left exactly as-is (still valid, still
-- documented) rather than newly wired up, since direct-insert is the
-- pattern every phase since 5 has actually used successfully.
-- ---------------------------------------------------------------------------

create type notification_priority as enum ('low', 'normal', 'high', 'urgent');

alter table notifications
  add column priority notification_priority not null default 'normal',
  add column action_url text,
  add column expires_at timestamptz;

-- The one index that actually matters for speed (brief section 5/32): "how
-- many unread does this user have" must never scan read rows. Partial on
-- read_at is null keeps it tiny regardless of notification history size.
create index notifications_unread_idx on notifications(user_id) where read_at is null;
create index notifications_organization_id_idx on notifications(organization_id);
create index notifications_type_idx on notifications(type);

-- ---------------------------------------------------------------------------
-- Push subscriptions (brief section 20). Table + RLS + RPCs are built
-- completely this phase; actually *sending* a push requires VAPID keys this
-- environment doesn't have and a provider decision nobody has confirmed --
-- see docs/notifications-and-communication.md for exactly what's left.
-- ---------------------------------------------------------------------------

create table push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id         uuid not null references profiles(id) on delete cascade,
  endpoint        text not null,
  p256dh          text not null,
  auth            text not null,
  user_agent      text,
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  unique (endpoint)
);

create index push_subscriptions_user_id_idx on push_subscriptions(user_id);

-- ---------------------------------------------------------------------------
-- Message templates (brief section 16) -- WhatsApp/copy/manual communication
-- text with named variables. Rendering (safe substitution) happens
-- client-side against data the caller is already authorized to see (the
-- lead/student/payment record they're viewing) -- see
-- src/lib/templateEngine.ts. Storing pre-rendered text here would let a
-- template leak into someone else's org; storing only the template body +
-- an explicit variable whitelist keeps this a content-management table, not
-- a data-access one.
-- ---------------------------------------------------------------------------

create table message_templates (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  key             text not null, -- e.g. 'PAYMENT_REMINDER' -- stable identifier, referenced by the frontend
  name            text not null,
  channel         notification_channel not null default 'whatsapp',
  body            text not null, -- e.g. 'Hi {student_name}, ...' -- {vars} only, never raw SQL/HTML
  variables       text[] not null default '{}', -- the whitelist this template is allowed to use
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, key)
);

create index message_templates_organization_id_idx on message_templates(organization_id);

-- ---------------------------------------------------------------------------
-- Associate warnings (brief section 15). The one real table this phase adds
-- for something the frontend already presented as if it existed.
-- ---------------------------------------------------------------------------

create table associate_warnings (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  associate_id    uuid not null references profiles(id) on delete cascade,
  title           text not null,
  message         text not null,
  priority        notification_priority not null default 'urgent',
  created_by      uuid references profiles(id),
  created_at      timestamptz not null default now()
);

create index associate_warnings_associate_id_idx on associate_warnings(associate_id);
create index associate_warnings_organization_id_idx on associate_warnings(organization_id);

-- ---------------------------------------------------------------------------
-- Follow-up scheduling additions (brief section 11/21): a "due soon" sweep
-- needs its own idempotency flag, same one-time-notified-flag pattern as
-- `followups.overdue_notified` (Phase 5) and `webinars.starting_notified`
-- (Phase 4).
-- ---------------------------------------------------------------------------

alter table followups add column due_soon_notified boolean not null default false;
