# Flexible Payment / EMI Follow-up + Collection Engine (Phase 7)

Phase 6 built the payment ledger (`payments`, manual vs Razorpay) and manual
enrollment. Phase 7 adds the piece in between: a way for an associate to say
"I expect to collect roughly this much, roughly on this date" without that
ever becoming a rigid obligation. The two rules everything here is built
around:

**Zinmatt does not use a rigid EMI structure.** Students pay any split of
amounts an associate and student agree on (8000+6000+6000, 5000+5000+10000,
10000+10000, 5000+3000+7000+5000 -- all equally valid). Nothing in this
schema hard-codes an installment count or requires equal amounts.

**A payment reminder is not an automatic EMI.** A reminder means "the
associate should check in" -- never that a payment is guaranteed, never that
an amount is fixed, never that anything gets recorded automatically. The
associate always controls the actual payment.

## Data model: one new table, reusing everything else

`payment_expectations` is a **lean, financial-only 1:1 companion** to a
`followups` row (`followup_id uuid not null unique references followups(id)
on delete cascade`) -- explicitly not a second follow-up system:

| Column | Purpose |
|---|---|
| `student_id`, `student_course_id`, `associate_id` | Denormalized, same as every other domain table. |
| `expected_amount` | **Nullable.** "I'll follow up but haven't decided the amount yet" is valid. |
| `expected_date` | The one required date. |
| `status` | Reuses `followup_status` (no new enum) -- `pending`/`in_progress`/`snoozed`/`completed`/`cancelled`/`missed`, mirrored from the linked followup, never set independently. |
| `reason`, `notes`, `priority` (on the followup) | Free text, same as any follow-up. |

`payments.reminder_generated_at` (nullable timestamptz) is the one other
schema change -- the idempotency flag for the 27/28-day sweep (below).

All lifecycle transitions -- complete, cancel, snooze, reschedule -- go
through the **existing, unmodified** Phase 5 RPCs
(`complete_followup`/`cancel_followup`/`snooze_followup`/
`reschedule_followup`). There is no
`complete_payment_expectation`/`cancel_payment_expectation`/etc. A trigger
extension (`app.on_followup_change`, originally migration 0051, extended in
0065) mirrors status/`expected_date`/`associate_id` onto the linked
expectation whenever its followup changes, so the two rows can never drift
out of sync from the follow-up side. Only the financial fields
(`expected_amount`/`reason`/`notes`) have their own path --
`app.update_payment_expectation()` -- since a date change is a reschedule,
not an edit.

## Expected vs. actual: kept deliberately separate

Recording a payment (`app.record_payment`, unchanged from Phase 6) never
looks at `payment_expectations` at all, and vice versa:

- Creating a ₹6,000 expectation records **zero** payments.
- Recording a ₹5,000 actual payment while a ₹6,500 expectation is still
  pending does **not** auto-complete, auto-adjust, or otherwise touch the
  expectation -- it stays exactly as the associate left it.
- A second, concurrent expectation can be created at any time (the brief's
  acceptance test creates one while a first is still pending) -- there is no
  "one active expectation at a time" rule.
- The only way an expectation's status changes is the associate explicitly
  completing/cancelling/snoozing/rescheduling its *followup*.

## Overdue: derived, never stored

Same architectural principle Phase 5 established for follow-ups:
`payment_expectations.status` can sit at `pending` indefinitely while the
UI (and `app.compute_payment_status`) independently compute "this is
overdue" from `status in ('pending','in_progress') and expected_date <
today`. Nothing flips a stored flag the moment a date passes -- it's a
predicate evaluated on read, exactly like `followups`' own OVERDUE display
already worked.

```
app.compute_payment_status(student_course_id) →
  PAID              -- amount_paid >= course_fee
  OVERDUE           -- a real pending/in_progress expectation's expected_date has passed
  PARTIALLY_PAID     -- 0 < amount_paid < course_fee, nothing overdue
  PAYMENT_PENDING     -- amount_paid = 0, nothing overdue
```

OVERDUE strictly requires an overdue `payment_expectations` row -- never
inferred from "there's a remaining balance," which is the mistake the brief
explicitly calls out (a student who simply hasn't been given a next
expectation yet is PARTIALLY_PAID/PAYMENT_PENDING, not OVERDUE).

## The 27/28-day reminder sweep

```
app.sweep_payment_reminders()  (pg_cron, daily at 03:17 UTC)

  for each still-incomplete enrollment where:
    - the associate exists
    - its most recent paid payment is >=27 days old
    - that payment hasn't already generated a reminder (reminder_generated_at is null)
    - the student has no already-active follow-up (pending/in_progress/snoozed)
  →
    insert ONE bare 'payment_reminder' followup, reason = 'Payment follow-up due'
      (never an amount -- there is nothing to invent one from)
    stamp payments.reminder_generated_at = now()   -- idempotency
    insert a notification
```

It never creates a `payment_expectations` row (there's no decided amount),
never creates a payment, never touches `student_courses`. Running it twice
is a no-op the second time: the first run already stamped
`reminder_generated_at`, so the `where p.reminder_generated_at is null`
predicate excludes that payment on the next pass, and separately the
"no already-active follow-up" predicate would have excluded it anyway once
the first reminder exists. Two independent guards against a duplicate, not
one.

Two sibling sweeps, same idempotent-flag pattern:

- `app.sweep_followup_overdue()` (Phase 5, extended) -- when a newly-overdue
  followup has a linked expectation, also emits `payment_expectation.overdue`
  and a notification (with the amount if one was set, a generic message if
  not).
- `app.sweep_payment_expectation_upcoming()` -- notifies once, the day
  before `expected_date`, via `payment_expectations.upcoming_notified`.

## Next Action Engine: extended, not duplicated

`app.compute_student_next_action` (Phase 5) already looked at the soonest
active follow-up. The one change: when that follow-up is
`payment_reminder`/`emi_collection`, branch on whether its linked
expectation has a **known amount**, not on the follow-up's type alone:

```
due now + linked expectation has expected_amount  → COLLECT_PAYMENT ("Collect ₹9,500")
due now + linked expectation has no amount (or none linked) → SEND_PAYMENT_REMINDER ("Call Student")
not yet due                                        → WAIT
```

`public.get_student_next_action` now also returns `expected_amount`
directly, so the frontend CTA doesn't need a second round trip to show a
real number.

## Screens

- **Student Profile** -- Payment Status card shows "Expected: ₹X (date)
  [EXPECTED/OVERDUE]" when an active expectation exists; the Payment
  Timeline interleaves it (labeled EXPECTED/OVERDUE) alongside actual
  payments (labeled PAID); a new "Expect Collection" button opens
  `CreatePaymentExpectationModal`, whose copy is explicit: *"This is a
  reminder for the associate -- it does not record a payment."*
- **Associate Dashboard** -- a "Payment Collection" section (Expected Today
  / Overdue / Upcoming / Collected Today, via
  `public.get_payment_collection_summary`) and Today's Work agenda entries
  for anything due today, each with a real "Collect ₹X" or generic "Payment
  follow-up due" CTA depending on whether an amount is known.
- **Collections** (`/app/collections`, `/admin/collections`, one shared
  page reused across portals the same way Webinars/FollowUps already are) --
  bucket tabs (Today/Tomorrow/Next 7 Days/Next 30 Days/Overdue), a sort
  control, Call/WhatsApp/Record Payment actions per row, days-overdue shown
  as an operational queue (never a performance ranking). An associate sees
  only their own rows via RLS; an admin sees the organization. The
  underlying `search_payment_expectations` RPC already accepts
  `p_associate_id`/`p_course_id`/`p_batch_id` filters; explicit filter
  controls for those on the admin view are a disclosed follow-up, not yet
  wired into this screen's UI.

## WhatsApp: still just a logged intent

`public.log_whatsapp_initiated(student_id | lead_id)` records "WhatsApp
action initiated" in `activity_logs` -- never "delivered," never "read."
There is still no WhatsApp Business API integration; opening `wa.me/...` in
a new tab is the entire mechanism, same as every other phase.

## Realtime + notifications + audit

`payment_expectation.created`/`.updated`/`.overdue` join the existing
`payment.*`/`followup.*` broadcast pattern (`organization:{org_id}`/
`user:{associate_id}` topics, wrapped in `exception when others` so a
realtime failure never blocks the underlying write). In-app `notifications`
rows are created for: a follow-up completing when it has a linked
expectation, an expectation going overdue, an expectation due tomorrow, a
payment being recorded, and the 27/28-day reminder firing. All in-app only
-- no external WhatsApp/SMS automation.

`activity_logs` gains `payment_expectation_created`/
`payment_expectation_modified`/`whatsapp_initiated`. Every financial RPC
still requires an authenticated actor and re-checks authorization in its
`public.*` wrapper, the same defense-in-depth pattern as every prior phase.

## A real bug found while testing this phase

`app.create_payment_expectation` originally set `followups.due_at` equal to
`scheduled_at` at creation time. `public.reschedule_followup` (existing,
unmodified Phase 5 code) only updates `scheduled_at` unless a new `due_at`
is explicitly passed -- so after rescheduling an expectation's date,
`due_at` stayed pointing at the *original* date forever.
`app.sweep_followup_overdue()`'s own overdue check reads
`coalesce(due_at, scheduled_at)`, so it kept evaluating the stale value:
`expected_date` on the expectation correctly showed the new (past) date,
but the sweep never actually flagged it as overdue, no notification fired,
and `overdue_notified` never flipped. Caught by directly rescheduling a
live test row into the past and checking each column by hand. Fixed in
migration 0068 by removing `due_at` from the insert entirely, so a
created-fresh expectation's followup behaves exactly like every other
followup that has no distinct deadline (leaves `due_at` null, falls back to
`scheduled_at`, which *does* get kept current by every reschedule).

## What's a disclosed scope simplification, not a bug

`search_payment_expectations` has no `p_student_id` filter, so
`StudentProfile.tsx`'s Payment Timeline currently only has access to the one
soonest active expectation via the student's own nested Supabase select
(`student.activeExpectation`) -- not a full history of past
completed/cancelled expectations for that student. A reasonable follow-up
if a fuller timeline is wanted later.
