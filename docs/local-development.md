# Local Development

## Prerequisites this machine did not have

This Phase 1 pass was built on a machine with **no Docker Desktop** and
**no pre-installed Supabase CLI**. Everything in `supabase/` was written and
reviewed by hand — none of it has actually been executed against a live
Postgres instance yet. Before anything below will run, you need:

1. **Docker Desktop** (or another Docker-compatible runtime) — Supabase's
   local stack runs Postgres, GoTrue, PostgREST, Realtime, Storage, and
   Studio as containers.
2. **Node.js 18+** (already a project requirement).

The Supabase CLI itself does *not* need a separate install — every command
below is run through `npx supabase ...`, which downloads and caches the CLI
on first use (confirmed working in this environment: `npx supabase --version`
returned `2.117.0` with no Docker required for that step).

## First-time setup

```bash
npx supabase start        # pulls + starts the local stack (first run takes a few minutes)
npx supabase db reset      # applies every migration in order, then runs seed.sql
```

`db reset` is the command to re-run any time a migration is added or edited
locally — it drops and rebuilds the local database from scratch, so it's
always safe to run (nothing local is precious).

`supabase start` prints the local URLs/keys you need for the next step,
including:

- API URL (`http://127.0.0.1:54321`)
- anon key / service_role key
- Studio URL (`http://127.0.0.1:54323`) — a web UI for browsing the schema
  and data, useful for poking at the seeded fixtures directly
- Inbucket URL (`http://127.0.0.1:54324`) — where local dev "sent" emails
  actually land

Put the API URL + anon key in a `.env.local` for the frontend once
integration starts (see `docs/backend-architecture.md` — that's a
deliberately separate phase from this one).

## Running the test suite

```bash
npx supabase test db
```

Runs every `*.test.sql` file under `supabase/tests/database/` with pgTAP.
Each file wraps itself in `begin ... rollback`, so tests never leave data
behind even though they insert real rows (see
`supabase/tests/database/001_lead_conversion.test.sql`,
`002_payments.test.sql`, `003_rls_role_scoping.test.sql`,
`004_auth_rbac.test.sql` — permission resolution, suspended-account
lockout including the direct-ownership gap fixed in migration 0025, and the
full invitation accept flow; `005_lead_management.test.sql` — creation,
duplicate detection, cross-organization/cross-associate RLS, status
transitions (valid and rejected), bulk assignment, search/filter/pagination,
partial-success bulk status updates, the full import validate→commit flow,
and audit/activity logging; `006_webinar_management.test.sql` — admin-only
lifecycle (create/publish/start/cancel, invalid transitions rejected),
drafts hidden from associates, cross-org isolation, registration add/
duplicate/capacity(`WEBINAR_FULL`)/remove (lead + history preserved,
independent of global lead status), registration status transitions,
work-session start/resume, and search/analytics reconciliation;
`007_followup_engine.test.sql` — creation/validation (missing target, missing
scheduled_at, unauthorized assignment), the raw `followups_target_check`
constraint, RLS org/associate isolation, the status transition guard
(including completed being terminal), the outcome guard, start/reschedule/
snooze/cancel lifecycle, `complete_followup`'s confirmed-next-follow-up flow
with duplicate prevention, the Next Action Engine, `search_followups` bucket
filtering, `get_followup_work_summary`, bulk assign/cancel with the
`followups.assign` permission check, and activity logging);
`008_student_conversion_and_payments.test.sql` — enroll_student validation
(unknown course, missing name/phone without a lead, a lost lead), student +
enrollment creation with and without an initial payment, RLS/cross-org
isolation, lead conversion (status + activity logging), flexible
multi-payment balances with the exact brief example, the overpayment guard,
duplicate-enrollment protection, Razorpay payment-link attribution, webhook
idempotency and unmapped-link handling, confirmation that a webhook payment
never auto-creates a student/enrollment, payment reconciliation (including
rejecting a second reconciliation), receipts, and admin-only payment-link
assignment with audit logging); `009_payment_collection_engine.test.sql` —
creating/editing/cancelling a payment expectation, RLS/associate isolation
and admin visibility, expected-vs-actual independence (recording a different
actual amount never touches the expectation), flexible partial payments and
the overpayment guard, a second concurrent expectation being explicitly
allowed, overdue status being derived from a real expectation (never from
remaining balance alone) and never auto-creating a payment/enrollment/EMI
when the sweep runs, cancellation syncing from the linked followup, the Next
Action Engine's WAIT/COLLECT_PAYMENT branching, the 27/28-day reminder
sweep creating exactly one bare reminder with no invented amount, its
idempotency under a repeated run, `log_whatsapp_initiated` never claiming
delivery, and audit logging); `010_calling_engine.test.sql` — bulk add to
dialer with duplicate and unauthorized-lead guards, starting a session
(attaching previously-queued leads), native call initiation recording
CALL_INITIATED only (never a fake duration or recording), the SAVE & NEXT
outcome workflow (lead status reaching a real status via the two-hop
`contacted` fallback, deduplicated follow-up creation, activity logging,
queue/session progression, Next Action), rejecting a second outcome save
against an already-completed queue item, confirmation that `converted`
never touches lead status or creates a student/enrollment, skip triggering
session auto-completion, pause/resume, and RLS associate isolation plus
admin visibility); `011_notifications.test.sql` — notification creation via
the central `app.create_notification()` helper, retrieval/categorization,
associate isolation, unread count, mark read (including that marking
someone else's notification is a silent no-op, never an error), mark all
read, preference suppression versus critical (admin) types that can never
be suppressed, the fixed generic-overdue-follow-up notification gap and its
idempotency under a repeated sweep, admin warnings (storage, notification,
audit logging, non-admin rejection, RLS isolation across associates and
across organizations), message templates (read access, admin-only write),
and push subscriptions (storage, own-row-only RLS).

## Regenerating TypeScript types

`supabase/functions/_shared/types/database.ts` is currently **hand-authored**
(see the header comment in that file) because there was no running local
Postgres to generate it from. The moment `supabase start` works:

```bash
npm run db:types
```

(added to `package.json` — runs
`supabase gen types typescript --local > supabase/functions/_shared/types/database.ts`).
Diff the result against the hand-authored version and trust the generated
one from that point forward.

## Running Edge Functions locally

```bash
npx supabase functions serve
```

Serves every function under `supabase/functions/*` (except `_shared`) on
`http://127.0.0.1:54321/functions/v1/<function-name>`. Needs a `.env` in
`supabase/functions/` (or `--env-file`) with at least:

```
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=<from `supabase start` output>
SUPABASE_SERVICE_ROLE_KEY=<from `supabase start` output>
```

Example call once a seeded user is signed in (get an access token via
`supabase.auth.signInWithPassword` against the local Auth server, or via
Studio's Auth panel):

```bash
curl -X POST http://127.0.0.1:54321/functions/v1/record-payment \
  -H "Authorization: Bearer <user access token>" \
  -H "Content-Type: application/json" \
  -d '{"student_course_id":"70000000-0000-0000-0000-000000000002","amount":9500,"method":"upi"}'
```

## Frontend: connecting to your local Supabase project

Copy `.env.local.example` to `.env.local` and fill in the two values
`supabase start` printed (API URL + anon key). Until you do this,
`src/lib/supabaseClient.ts` reports `isSupabaseConfigured = false` and the
entire real-auth layer (login, session, route guards) stays inert — the app
runs exactly as it did before Phase 2, on `src/services/mockApi.ts`. See
[authentication.md](./authentication.md) for what's real vs. still mock.

Once `.env.local` is in place, `npm run dev` and signing in at `/login` with
any seeded account (`docs/roles-and-permissions.md` has the full list,
password `zinmatt123` for all of them) exercises the real Supabase Auth
flow end to end, including account-status enforcement
(`naveen.singh@zinmatt.dev` is seeded suspended specifically to test this).

## What you can validate today, without Docker

Nothing executes without a running Postgres, but you can still:

- Read every migration — they're ordered, commented, and each one only
  depends on migrations before it.
- Read `seed.sql` for the exact fixture data (ids are fixed literals, not
  random, specifically so they're easy to reference here and in manual
  testing).
- Read the Edge Function source directly — `record-payment`, `convert-lead`,
  `create-lead`, `followups`, `auth-profile`, `notifications-dispatch`, and
  `invite-user` (Phase 2 — ties `public.create_invitation` to Supabase's
  real `auth.admin.inviteUserByEmail`) are real implementations, not stubs.

## What's still a stub

`razorpay-webhook` and `telephony-webhook` return `501 Not Implemented` with
an explanation, on purpose — see their `README.md` files for exactly what
they'll do once real provider credentials exist. Nothing in Phase 1 fakes a
payment or a phone call succeeding.
