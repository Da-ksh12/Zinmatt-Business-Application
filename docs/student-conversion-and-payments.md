# Student Conversion + Central Razorpay Payment Foundation (Phase 6)

Phase 1 already built the core enrollment/payment schema (`students`,
`student_courses`, `payment_plans`/`installments`, `payments`,
`payment_transactions`) and `app.convert_lead_to_student()`. This phase
extends that schema rather than duplicating it, adds the one thing that was
missing -- an initial payment recorded in the same transaction as
enrollment -- and builds the genuinely new Razorpay foundation: a
payment-link-to-associate mapping, an idempotent webhook, and a receipt
foundation. The one rule everything here is built around:

**A Razorpay payment must never automatically create a student, convert a
lead, or create an enrollment/EMI. Only an associate's explicit "Enroll
Student" or "reconcile this payment" action does that.**

## Data model: extending, not duplicating

| Table | What Phase 6 adds |
|---|---|
| `payments` | `student_course_id` becomes **nullable** (an unreconciled Razorpay payment has no enrollment yet); `organization_id`, `associate_id`, `provider` (`manual`/`razorpay`), `provider_payment_id`, `payment_link_id`, `currency`, `notes`, `updated_at`. A check constraint (`payments_manual_requires_enrollment`) still requires a `manual` payment to target a real enrollment -- only a `razorpay` payment may be unattached. |
| `student_courses` (the enrollment) | `organization_id`, `associate_id`, `source_lead_id`, `created_by` -- denormalized the same way every other domain table in this schema already is. Reuses the existing `student_status` enum (`active`/`completed`/`dropped`/`on_hold`) for the brief's ACTIVE/COMPLETED/CANCELLED/PAUSED states rather than adding a near-duplicate enum. |
| `payment_method` (enum) | Gains `card` and `razorpay`. |
| `payment_transaction_status` (enum) | Gains `cancelled`. |

Genuinely new tables:

- **`razorpay_payment_links`** -- the authoritative associate ↔ payment-link
  mapping (brief section 8/11). `status` is `unverified`/`verified`/`active`/
  `inactive`; only one `active` row per associate at a time (a partial unique
  index), so reassigning a replacement link is a normal admin operation, not
  a special case.
- **`payment_webhook_events`** -- the webhook idempotency/audit log. The
  unique `(provider, provider_event_id)` constraint *is* the idempotency
  guarantee: a replayed delivery hits a unique-violation and is reported back
  as `duplicate` without touching anything else.
- **`organization_billing_settings`** -- all-nullable business fields
  (`legal_name`, `gstin`, `address`, `logo_url`) plus an auto-incrementing
  `next_invoice_number`. Never seeded with invented GST info -- an admin
  fills it in later; `generate_receipt()` auto-creates a blank row on first
  use if none exists.
- **`receipts`** -- one row per payment (`unique (payment_id)`), numbered
  from `organization_billing_settings`.

## The enrollment flow: `public.enroll_student()`

One function handles both paths the brief describes -- converting a lead,
and enrolling a student directly (`source_lead_id` is nullable in the data
model precisely so this is possible) -- so there is one enrollment code
path, not two:

```
public.enroll_student(
  p_course_id, p_lead_id?, p_name?, p_phone?, p_email?,
  p_batch_id?, p_course_fee?, p_associate_id?, p_notes?, p_initial_payment?
)
```

- **With `p_lead_id`**: validates the lead (not already converted, not
  `lost`/`not_interested`), creates the student from the lead's own fields,
  flips the lead to `converted` (via the same `app.allow_lead_conversion`
  transaction-local guard `app.convert_lead_to_student` already established
  -- a lead can *only* become `converted` through one of these two
  functions), and records `converted_at`/`converted_by`. The lead is never
  deleted; its history, source, webinar, activities, and follow-ups are all
  untouched.
- **Without `p_lead_id`**: requires `p_name`/`p_phone` and creates the
  student directly, associated with the caller's own organization.
- **Either way**: creates the `student_courses` enrollment row, logs
  `enrollment_created` (and `student_converted` when a lead was involved) to
  `activity_logs`, and emits `enrollment.created`/`student.created`/
  `lead.converted` events + realtime broadcasts.
- **`p_initial_payment`** (`{amount, method, reference, provider,
  provider_payment_id}`) is entirely optional -- "enrollment with no
  payment" is a first-class, valid outcome, not an edge case. When given, it
  calls the *same* `app.record_payment()` every manual payment goes through
  -- there is no separate "enrollment payment" code path.

This is the pre-existing `app.convert_lead_to_student()` function's spirit
(unchanged, still there, still used by the `convert-lead` Edge Function)
extended with the initial-payment step the brief's workflow needs. It was
left alone rather than modified in place, since nothing about its existing
signature should change for whatever else might still call it.

## Flexible payments, not a forced EMI plan

`app.record_payment()` (Phase 1, lightly extended here to populate the new
`organization_id`/`associate_id` columns) is still the *only* way a payment
gets created: it validates the amount against the remaining balance
(`course_fee - amount_paid`), rejects anything that would overpay, applies
itself to the oldest unpaid installment *if a payment_plan happens to
exist*, and updates `student_courses.amount_paid`/`status` -- flipping to
`completed` exactly when the balance reaches zero. Nothing about this
requires a `payment_plans`/`installments` row to exist at all, so the
brief's flexible example (8000 + 6000 + 6000, or 5000 + 5000 + 10000, or any
other split) is already fully supported without inventing a new "flexible
plan" concept -- it's just what happens when you call `record_payment()`
more than once with no plan attached.

## Razorpay: payment received ≠ enrollment

```
Associate's Razorpay Payment Link (assigned by admin, migration 0057/0059)
        │
        ▼
razorpay-webhook (verifies X-Razorpay-Signature, deployed with
--no-verify-jwt since Razorpay carries no Supabase session)
        │
        ▼
public.process_razorpay_webhook_event()  [service_role only]
  ├─ inserts payment_webhook_events (unique event id ⇒ idempotent)
  ├─ resolves associate via razorpay_payment_links.provider_payment_link_id
  └─ inserts `payments` with student_course_id = NULL, provider = 'razorpay'
        │
        ▼
Associate's Payments screen: "New Payments" — not yet linked to a student
        │
        ├─ public.enroll_student(..., p_initial_payment) — a NEW student, or
        └─ public.reconcile_payment(payment_id, student_course_id) — attach
           to an EXISTING enrollment
        │
        ▼
Only now does it appear in a student's payment ledger / count toward amount_paid.
```

Attribution is always **payment link → `razorpay_payment_links` →
associate** -- never inferred from a customer's name, phone, email, or
anything the frontend happened to have in state. If an incoming event's
payment link doesn't match anything in `razorpay_payment_links`, the event
is recorded as `ignored` and no `payments` row is created at all (there's
nothing correct to attribute it to).

`public.assign_payment_link()`/`public.set_payment_link_status()` are the
admin-only management surface (brief section 8) -- an associate never
configures their own Razorpay link. `verify-payment-link` (brief section 9)
is prepared but intentionally not implemented: the Edge Function, database
columns (`status='verified'`, `verified_at`, `verified_by`), and RLS all
exist, but it 501s honestly until `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`
are configured and the real Razorpay API call is written -- never a faked
"verified" result.

## Receipts

`public.generate_receipt(payment_id)` requires the payment to already be
reconciled to an enrollment (`NOT_RECONCILED` otherwise), allocates the next
number from `organization_billing_settings` (auto-creating a blank
all-nulls row for the org on first use), and records one `receipts` row per
payment (a second call for the same payment is rejected --
`RECEIPT_EXISTS`). No PDF/printable rendering is built this phase -- the
architecture (organization billing config + a real, numbered receipt record
tied to an actual payment) is the deliverable; presenting it is a later
polish item.

## Realtime + activity + audit

`enrollment.created`, `student.created`, `lead.converted`, `payment.recorded`
(manual or an enrollment's initial payment), `payment.received` (a webhook
ingestion), and `payment.updated` (a reconciliation) are all emitted both to
`events.event_log` (the notifications-dispatch queue) and broadcast via
`realtime.send()` to `organization:{org_id}`/`user:{associate_id}` channels,
the same defensive shape as Phase 5's `app.emit_followup_event`.

`activity_logs` gets `enrollment_created`, `student_converted`,
`payment_reconciled`, `receipt_generated`. `audit_logs` (a conceptually
separate, security-focused log) gets `payment_link_assigned` and
`payment_link_status_changed` -- who assigned which link to which associate,
independent of the business-activity timeline.

## A real, pre-existing bug found while testing this phase

`app.is_admin_or_above()` and `app.is_super_admin()` (migration 0012) were
missing `security definer`, unlike every sibling helper
(`app.current_role`, `app.has_min_role`, `app.can_access_org_unit`,
`app.owns_student`, ...). Because they're simple, inlinable SQL functions,
referencing them **directly inside an RLS policy's USING clause** (roughly
26 policies do this) ran the inlined body in the *querying role's* security
context rather than a definer's -- and neither `anon` nor `authenticated`
has `USAGE` on schema `app` (intentional; `app` is internal plumbing). Result:
an admin viewing a row they don't personally own -- the exact scenario
admin oversight exists for -- hit `permission denied for schema app` instead
of being correctly granted access. Calls from *within* another `SECURITY
DEFINER` function were unaffected (the defining function's own context
already had the necessary access), and any RLS path where the caller
already satisfied an earlier `OR`-branch (e.g., direct ownership) never
reached the broken branch -- which is exactly why this went uncaught through
five prior phases. Fixed in migration 0062 by adding `security definer set
search_path = public, pg_temp` to both, matching every sibling function.
Verified directly against production: an admin who does *not* own a row now
correctly sees it; a non-member session correctly still doesn't.

## Frontend

`studentService.ts` (new) mirrors `leadService.ts`/`followupService.ts` --
`students`/`student_courses`/`payments` are read via nested PostgREST
selects (no new read-side RPCs needed; existing RLS already scopes them
correctly), while `enroll_student`/`record_payment`/`reconcile_payment`/
`generate_receipt` go through their RPCs. `EnrollStudentModal` now pulls
real courses/batches and an optional flexible initial payment (any amount,
any of the new payment methods) instead of a forced full/3-way-EMI choice;
the mock-mode fallback was updated the same way so the disconnected demo
also supports enrollment with no payment, a partial payment, or a full one.
`Payments.tsx` gained a "New Payments" section listing an associate's
unreconciled Razorpay payments with an "Enroll Student" action that folds
the payment in directly. `StudentProfile.tsx` gained a "Receipt" button per
payment and a Razorpay/Manual badge. A new admin screen
(`/admin/payment-links`) assigns links to associates and exposes the (for
now, honestly-not-configured) Verify action.

## What's blocked on Razorpay credentials

`RAZORPAY_WEBHOOK_SECRET` (for `razorpay-webhook`) and `RAZORPAY_KEY_ID`/
`RAZORPAY_KEY_SECRET` (for the not-yet-built API call inside
`verify-payment-link`) are not configured. Both functions are deployed and
reachable; both honestly return a clear "not configured" response instead
of faking success. See each function's README for exactly what's left to
wire up once those secrets exist, and the final Phase 6 report for the
complete list of what's blocked.
