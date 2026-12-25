# Webinar Management + Associate Workflow Engine (Phase 4)

Phase 1 built `webinars`/`webinar_registrations`/`webinar_attendance`. This
phase makes the whole admin-configures / associate-executes workflow real:
the full webinar lifecycle, a proper registration relationship (not just
`leads.webinar_id`), a "select a webinar and work it" concept that didn't
exist before, real analytics, and realtime — while keeping the one rule the
brief states permanently: **webinar configuration belongs to Admin; webinar
execution belongs to Associates.**

## Data model: what's new vs. what already existed

`webinars` (migration 0004) already had `title, topic, description, status,
mode, platform, batch, scheduled_date, scheduled_time, capacity,
cover_image_url, live_link, recording_url`. Migration 0036 adds `end_time,
timezone, published_at` (genuinely new) and keeps the brief's
`start_time`/`meeting_url`/`batch_number` under their existing names
(`scheduled_time`/`live_link`/`batch`). `registration_count` /
`attendance_count` / `interested_count` / `conversion_count` / `revenue` are
**not stored columns** — the brief is explicit ("prefer deriving... unless a
clear performance reason") — they're computed live by
`public.get_webinar_analytics()` (migration 0041) from real
`webinar_registrations`/`leads`/`payments` rows every time, so they can never
drift from reality.

`webinar_registrations` (already existed) gets `assigned_by, assigned_at,
attended_at, notes, updated_at` (migration 0036). Its existing `unique
(webinar_id, lead_id)` constraint already prevented duplicate registrations
from Phase 1 — nothing to add there.

Genuinely new tables: `webinar_work_sessions` + `associate_current_webinar`
(migration 0038, "select a webinar" / "start working"), plus the two
transition-graph tables (migrations 0037/0039).

## Webinar lifecycle

```
DRAFT ──────────────┬──→ CANCELLED
  │                  │
  ▼                  │
PUBLISHED ───────────┤
  │                  │
  ▼                  │
LIVE                 │
  │                  │
  ▼                  │
COMPLETED            │
  │                  │
  ▼                  ▼
ARCHIVED ◄──── (from CANCELLED too)
```

Enforced the same way as Phase 3's lead status machine:
`webinar_status_transitions` (data, not a hardcoded CASE) +
`app.guard_webinar_status_transition()`. Only `public.publish_webinar() /
start_webinar() / complete_webinar() / cancel_webinar() / archive_webinar()`
(migration 0037) ever change status, and every one explicitly requires
`app.is_admin_or_above()` — an associate's direct-table `UPDATE webinars SET
status = ...` is blocked by RLS before the trigger even runs (0 rows
matched, not an error). `'upcoming'` is a legacy value nothing writes
anymore (Phase 1's 4 seeded webinars were migrated to `'published'`).

Draft webinars are **invisible to non-admin roles** (`webinars_select`,
migration 0042, tightened from "any org member" to "admin+, or status <>
draft") — "becomes available to Associates" (brief, section 1) means
exactly that.

## Registration vs. lead status — kept independent, on purpose

A `webinar_registrations.status` (`invited → registered → confirmed →
attended`, or `→ no_show`, or `→ cancelled`) describes this lead's state
*within this one webinar*. A lead's own `leads.status` (Phase 3's 13-value
CRM lifecycle) is a completely separate concept and **nothing in this phase
changes one because of the other** — proven directly in
`006_webinar_management.test.sql` (cancelling a registration leaves the
lead's CRM status untouched). The one deliberate exception:
`add_lead_to_webinar()` sets `leads.webinar_id` (see below) and flips a
brand new lead's status from `new` → `webinar_assigned` once, mirroring
Phase 3's `bulk_assign_webinar` — after that, the two are independent.

`registration_status_transitions` (migration 0039) is the same data-driven
guard pattern again: `invited→registered/cancelled`,
`registered→confirmed/attended/no_show/cancelled`,
`confirmed→attended/no_show/cancelled`, `no_show→registered/cancelled`,
`cancelled→registered` (re-registration is allowed). `attended_at` is set
automatically the moment status becomes `attended`.

## `leads.webinar_id`: fast path, not the source of truth

Section 12 is explicit that `leads.webinar_id` alone isn't enough — a lead
can attend multiple webinars over time, and `webinar_registrations` is the
real, multi-webinar-safe history. `leads.webinar_id` is kept as exactly what
`leads.assigned_to` already is relative to `lead_assignments` (Phase 1): a
denormalized "current/most recent" pointer, updated by
`add_lead_to_webinar()` purely so the existing Phase 3 lead-filter-by-webinar
(`search_leads(p_webinar_id)`) keeps working without every caller needing to
know about the join table. It is never treated as authoritative history.

## Registration, duplicates, capacity

`public.add_lead_to_webinar()` (migration 0039) re-activates a previously
`cancelled` registration instead of erroring, reports a genuinely still-open
registration back as `{duplicate: true}` (never a second row — the unique
index is the backstop for races), and rejects a new registration outright
with `WEBINAR_FULL` once `count(status <> 'cancelled') >= capacity`. Nothing
silently accepts a registration past capacity. `public.remove_lead_from_webinar()`
only ever cancels the registration — the lead and its full registration
history are preserved, never deleted (proven in the test file).

## "Select a webinar" / "Start Working" / "Resume Working"

`associate_current_webinar` (one row per associate, `webinar_id` nullable)
is the working *context* — explicitly not a column on `profiles`, per the
brief. `webinar_work_sessions` is the real operational record: `started_at /
last_activity_at / ended_at / status (active/paused/ended)`, one open
(non-ended) session per (associate, webinar) enforced by a partial unique
index. `public.start_webinar_work()` reuses an existing open session instead
of creating a second one — that's what makes "Resume Working" real rather
than cosmetic: the frontend checks for an existing session
(`getMyCurrentWebinarWork`) and shows "Resume" instead of "Start" when one
exists. **This is operational state, not an hours-worked metric** — nothing
here fabricates a "time spent" number from session duration.

"Worked" (section 32) is defined as `last_contact_at is not null or
call_attempts > 0` on the lead — a real activity signal, never "the
associate merely opened the lead's profile."

## Analytics — every number is a live query

`public.get_webinar_analytics()` (migration 0041) returns, in one call: org-wide
stats (registered/attended/no-show/interested/follow-up/converted/contacted,
with explicit denominators — `attendance_rate = attended / registered`,
`conversion_rate = converted / registered`, both `0` not `NaN` when
registered is `0`), revenue (joined through `payments` →
`student_courses` → `students.source_lead_id` → this webinar's
registrations), the full per-associate distribution (admin's "associate →
lead distribution → progress"), and the calling associate's own
`my_workload`. Nothing here is a stored, driftable number — seed data proves
this by construction (Phase 4's seed registrations are the actual rows the
stats are computed from, not separately hand-typed totals).

## Realtime + activity + notifications

Same centralized-trigger shape as Phase 3's `app.on_lead_change`:
`app.on_webinar_change()` and `app.on_registration_change()`
(migration 0040) own realtime broadcast + the durable event log uniformly,
regardless of which RPC (or a future admin bulk tool) caused the change;
the lifecycle RPCs (0037/0039) still write their own nicer, action-specific
`activity_logs` messages, so both exist without duplicating the same event
type twice. `realtime.send()` is wrapped exactly like Phase 3's
`emit_lead_event` — unverified against a live instance here, so a broadcast
failure can never break the underlying mutation.

Events: `webinar.created/updated/published/started/completed/cancelled/archived`,
`webinar.lead_added/lead_removed/lead_assigned`(via `assign_webinar_leads`'s
activity log — not yet a dedicated realtime event, see below)`,
`webinar.registration_updated/attendance_updated`,
`webinar.work_started/work_paused/work_ended`, and `webinar.starting` (a
real `pg_cron` sweep, migration 0043, firing once per webinar 30 minutes
before it starts — `starting_notified` is the dedup flag, the same role a
status transition plays in the installment/follow-up sweeps).

`notifications-dispatch` (migration untouched, function updated) now turns
`webinar.published` into `NEW_WEBINAR_AVAILABLE` for every associate in the
org, `webinar.starting` into `WEBINAR_STARTING`, `webinar.updated`/
`webinar.cancelled` into `WEBINAR_UPDATED`/`WEBINAR_CANCELLED` for
associates with a lead actually registered in that webinar, and
`webinar.lead_added` into `LEAD_ASSIGNED_TO_WEBINAR` for the lead's owner —
real in-app notification rows today, ready for a later phase to add
email/SMS/WhatsApp channels onto the same event types without a new
architecture.

## Permissions

New keys (migration 0042): `webinars.publish/cancel/archive/assign_leads/
view_analytics/manage_associates` (admin+, explicit rows — same "no hidden
bypass" reasoning as every other permission in this schema) plus
`webinars.work/add_leads/view_assigned_leads/update_lead_activity`
(associate). `webinars.view/create/update/delete` already existed from
Phase 2. Franchise/sub_franchise get `view_analytics` + `assign_leads` (they
oversee subordinate associates' work) but not create/publish/cancel/archive
— those stay behind `app.is_admin_or_above()` regardless of any permission
grant, matching the brief's "ONLY ADMIN CAN CREATE WEBINARS" as a role-level
rule, not just a permission-level one.

## Frontend: what's connected, what's a disclosed boundary

`src/services/webinars/webinarService.ts` mirrors Phase 3's
`leadService.ts` exactly (real Supabase calls, `isSupabaseConfigured`
branching in `mockApi.ts`). Connected: webinar list (real search, admin sees
drafts + Create button, associates don't), webinar detail/workspace (real
analytics, admin lifecycle buttons gated by current status, associate
Start/Resume Working, add an existing lead via inline search, create a new
lead scoped to the webinar via the existing `AddLeadModal`), associate
distribution (admin), my-progress (associate).

**Disclosed, not done this phase**: "Import Leads" from inside a webinar
workspace still runs Phase 3's general import (creates leads, doesn't
auto-register them into the current webinar) — wiring that last step needs
`commit_lead_import` to hand back created lead ids, which it doesn't today;
noted as a small, contained follow-up rather than a second import system.
Bulk-select-and-add-multiple-existing-leads in the workspace UI uses the
same one-at-a-time `addLeadToWebinar` call per click today, even though
`bulk_add_leads_to_webinar` (real, tested) exists — the backend is ready for
a bulk-select UI whenever that's prioritized. The mock/disconnected demo's
webinars start as `draft` (matching the real lifecycle) with lightweight
support for viewing; publish/cancel/archive/work-session actions require a
connected Supabase project (they surface a clear "Requires a connected
Supabase project" toast otherwise, never a silent no-op).
