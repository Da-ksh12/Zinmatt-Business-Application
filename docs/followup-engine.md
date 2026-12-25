# Follow-up Engine + Next Action System (Phase 5)

Phase 1 created a minimal `followups` table (id, lead/student target,
associate, reason, scheduled_at, priority, status, notes) so leads could
carry a "next contact" pointer. This phase turns that into the real
operational system the brief asks for: "who do I need to contact, why, when,
and what should I do next?" — a controlled type/status/outcome model, a
centralized Next Action Engine (one computation, not one per screen), full
lifecycle RPCs (create/update/reschedule/snooze/start/cancel/complete),
outcome-driven next-follow-up creation with real duplicate prevention, bulk
ops, realtime, and backend-driven scheduling via pg_cron — while explicitly
**not** building real payment/EMI logic (that's Phase 7; this phase only adds
the `PAYMENT_REMINDER`/`EMI_COLLECTION` follow-up types so Phase 7 has
somewhere to plug in).

## Data model: extending, not duplicating

`followups` (migration 0009) already had `id, organization_id, lead_id,
student_id, associate_id, reason, notes, scheduled_at, priority, status,
created_by, created_at, updated_at` plus the target check constraint. Field
names kept as-is rather than renamed to match the brief's vocabulary:

| brief field | existing column |
|---|---|
| title | `reason` |
| assigned_to | `associate_id` |
| (completion notes) | `notes` |

Migration 0046 adds `type, description, due_at, completed_by, outcome,
source, source_entity_id, started_at, snoozed_at, snoozed_by, snooze_count,
cancelled_at, cancelled_by, cancel_reason, missed_at, overdue_notified,
assigned_by, assigned_at`. `due_at` is nullable — null means "due_at =
scheduled_at" (see `app.followup_due_at()`), so a plain follow-up with no
separate deadline doesn't need two identical timestamps.

Two new reference tables, both data-driven rather than a single giant enum:

- `followup_status_transitions` — the permitted state graph (below),
  enforced by a `before update of status` trigger, same shape as
  `lead_status_transitions`/`webinar_status_transitions`.
- `followup_outcomes` — a fixed `(type, code, label)` set per follow-up type
  (call outcomes vs. payment outcomes vs. webinar outcomes are genuinely
  different value sets), enforced by a `before insert or update of outcome`
  trigger. Adding a new type's outcomes is a data change, not a migration to
  an enum.

## Status lifecycle

```
PENDING ──────┬──→ IN_PROGRESS ──┬──→ COMPLETED
              │                  ├──→ CANCELLED
              ├──→ COMPLETED     ├──→ SNOOZED
              ├──→ CANCELLED     └──→ PENDING
              ├──→ SNOOZED ──────┬──→ PENDING
              └──→ MISSED        ├──→ CANCELLED
                                 └──→ COMPLETED
MISSED ───────┬──→ PENDING
              ├──→ CANCELLED
              └──→ COMPLETED
```

`COMPLETED` and `CANCELLED` are terminal — nothing transitions out of them
(enforced by `followup_status_transitions` simply having no rows starting
from either). `OVERDUE` still exists in the `followup_status` enum (added in
migration 0001, before this phase) but **this phase deliberately stops
writing it as a stored status** — see the next section.

## Overdue is derived, missed is real

The brief draws a hard line between two ideas that look similar:

- **Overdue** is not a status. A follow-up is overdue when it's still
  `PENDING`/`IN_PROGRESS` and its due time has passed — this is computed on
  read (`search_followups`'s `is_overdue` field and `p_bucket = 'overdue'`;
  `get_followup_work_summary`'s `overdue_count`), never written to the row.
  `app.sweep_followup_overdue()` (migration 0016, rewritten in 0052) no
  longer sets `status = 'overdue'`; it only flips `overdue_notified` once per
  row and emits `followup.overdue`/`FOLLOWUP_OVERDUE`, so the notification
  fires exactly once without ever corrupting the underlying status.
- **Missed** is a real, deliberate, terminal transition: after a
  configurable grace period past due (`app.followup_missed_grace_hours()`,
  backed by a `system_settings` row so it can be tuned per-organization),
  `app.sweep_followup_missed()` (migration 0052) moves a still-open
  follow-up to `MISSED`. This is a genuine state change — it goes through
  the same guard trigger and centralized activity/realtime trigger as any
  other transition, it's just driven by a cron sweep instead of a user
  action.

Both sweeps run via `pg_cron` (`sweep-followup-overdue` every 15 minutes,
`sweep-followup-missed` every 30), so this works even with every associate
logged out — the backend, not the browser, is the source of truth.

## The Next Action Engine

One computation per entity type, used everywhere a next action is shown —
not one ad hoc heuristic per screen:

- `app.compute_lead_next_action(lead_id, lead_status)` — supersedes Phase
  3's `app.lead_next_action(status, next_follow_up_at)`, which only looked
  at a denormalized timestamp. This version looks at the real, authoritative
  source: the soonest active (`pending`/`in_progress`/`snoozed`) follow-up
  row for the lead.
- `app.compute_student_next_action(student_id)` — same active-follow-up
  logic, plus a read (not a write) of Phase 1's `installments` table for any
  `due`/`overdue` row. No new payment logic — Phase 7's job.

Decision order (both functions):

1. Terminal lead status (`converted`/`not_interested`/`lost`) → `NO_ACTION`.
2. An active follow-up that's already due → an action typed by *that
   follow-up's type* (`payment_reminder` → `SEND_PAYMENT_REMINDER`,
   `emi_collection` → `COLLECT_PAYMENT`, `webinar_reminder` →
   `ATTEND_WEBINAR`, `webinar_followup` → `WEBINAR_FOLLOWUP`, else `CALL`).
3. An active follow-up that isn't due yet → `WAIT`.
4. Otherwise, derived from the lead's own CRM status (`payment_pending` →
   `COLLECT_PAYMENT`, `webinar_assigned` → `ATTEND_WEBINAR`, `new`/
   `community_joined`/`no_answer`/`wrong_number` → `CALL`, `contacted`/
   `webinar_attended`/`interested` → `FOLLOW_UP`, else `WAIT`).

`public.search_leads()` and the two profile-page RPCs
(`get_lead_next_action`/`get_student_next_action`) all call these functions
— there is exactly one place this logic lives. The frontend's Lead Profile
page used to compute its own version of this client-side from a fetched
follow-up list (`computeNextAction()` in `LeadProfile.tsx`); it now calls
`get_lead_next_action()` and only falls back to that local computation when
Supabase isn't configured (the disconnected demo).

## Lifecycle RPCs

All `security definer`, each re-implementing the equivalent RLS-authorization
check explicitly rather than relying on the security-definer bypass alone
(same pattern as every Phase 3/4 RPC):

- `create_followup(lead_id?, student_id?, type, title, description,
  scheduled_at, due_at?, priority, assigned_to?)` — validates a target
  exists and is reachable, `scheduled_at`/title are required, defaults the
  assignee to the target's own owner, blocks assigning to someone else
  without `followups.assign` or admin+.
- `update_followup`, `reschedule_followup` (never delete+recreate — updates
  the same row; also clears a stale `missed`/`overdue` status back to
  `pending`), `snooze_followup` (validates a future time), `start_followup`,
  `cancel_followup` (records a reason).
- `complete_followup(id, outcome, notes?, create_next?, next_type?,
  next_scheduled_at?, next_title?)` — the outcome must be valid for the
  follow-up's type (`guard_followup_outcome`); if `create_next` is true and a
  next time is given, checks for an already-active follow-up on the same
  lead/student first and skips creating a duplicate if one exists. This
  two-step design (`suggest_next_followup()` proposes, `complete_followup`'s
  `create_next` flag is the associate's actual confirmed choice) is
  deliberate: **a suggested next follow-up is never created silently.**
- `bulk_assign_followups`, `bulk_reschedule_followups`,
  `bulk_cancel_followups` — each returns `{success_count, failure_count,
  skipped_count, errors}`. There is **no bulk-complete** — completing carries
  an outcome and can trigger next-action confirmation, which isn't something
  to do unattended across a multi-select.

## Search, buckets, and "today"

`public.search_followups()` is the one query the Follow-ups workspace, Lead
Profile's history, and the Webinar lead workspace all use — filtered by
query/status/priority/type/assignee/lead/student/webinar, bucketed
(`today`/`upcoming`/`overdue`/`completed`/`cancelled`), sorted, paginated.
"Today" is computed via `app.ist_day_start()` — a UTC instant marking the
start of the *Asia/Kolkata* calendar day containing `now()` — so storage
stays UTC timestamptz throughout while bucket boundaries are correct for
users physically in India, without hardcoding a UTC offset into any stored
timestamp. `get_followup_work_summary()` gives the Associate Dashboard/Today's
Work tiles their counts from the same bucket logic in one cheap query.

## Realtime + activity

One centralized `after insert or update` trigger
(`app.on_followup_change()`, mirroring `app.on_lead_change`/
`app.on_webinar_change`) owns event emission uniformly, so every write path
— the RPCs above, a bulk operation's direct UPDATE, or a sweep — is covered
without each one needing to remember to emit:

- `followup.created`, `followup.assigned` (+ `FOLLOWUP_REASSIGNED` activity),
  `followup.started`/`completed`/`cancelled`/`missed`/`snoozed`/`updated`
  (status-keyed), `followup.rescheduled`, and `followup.overdue` (from the
  overdue sweep specifically, since it changes `overdue_notified` rather
  than status/scheduled_at).
- `next_action.changed` — a lightweight, ids-only event fired whenever
  status or scheduled_at changes, signaling "this lead/student's next action
  may be stale" without broadcasting any lead/student detail.
- Broadcast to `organization:{org_id}` (anyone with org-wide visibility) and
  `user:{associate_id}` (the owning associate specifically) — never a global
  channel.
- `activity_logs` rows for FOLLOWUP_CREATED/REASSIGNED/RESCHEDULED/SNOOZED/
  COMPLETED/CANCELLED/MISSED, reusing the existing activity architecture
  (`entity_type = 'follow_up'`).

## Permissions

`followups.assign` (migration 0052) gates reassigning a follow-up to someone
other than yourself — granted to `super_admin`/`admin`/`franchise`/
`sub_franchise`, matching the existing `leads.assign`/
`webinars.assign_leads` pattern. Everything else (create/update/reschedule/
snooze/start/cancel/complete on your own follow-ups) is gated by ownership
(`associate_id = app.current_user_id()`) or admin+, checked explicitly inside
each RPC.

## Frontend

`src/services/followups/followupService.ts` mirrors `leadService.ts`/
`webinarService.ts` — real RPC calls behind `isSupabaseConfigured`.
`mockApi.ts`'s `listFollowUps`/`addFollowUp`/`completeFollowUp` (+ new
`startFollowUp`/`rescheduleFollowUp`/`snoozeFollowUp`/`cancelFollowUp`) now
branch the same way every other domain does. `ScheduleFollowUpModal` gained a
`type` field; `FollowUpRow` gained a real action sheet (start/snooze ×
3 presets + custom/reschedule/cancel) instead of only "complete";
`CompleteFollowUpModal` is the outcome picker + confirmed-next-follow-up UX;
`FollowUps.tsx` gained search, a filter sheet (priority/type — mirroring
`LeadFilterModal`'s pattern, not a horizontal slider), bulk-select
(assign/reschedule/cancel, never bulk-complete), and now renders in both
portals (`/app/follow-ups` and `/admin/follow-ups`, admin seeing every
associate's follow-ups and gaining the bulk-assign control), the same way
Phase 4 reused `Webinars.tsx` across both. Dashboard's existing Today's Work
tiles and agenda already read through `mockApi.listFollowUps`'s buckets, so
they now reflect the real backend without needing their own rework.

## Local dev seed data

`supabase/seed.sql` has 53 follow-ups spanning every bucket, priority, type,
and status, across all four seed associates, connected to the Phase 3 leads
and Phase 1 students — **local only**, never applied to production (`db
push` never runs `seed.sql`).
