# Calling Engine + Auto-Dialer Workspace (Phase 8)

Phase 1 already built the schema for this (`call_lists`, `call_queue`,
`calls`, `call_attempts`, migration 0005) and Phase 3 added
`bulk_add_to_call_queue` (migration 0031) -- neither had ever been wired to
a working RPC surface or a real UI. This phase extends that schema (one new
table, `call_sessions`) rather than duplicating it, and builds the queue/
session lifecycle, native call initiation, and the outcome workflow on top.

**No telephony provider has been selected.** Everything here works without
one: a "call" is the browser opening `tel:`, and the one thing this app can
actually verify is that it did that -- never that the call rang, connected,
or how long it lasted.

## Data model: one new table, three extended

| Table | What Phase 8 adds |
|---|---|
| `call_sessions` (new) | One associate's dialer run: `status` (`active`/`paused`/`completed`/`cancelled`), `started_at`/`ended_at`, `total_queued`/`total_completed`/`total_skipped`. |
| `call_queue` | `organization_id` (RLS scoping), `session_id` (nullable -- queued but not yet attached to a run), `skipped_at`/`removed_at` (SKIPPED and REMOVED are now real, timestamped, distinct terminal states, matching `completed_at`'s existing shape). `removed` added to `call_queue_status`. |
| `calls` | Repurposed from an empty "future telephony CDR" table into the brief's CALL entity: `organization_id`, `associate_id`, `lead_id`, `session_id`, `queue_item_id`, `status` (`call_status`: `initiated`/`ringing`/`connected`/`ended`/`failed`/`no_answer`/`cancelled`), `outcome`, `notes`, `recording_provider_id` (alongside the existing `recording_url`). |
| `call_attempts` | `organization_id` only, for RLS scoping -- the row shape (one row per business-level attempt, outcome required, never overwritten) was already correct. |

## Calling architecture: one provider seam

```ts
interface CallingProvider {
  initiateCall(phoneNumber): { initiated: boolean }
  getCallStatus(): CallStatus | null   // null when nothing can actually be verified
  endCall(): void
}
```

`NativeDeviceProvider` (`src/services/calling/callingProvider.ts`) is the
only implementation: it opens `tel:` and reports nothing beyond that --
`getCallStatus()` always returns `null` (there is no signal to report), and
`endCall()` is a no-op (there is nothing to command-terminate once the OS
dialer takes over). A `FutureTelephonyProvider` is sketched in a comment
only -- not implemented, not chosen, per the brief's explicit instruction.
The workspace and every RPC talk to `CallingProvider`, never to `tel:`
directly, so swapping in a real provider later never touches the queue,
session, or outcome code.

## The workflow, end to end

```
Leads page: select leads -> "Add to Dialer"
  -> public.bulk_add_to_call_queue(lead_ids)              (explicit selection)
  -> public.bulk_add_filtered_leads_to_call_queue(filters) ("select all filtered", capped at 500, set-based)
     -- queued with session_id = null, or attached directly if a session is
        already open (app.current_call_session_id) -- Add to Dialer and the
        workspace's own "Add Lead" are the same underlying mechanism.

Calling workspace opens -> public.get_current_call_session()
  -> "Start Calling" -> public.start_call_session()
     -- idempotent: returns the existing open session if one exists,
        otherwise creates one and attaches every currently-unattached
        queued lead to it (this is where "18 total" comes from).

CALL -> public.initiate_call(lead_id, session_id, queue_item_id)
     -- inserts a `calls` row, status = 'initiated'. NativeDeviceProvider
        opens tel: in parallel. Queue item flips to in_progress.

Associate returns, taps outcome -> public.save_call_outcome(...)
     1. calls.status = 'ended' (an explicit associate action, never a timer)
     2. call_attempts row inserted (outcome required, never overwritten)
     3. leads.call_attempts++, last_contact_at = now()
     4. app.apply_call_outcome_to_lead_status() -- best-effort, see below
     5. optional, deduplicated follow-up (only if explicitly requested with a date)
     6. call_queue item -> completed, call_sessions counters updated
     7. session auto-completes once nothing pending/in_progress remains
     8. activity_logs + realtime
     9. returns the next queue snapshot directly -- no extra round trip
```

`public.initiate_call`/`public.save_call_outcome` also work with
`session_id`/`queue_item_id` both `null` -- that is Lead Profile's
standalone **Call Now** (brief section 4): the lead becomes the current
call without a queue existing at all.

## Outcome -> lead status: two-hop through 'contacted', best-effort

The Phase 3 lead state machine (migration 0028) is reused exactly, never
duplicated. Its transition graph only allows `interested`/`follow_up`/
`no_answer`/`wrong_number`/`not_interested` **from `contacted`** (among
others) -- but a lead being called for the first time is very often still
`new`, and `new -> interested` isn't a valid direct hop. Since placing a
call **is** contact happening, `app.apply_call_outcome_to_lead_status`
tries the direct transition first, then falls back to hopping through
`contacted` in the same transaction, and if neither is valid (e.g. the lead
is already `lost`), leaves the status untouched. This is always best-effort
and never aborts the call/outcome being recorded -- that remains the real
source of truth regardless of whether the denormalized `leads.status`
convenience field could follow. `'converted'` is deliberately never in this
map: selecting it in the outcome form only ever returns
`proceed_to_enrollment: true`, prompting the frontend to open the existing,
explicit enrollment flow -- it never touches `leads.status` and never
creates a student (brief section 7/29, verified live against production:
see "A real bug found" below for the unrelated fix this phase also
required, and the live acceptance test that specifically re-confirmed no
auto-conversion).

## No fake telephony, anywhere

- `calls.status` only ever reaches `initiated` (an explicit action) or
  `ended` (an explicit associate confirmation) in this phase. `ringing`/
  `connected`/`failed`/`no_answer` (the call-level status, distinct from the
  call_attempts *outcome* `no_answer`) are reserved for a future provider
  that can actually report them -- nothing sets them today.
- `duration_seconds` and `recording_url`/`recording_provider_id` stay `null`
  for every call this phase can create. The UI shows "Duration unavailable"
  rather than a fabricated number.
- The queue/session model, RLS, and RPC authorization are fully real and
  production-ready independent of any provider decision -- only the actual
  telephony signal is missing, honestly.

## Realtime + activity + audit

`app.emit_call_event()` mirrors `emit_payment_event`/`emit_followup_event`
exactly (wrapped in `exception when others`, broadcasts to
`organization:{org_id}` and `user:{associate_id}`): `call.session.started`,
`call.session.paused`, `call.session.completed`/`.cancelled`, `call.started`,
`call.updated`, `call.outcome.recorded`, `call.queue.updated`,
`call.followup.created`. `activity_logs` gains `call_initiated`,
`call_completed`, `call_skipped`, `call_removed_from_queue` -- all
entity_type `lead`, visible in the Lead Profile timeline alongside every
other activity type. No `audit_logs` entries: every action here is ordinary
associate business activity on their own leads, not a privileged
admin/security action (the same distinction Phase 6 drew for
`payment_link_assigned` vs. `enrollment_created`).

## Security

Every table (`call_sessions`, `call_queue`, `calls`, `call_attempts`) now
carries `organization_id` and is scoped by `organization_id = current &&
(own row or can_access_org_unit(null, organization_id))` -- the same
predicate `payments_select` already used. Every RPC re-derives authorization
from `app.can_write_lead`/an explicit session-ownership check, never trusts
a `lead_id`/`session_id`/`queue_item_id` sent from the frontend without
re-verifying it server-side (brief section 26) -- verified live: a
different-organization admin sees nothing, a different associate cannot
pause another associate's session, an unauthorized lead is silently skipped
(not queued) by the bulk-add RPCs.

## A real, pre-existing bug found while testing this phase (and a false start fixing it)

Testing `public.get_current_call_session()` against production with a
genuinely simulated authenticated session -- and separately, with a real
password-grant access token against the actual REST endpoint -- surfaced
`permission denied for schema app`. This was not new: the identical failure
reproduces today on `public.search_leads`, `public.get_lead_next_action`,
`public.get_student_next_action`, and `public.get_followup_work_summary`,
none of which this phase touched. Root cause: those functions (and several
`app.*` helpers they call by qualified name -- `compute_lead_next_action`,
`compute_student_next_action`, `compute_payment_status`,
`resolve_commission_rule`, `followup_due_at`, `ist_day_start`, ...) are
plain `language sql`/`plpgsql`, **not** `security definer`. Referencing a
schema-qualified name from a non-definer function is parsed and resolved
under the *real calling role*, which needs `USAGE` on schema `app` to do
that -- and `authenticated` never had it (only individual, curated `EXECUTE`
grants on specific functions, which is a *different* privilege and doesn't
substitute for schema `USAGE`).

The first fix attempted (migration 0075) added `security definer` to the
*referenced* helpers. An isolated repro proved this doesn't work for this
failure mode -- the parse error happens while compiling the *outer*,
still-invoker function's own body, regardless of the inner function's
security mode. Worse, doing this for `compute_lead_next_action`/
`compute_student_next_action`/`compute_payment_status`/
`resolve_commission_rule` would have been an actual regression: each of
these queries a table (`followups`/`installments`/`payment_expectations`/
`commission_rules`) filtered only by a caller-supplied id, with no
authorization check of its own -- they had always relied on RLS to scope
what the real caller could see. Making them security definer would have run
those reads as the function owner, bypassing that scoping and letting any
authenticated user read another organization's lead/student/commission
data by id. Migration 0076 reverts every one of those bodies to its
original definition and applies the actual, safe fix instead: `grant usage
on schema app to authenticated`. This grants nothing new by itself --
every function's individual `EXECUTE` grant (already curated, already the
real access-control boundary) is what determines what's actually callable;
`USAGE` only allows the *reference* to resolve. Verified directly against
production, isolated from every other change, before and after: `search_leads`,
`get_followup_work_summary`, and this phase's own
`get_current_call_session`/`get_call_metrics`/`get_admin_call_analytics` all
work correctly via a real REST call with a genuine authenticated session,
both before and after confirming RLS scoping was never affected.

## What's a disclosed limitation, not a bug

- No interactive/browser verification of `tel:` behavior itself was
  possible in this environment (a real device/OS dialer isn't something a
  headless check can exercise) -- confirmed via TypeScript compilation,
  production build, and live RPC verification against real Postgres
  instead, the same substitute this project has used since Phase 5 for
  anything Docker/pgTAP-execution can't cover directly.
- `save_call_outcome` has no request-level idempotency key; calling it
  twice with the same `call_id` intentionally creates two `call_attempts`
  rows if the queue item is still open (a second, real attempt), and is
  explicitly rejected once the queue item is already completed
  (`QUEUE_ITEM_ALREADY_PROCESSED`) -- but a raw network retry of the exact
  same request while the item is still open isn't separately deduplicated.
  The frontend disables the Save/Save & Next button once clicked as the
  practical guard, matching how every other mutating RPC in this app
  (e.g. `record_payment`) already relies on frontend-side guarding rather
  than a server idempotency token.
