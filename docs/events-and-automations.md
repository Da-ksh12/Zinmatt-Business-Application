# Events and Automations

No Make.com, Zapier, or n8n anywhere in this stack. Automation is our own
event log plus our own TypeScript (Edge Functions) reacting to it.

## The event log

`events.event_log` (migration 12) is a plain append-only table:

```
id | event_type | organization_id | payload (jsonb) | created_at | processed_at
```

`events.emit(event_type, payload, organization_id?)` is the only way a row
gets written. It does two things:

1. Inserts the row (durable — a worker that was down catches up by scanning
   `processed_at is null`).
2. `pg_notify('app_events', ...)` — for anything listening in real time.

## Events emitted today

| Event | Emitted by | Payload |
|---|---|---|
| `student.created` | `app.convert_lead_to_student()` | `student_id`, `lead_id`, `associate_id` |
| `lead.status_changed` | `app.convert_lead_to_student()` | `lead_id`, `from`, `to` |
| `payment.received` | `public.record_payment()` wrapper | `payment_id`, `student_course_id`, `amount` |
| `emi.due` | `app.sweep_installment_due_dates()` (pg_cron, hourly at :05) | `installment_id`, `payment_plan_id`, `amount`, `due_date` |
| `emi.overdue` | same sweep | same shape |
| `followup.overdue` | `app.sweep_followup_overdue()` (pg_cron, every 15 min; rewritten in migration 0052 to stop mutating status — fires once per follow-up via `overdue_notified`) | `followup_id`, `associate_id`, `lead_id`, `student_id` |
| `followup.created` / `.assigned` / `.started` / `.completed` / `.cancelled` / `.missed` / `.snoozed` / `.updated` / `.rescheduled` | `app.on_followup_change()` (Phase 5, migration 0051) | `followup_id`, `organization_id`, `lead_id`, `student_id`, `associate_id`, plus event-specific fields (`from`/`to` on assigned/status/rescheduled) |
| `next_action.changed` | same | `followup_id`, `organization_id`, `lead_id`, `student_id`, `associate_id` (ids only — never lead/student detail) |
| `enrollment.created` | `app.enroll_student()` (Phase 6, migration 0059) | `student_course_id`, `student_id`, `course_id`, `associate_id` |
| `student.created` / `lead.converted` | same | `student_id`, `lead_id`, `associate_id` |
| `payment.recorded` | same (an enrollment's initial payment) / `public.record_payment()` (a manual payment) | `payment_id`, `student_course_id`, `amount` |
| `payment.received` | `app.process_razorpay_webhook_event()` (webhook, service-role only) | `payment_id`, `associate_id`, `amount`, `reconciled: false` |
| `payment.updated` | `app.reconcile_payment()` | `payment_id`, `student_course_id`, `amount` |
| `lead.created` | `app.on_lead_change()` (Phase 3, migration 0033) | `lead_id`, `name`, `status`, `assigned_to` |
| `lead.status_changed` | same | `lead_id`, `from`, `to`, `assigned_to` |
| `lead.temperature_changed` | same | `lead_id`, `from`, `to`, `assigned_to` |
| `lead.assigned` | same | `lead_id`, `from`, `to` (both are user ids here, not statuses) |
| `lead.followup_scheduled` | same | `lead_id`, `next_follow_up_at`, `assigned_to` |
| `lead.converted` | same | `lead_id`, `converted_student_id`, `assigned_to` |
| `lead.import_completed` | `public.commit_lead_import()` | `import_id`, `created_rows`, `skipped_rows` |
| `webinar.created` / `webinar.updated` | `app.on_webinar_change()` (Phase 4, migration 0040) | `webinar_id`, (`title`/`status` on create) |
| `webinar.published` / `.started` / `.completed` / `.cancelled` / `.archived` | same | `webinar_id`, `from`, `to` |
| `webinar.starting` | `app.sweep_webinar_starting()` (pg_cron, every 5 min) | `webinar_id`, `title`, `starts_at` |
| `webinar.lead_added` | `app.on_registration_change()` | `webinar_id`, `lead_id` |
| `webinar.registration_updated` / `webinar.attendance_updated` | same | `webinar_id`, `lead_id`, `from`, `to`/`status` |
| `webinar.lead_removed` | `public.remove_lead_from_webinar()` | `webinar_id`, `lead_id` |
| `webinar.work_started` / `.work_paused` / `.work_ended` | `public.start/pause/end_webinar_work()` | `webinar_id`, `associate_id` |
| `payment_expectation.created` / `.updated` | `app.create_payment_expectation()` / `app.update_payment_expectation()` (Phase 7, migration 0065) | `payment_expectation_id`, `student_id`, `student_course_id`, `expected_amount`, `expected_date`, `associate_id` |
| `payment_expectation.overdue` | `app.sweep_followup_overdue()` (extended, migration 0067) — fires once per expectation, same `overdue_notified` idempotency flag as `followup.overdue` | `payment_expectation_id`, `student_id`, `associate_id`, `expected_amount` (nullable) |

Realtime-only (broadcast via `app.emit_payment_event()`/`app.emit_followup_event()`, not durable `events.event_log` rows — see "Realtime" below): `payment_expectation.created`/`.updated` are also broadcast alongside the durable emit above.

In-app `notifications` rows (not `events.event_log`) created directly by
Phase 7 RPCs/sweeps, since these have exactly one recipient (an associate)
rather than needing the general dispatch worker: a follow-up completing
with a linked expectation, an expectation going overdue
(`app.sweep_followup_overdue`), an expectation due tomorrow
(`app.sweep_payment_expectation_upcoming()`, pg_cron daily at 03:23 UTC), a
payment being recorded (`app.record_payment`), and the 27/28-day reminder
firing (`app.sweep_payment_reminders()`, pg_cron daily at 03:17 UTC — see
[payment-collection-engine.md](./payment-collection-engine.md) for the full
eligibility/idempotency rules). All in-app only; there is still no
WhatsApp/SMS automation anywhere in this stack —
`public.log_whatsapp_initiated()` records only that an associate opened
`wa.me/...` themselves, never a delivery confirmation.

Realtime-only (Phase 8, `app.emit_call_event()`, same
broadcast-not-durable-log shape as the payment/followup helpers):
`call.session.started`, `call.session.paused`, `call.session.completed` /
`.cancelled`, `call.started`, `call.updated`, `call.outcome.recorded`,
`call.queue.updated`, `call.followup.created` — emitted by
`public.start_call_session()`/`pause_call_session()`/`resume_call_session()`/
`end_call_session()`/`initiate_call()`/`save_call_outcome()`/the queue
management RPCs (migrations 0072/0073). No `audit_logs` entries for any of
these — every one is ordinary associate activity on their own leads, not a
privileged admin action (the same distinction Phase 6 drew for
`payment_link_assigned`). See
[calling-engine.md](./calling-engine.md) for the full workflow and the
explicit no-fake-telephony rules governing `calls.status`.

**Phase 9** adds a third notification path alongside the durable
`events.event_log` (still real, still never scheduled -- see
[notifications-and-communication.md](./notifications-and-communication.md)
for why this phase didn't change that) and the ad-hoc direct inserts above:
`app.create_notification()`, the one place a `notifications` row is now
created from for every *new* call site (LEAD_ASSIGNED, LEAD_IMPORTED,
FOLLOWUP_DUE, FOLLOWUP_OVERDUE, CALLBACK_DUE, WEBINAR_REMINDER,
CALL_SESSION_COMPLETED, ADMIN_WARNING, ...). It checks
`notification_preferences` (skipped for critical types), inserts the row,
and privately broadcasts `notification.created` to `user:{recipient_id}` --
never organization-wide, since a notification's body can name a specific
student/payment/lead. `src/hooks/useNotificationRealtime.ts` is the first
real Supabase Realtime *frontend* subscription in this codebase (every
prior phase used the refetch-after-mutation pattern instead), mounted once
in `AppShell` so it survives route navigation instead of resubscribing on
every page.

The brief's example list also included `webinar.created`, `webinar.starting`,
and `call.completed`. `webinar.created` is trivial to add the moment a
`webinars` write path needs to notify anyone (currently it doesn't — webinar
creation is an admin CRUD action with no downstream automation defined yet).
`webinar.starting` needs a scheduled sweep like the EMI/follow-up ones,
keyed off `scheduled_date`/`scheduled_time` — deferred until there's an
actual consumer (e.g. a WhatsApp reminder) to justify it. `call.completed`
belongs with the telephony integration (see `telephony-webhook/README.md`) —
emitting it before there's a real call record to attach it to would be
speculative.

## The consumer: `notifications-dispatch`

A real, working Edge Function (not a stub) —
[supabase/functions/notifications-dispatch/index.ts](../supabase/functions/notifications-dispatch/index.ts).
Each invocation:

1. Calls `public.claim_unprocessed_events(limit)`, a `service_role`-only RPC
   that atomically claims a batch (`FOR UPDATE SKIP LOCKED`, so two
   concurrent invocations never double-process the same row).
2. For each event it has a handler for, resolves who should be notified and
   inserts an `in_app` row into `notifications`.
3. Events it doesn't recognize are left alone (`processed_at` is already
   set by the claim step — "processed" means "looked at," not "necessarily
   acted on").

This function currently only fans out to the `in_app` channel. `email`/`sms`/
`whatsapp` channels exist in the `notification_channel` enum and
`notification_preferences` table, but actually sending one requires a
provider (SMTP/SendGrid, an SMS gateway, WhatsApp Business API) that doesn't
exist yet — see "What remains dependent on production Supabase" in the
Phase 1 summary. Wiring a channel in means adding a branch inside
`notifyUser()`/`notifyInstallmentOwner()`, not a new architecture.

## Running the dispatcher

It's designed to run on a schedule, not per-request. Two ways to do that
once this ships to a real Supabase project:

- `pg_cron` + `pg_net`: schedule a `select net.http_post(...)` calling the
  function's URL with the service-role key, the same way the SQL sweeps
  already run.
- An external scheduler (e.g. a GitHub Actions cron, or Supabase's own
  dashboard-configured cron for Edge Functions) hitting the URL directly.

Either way, the authorization check inside the function
(`Authorization: Bearer <service-role key>` only) means it can never be
triggered by a normal user session — only by whatever holds that key.

## Realtime (associate/admin/Android staying in sync)

Phase 3 is the first real consumer of this: every `lead.*` event above is
also broadcast live via `realtime.send()` to the `organization:{org_id}` and
`user:{assigned_to}` topics the Phase 2 Realtime Authorization policies
(migration 0023) already protect — see
[lead-management.md](./lead-management.md) for the exact trigger and why
the broadcast call is wrapped in its own exception handler.

Not yet wired into the frontend (out of scope for "don't touch the UI" in
this pass), but the schema is ready for it: Supabase Realtime broadcasts
Postgres changes on any `public` table, filtered by the same RLS policies
that already protect reads. Concretely, once the frontend integration phase
starts:

- Associate records a payment → `payments`/`student_courses` change →
  Realtime pushes it to anyone subscribed to that `student_course_id` →
  Admin's dashboard updates without a refresh.
- Admin changes an associate's `organization_members` row (e.g.
  deactivates them) → the associate's own session (subscribed to their own
  row, which RLS already permits) sees it immediately.

The rule to hold onto here: **subscribe to the same row-scoped queries RLS
already allows** (e.g. `students.eq(associate_id, me)`), not one big
unscoped channel that relies on the client to filter what it renders.
