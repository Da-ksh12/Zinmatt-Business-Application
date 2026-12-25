-- ---------------------------------------------------------------------------
-- Phase 6: extends the existing payment ledger + enrollment tables (Phase 1)
-- rather than duplicating them, and adds the genuinely new tables this phase
-- needs: a Razorpay payment-link -> associate mapping, a webhook
-- idempotency/event log, and a billing-config + receipts foundation.
--
-- Core design point (brief section 6/10/11): a `payments` row can now exist
-- BEFORE any enrollment does -- an incoming Razorpay webhook only knows
-- "this much money arrived on associate X's payment link", never which
-- student/enrollment it's for. student_course_id becoming nullable is what
-- makes that representable; the associate's later, explicit "Enroll
-- Student" or "reconcile this payment" action is what fills it in -- never
-- the webhook itself (see migration 0059's RPCs).
-- ---------------------------------------------------------------------------

alter table payments
  alter column student_course_id drop not null,
  add column organization_id     uuid references organizations(id) on delete cascade,
  add column associate_id       uuid references profiles(id) on delete set null,
  add column provider           text not null default 'manual' check (provider in ('manual', 'razorpay')),
  add column provider_payment_id text,
  add column payment_link_id    uuid,
  add column currency           text not null default 'INR',
  add column notes              text,
  add column updated_at         timestamptz not null default now();

-- Backfill for any pre-existing rows (production currently has none, but this
-- keeps the migration correct/self-documenting rather than assuming that).
update payments p set
  organization_id = s.organization_id,
  associate_id = s.associate_id
from student_courses sc join students s on s.id = sc.student_id
where p.student_course_id = sc.id and p.organization_id is null;

alter table payments alter column organization_id set not null;

-- A manual payment record always targets a real enrollment (the brief's
-- "manual payment record" vs. "Razorpay verified payment" distinction,
-- section 6) -- only an unreconciled Razorpay payment may have neither yet.
alter table payments add constraint payments_manual_requires_enrollment
  check (provider <> 'manual' or student_course_id is not null);

create index payments_organization_id_idx on payments(organization_id);
create index payments_associate_id_idx on payments(associate_id);
create index payments_payment_link_id_idx on payments(payment_link_id);
create unique index payments_provider_payment_id_idx on payments(provider_payment_id) where provider_payment_id is not null;

comment on column payments.provider is
  'Attribution, not payment method: ''manual'' (an associate entered it) vs '
  '''razorpay'' (synced from a webhook, whether or not it has been reconciled '
  'to an enrollment yet). ''method'' (cash/upi/card/razorpay/...) is how the '
  'money moved; ''provider'' is who verified it.';

-- ---------------------------------------------------------------------------
-- Razorpay payment links: associate <-> pre-existing Zinmatt Razorpay
-- Payment Link mapping (brief section 8). Existing links are supplied and
-- mapped manually by an admin -- associates never configure Razorpay
-- themselves, and never see API credentials.
-- ---------------------------------------------------------------------------

create table razorpay_payment_links (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references organizations(id) on delete cascade,
  associate_id             uuid not null references profiles(id) on delete cascade,
  provider                 text not null default 'razorpay',
  payment_link_url         text not null,
  provider_payment_link_id text, -- Razorpay's plink_xxx id, once known/verified
  status                   text not null default 'unverified' check (status in ('unverified', 'verified', 'active', 'inactive')),
  metadata                 jsonb not null default '{}'::jsonb,
  created_by               uuid references profiles(id),
  verified_at              timestamptz,
  verified_by              uuid references profiles(id),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create index razorpay_payment_links_organization_id_idx on razorpay_payment_links(organization_id);
create index razorpay_payment_links_associate_id_idx on razorpay_payment_links(associate_id);
-- Only one *currently active* link per associate; verified/unverified/
-- inactive history rows for the same associate can still coexist.
create unique index razorpay_payment_links_active_associate_idx on razorpay_payment_links(associate_id) where status = 'active';
create unique index razorpay_payment_links_provider_link_id_idx on razorpay_payment_links(provider_payment_link_id) where provider_payment_link_id is not null;

alter table payments add constraint payments_payment_link_id_fkey
  foreign key (payment_link_id) references razorpay_payment_links(id) on delete set null;

comment on table razorpay_payment_links is
  'The authoritative payment -> associate attribution path (brief section 11): '
  'never inferred from customer name/phone/email or frontend state. A webhook '
  'payment''s associate_id is resolved from payment_link_id -> this table, '
  'nothing else.';

-- ---------------------------------------------------------------------------
-- Webhook idempotency/event log (brief section 10). The unique constraint on
-- (provider, provider_event_id) IS the idempotency enforcement -- a duplicate
-- delivery hits a unique-violation on insert, which the Edge Function treats
-- as "already processed" rather than reprocessing.
-- ---------------------------------------------------------------------------

create table payment_webhook_events (
  id                uuid primary key default gen_random_uuid(),
  provider          text not null default 'razorpay',
  provider_event_id text not null,
  event_type        text not null,
  payload           jsonb not null,
  -- Resolved from the payload's payment_link_id -> razorpay_payment_links at
  -- insert time, same as associate attribution -- null only when the event's
  -- link doesn't match any mapped associate (nothing to scope it to yet).
  organization_id   uuid references organizations(id) on delete set null,
  received_at       timestamptz not null default now(),
  processed_at      timestamptz,
  processing_status text not null default 'pending' check (processing_status in ('pending', 'processed', 'failed', 'ignored')),
  processing_error  text,
  payment_id        uuid references payments(id) on delete set null,
  unique (provider, provider_event_id)
);

create index payment_webhook_events_pending_idx on payment_webhook_events(received_at) where processing_status = 'pending';
create index payment_webhook_events_payment_id_idx on payment_webhook_events(payment_id);
create index payment_webhook_events_organization_id_idx on payment_webhook_events(organization_id);

-- ---------------------------------------------------------------------------
-- Organization billing config + receipts (brief section 17). Deliberately
-- all-nullable business fields -- never invent Zinmatt's GSTIN/legal name;
-- an admin fills these in later.
-- ---------------------------------------------------------------------------

create table organization_billing_settings (
  organization_id       uuid primary key references organizations(id) on delete cascade,
  legal_name            text,
  gstin                 text,
  address               text,
  logo_url              text,
  invoice_number_prefix text not null default 'INV',
  next_invoice_number   integer not null default 1 check (next_invoice_number > 0),
  updated_by            uuid references profiles(id),
  updated_at            timestamptz not null default now()
);

create table receipts (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  payment_id      uuid not null references payments(id) on delete cascade,
  student_id      uuid not null references students(id) on delete cascade,
  receipt_number  text not null,
  amount          numeric(12,2) not null,
  issued_at       timestamptz not null default now(),
  issued_by       uuid references profiles(id),
  created_at      timestamptz not null default now(),
  unique (organization_id, receipt_number),
  unique (payment_id)
);

create index receipts_student_id_idx on receipts(student_id);

-- ---------------------------------------------------------------------------
-- Enrollment (student_courses) denormalization (brief section 4): organization,
-- associate, and source_lead_id directly on the row, matching how every other
-- domain table in this schema (leads/webinars/followups) denormalizes
-- organization_id rather than requiring a join for RLS/reporting. Existing
-- `status student_status` (active/completed/dropped/on_hold, migration 0001)
-- is reused as-is for the brief's ACTIVE/COMPLETED/CANCELLED/PAUSED states
-- (dropped = cancelled, on_hold = paused) rather than adding a duplicate enum.
-- ---------------------------------------------------------------------------

alter table student_courses
  add column organization_id uuid references organizations(id) on delete cascade,
  add column associate_id    uuid references profiles(id) on delete set null,
  add column source_lead_id  uuid references leads(id) on delete set null,
  add column created_by      uuid references profiles(id);

update student_courses sc set
  organization_id = s.organization_id,
  associate_id = s.associate_id,
  source_lead_id = s.source_lead_id
from students s where s.id = sc.student_id and sc.organization_id is null;

alter table student_courses alter column organization_id set not null;

create index student_courses_organization_id_idx on student_courses(organization_id);
create index student_courses_associate_id_idx on student_courses(associate_id);

comment on column student_courses.status is
  'Enrollment status: active/completed/dropped/on_hold (student_status, '
  'migration 0001) -- the brief''s ACTIVE/COMPLETED/CANCELLED/PAUSED map onto '
  'these 1:1 (dropped=cancelled, on_hold=paused); reused rather than a second '
  'near-identical enum.';

-- ---------------------------------------------------------------------------
-- Brief section 23: additional indexes for the query patterns this phase
-- introduces (students.phone search/dedup, student_courses as "enrollment").
-- ---------------------------------------------------------------------------

create index students_phone_idx on students(phone);
create index student_courses_course_id_idx on student_courses(course_id);
