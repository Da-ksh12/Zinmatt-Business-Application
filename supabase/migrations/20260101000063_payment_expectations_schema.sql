-- ---------------------------------------------------------------------------
-- Phase 7 (Flexible Payment / EMI Follow-up + Collection Engine).
--
-- payment_expectations is a lean, financial-only companion to a `followups`
-- row -- not a second follow-up system. Every payment_expectations row has
-- exactly one linked followup (created together, atomically, by
-- app.create_payment_expectation in migration 0065); ALL lifecycle actions
-- (complete/cancel/snooze/reschedule) go through the EXISTING Phase 5
-- followup RPCs (complete_followup/cancel_followup/snooze_followup/
-- reschedule_followup) completely unchanged -- a trigger extension in
-- migration 0065 keeps payment_expectations.status/expected_date mirrored
-- whenever the linked followup changes. This is the brief's explicit
-- instruction ("use the existing follow-up architecture rather than
-- creating a duplicate follow-up system") taken as literally as possible.
--
-- Not every followup has a payment_expectations row -- a plain 'call' or a
-- system-generated 27/28-day reminder with no known amount (brief section 5:
-- "without inventing an amount") is just a followup, nothing more.
--
-- status reuses the existing followup_status enum (migration 0045) rather
-- than a near-duplicate type -- in practice this column only ever holds
-- pending/completed/cancelled/missed/snoozed (the brief's 5 values); the
-- sync trigger collapses a linked followup's 'in_progress' to 'pending'
-- here, since "in progress" isn't a meaningful state for a financial
-- expectation.
-- ---------------------------------------------------------------------------

create table payment_expectations (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  student_id        uuid not null references students(id) on delete cascade,
  student_course_id uuid not null references student_courses(id) on delete cascade, -- "enrollment_id" per the brief
  associate_id      uuid references profiles(id) on delete set null,
  followup_id       uuid not null unique references followups(id) on delete cascade,
  -- Nullable: a system-generated reminder with no known amount is valid
  -- (brief section 5) -- it just never gets a payment_expectations row at
  -- all (see migration 0067's sweep), but an associate-entered expectation
  -- that's later edited to "no specific amount yet" should also be possible.
  expected_amount   numeric(12,2) check (expected_amount is null or expected_amount > 0),
  expected_date     date not null,
  status            followup_status not null default 'pending',
  reason            text,
  notes             text,
  -- One-time "this is coming up tomorrow" notification flag (brief section
  -- 18) -- mirrors followups.overdue_notified's shape (migration 0046):
  -- fires once, never re-notifies daily while still pending.
  upcoming_notified boolean not null default false,
  created_by        uuid references profiles(id),
  completed_at      timestamptz,
  cancelled_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index payment_expectations_organization_id_idx on payment_expectations(organization_id);
create index payment_expectations_student_id_idx on payment_expectations(student_id);
create index payment_expectations_associate_id_idx on payment_expectations(associate_id);
create index payment_expectations_expected_date_idx on payment_expectations(expected_date);
create index payment_expectations_status_idx on payment_expectations(status);
-- The hot query: "my organization's/my own pending collections, soonest due first"
create index payment_expectations_org_status_date_idx on payment_expectations(organization_id, status, expected_date);

comment on table payment_expectations is
  'An optional, manually-entered EXPECTED future collection -- never an EMI '
  'obligation and never itself a payment. See docs/payment-collection-engine.md.';
comment on column payment_expectations.expected_amount is
  'What the associate expects to collect -- not a forced/predicted amount. '
  'The actual public.record_payment() call is fully independent and may '
  'differ (brief section 2/9): more, less, or never at all.';

-- ---------------------------------------------------------------------------
-- 27/28-day reminder idempotency (brief sections 5/6/7/25): stamped by
-- app.sweep_payment_reminders() (migration 0067) the one time it acts on a
-- given payment, so re-running the sweep never creates a second reminder
-- for the same triggering payment.
-- ---------------------------------------------------------------------------

alter table payments add column reminder_generated_at timestamptz;
