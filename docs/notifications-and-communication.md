# Notifications + Communication Center (Phase 9)

Phase 1 already built `notifications` and `notification_preferences`
(migration 0011) plus an `events.event_log` + `notifications-dispatch` Edge
Function path -- this phase extends the tables (never duplicates them) and
continues the pattern Phases 5-8 actually used in practice: inserting a
`notifications` row directly from the RPC/sweep that knows the single
recipient, rather than the unscheduled dispatch-worker path (see "Two
notification mechanisms" below).

## Data model: extended, not duplicated

| Table | What Phase 9 adds |
|---|---|
| `notifications` | `priority` (`notification_priority`: low/normal/high/urgent), `action_url`, `expires_at`; a partial index on `(user_id) where read_at is null` for the unread count. |
| `notification_preferences` | Unchanged shape (`user_id, event_type, channel, enabled`) -- `event_type` is now used to hold a **category** key (`leads`/`followups`/`payments`/`webinars`/`calls`/`students`), not an exact type string. It was never actually written to before this phase (confirmed empty in production), so this is a repurposing, not a breaking change. |
| `push_subscriptions` (new) | Web Push subscription storage -- `endpoint`/`p256dh`/`auth`/`user_agent`. |
| `message_templates` (new) | Org-owned, admin-managed WhatsApp/copy text with a `key`, `body` (`{variable}` placeholders), and a `variables` whitelist. |
| `associate_warnings` (new) | Real storage for what was, before this phase, a frontend-only concept (`src/services/mockApi.ts`'s `setAssociateStatus('warned', ...)` only ever touched an in-memory mock array -- confirmed via code search, there was no real table anywhere). |

## Two notification mechanisms (and why this phase doesn't unify them)

This schema actually has two independent paths to "an in-app notification
exists":

1. **`events.emit()` → `events.event_log` → `notifications-dispatch`
   (Edge Function).** Real, working code (confirmed by reading it), but
   **nothing schedules it** -- no `cron.schedule`/`pg_net` call invokes it
   anywhere in this repo. Rows just accumulate with `processed_at is null`.
2. **Direct insert.** An RPC or sweep that already knows the single
   recipient just inserts into `notifications` itself. This is what Phases
   5-8 actually used (`app.record_payment`, `app.sweep_payment_reminders`,
   `app.sweep_followup_overdue`'s payment-linked branch, ...), and what this
   phase's `app.create_notification()` centralizes for every new call site.

This phase does not newly schedule path 1 or migrate it onto path 2. Both
are left exactly as found: path 1 stays a real, honest, currently-dormant
piece (worth deleting or finally scheduling in a later cleanup, but that's a
judgment call beyond this phase's scope); path 2 is what every notification
in this phase actually goes through.

## `app.create_notification()`: the one place a notification is born

```sql
app.create_notification(
  organization_id, recipient_id, type, title, body?,
  entity_type?, entity_id?, priority default 'normal', action_url?, expires_at?
) returns uuid  -- or null if silently suppressed
```

Every call: (1) checks `notification_preferences` for that recipient's
category -- skipped entirely for **critical** types (`ADMIN_WARNING`,
`ADMIN_MESSAGE`, via `app.is_notification_critical`), which always reach the
user regardless of their own preference (brief section 7's explicit
requirement); (2) inserts the row; (3) broadcasts privately to
`user:{recipient_id}` (never organization-wide -- brief section 4/28: a
notification's content can name a specific student/payment/lead, so it is
never broadcast anywhere the intended recipient isn't the only listener),
wrapped in `exception when others` so a realtime hiccup never blocks the
insert or the caller's own business operation (brief section 31 --
verified: this mirrors `emit_payment_event`/`emit_followup_event`/
`emit_call_event`'s exact defensive shape).

Existing direct-insert call sites from Phases 6-8 (`payment.recorded`,
`payment_expectation.overdue`, the 27/28-day reminder, ...) were **left
exactly as they were** -- this phase did not retroactively route them
through the new helper, to avoid touching proven, already-tested code
without need. Only new Phase 9 call sites use it.

## Real gaps found and fixed (brief section 37: inspect before writing)

Reading the existing follow-up/webinar/lead/calling code before touching
anything surfaced four real, live gaps -- each confirmed by checking the
actual function body, not assumed:

- **A plain overdue follow-up notified no one.**
  `app.sweep_followup_overdue()` (0052/0067) already had a *payment-linked*
  branch that inserted a real notification, but any other overdue
  follow-up (a plain call, a callback, ...) only called `events.emit` --
  which, per the mechanism above, reaches nobody. Fixed with a generic
  `else` branch alongside the untouched payment branch.
- **Webinar starting reminders reached no one**, for the same reason --
  `app.sweep_webinar_starting()` only called `events.emit`. Fixed to
  directly notify every associate currently working the webinar
  (`associate_current_webinar`) plus every associate who owns a lead
  registered for it.
- **Lead assignment and import never notified anyone** --
  `app.reassign_lead()` (unmodified since its original 0003 definition,
  confirmed via grep) and `public.commit_lead_import()` had no notification
  path at all, despite `events.emit('lead.import_completed', ...)` already
  existing. Fixed directly in both.
- **Admin warnings had no backend at all.** `warning_issued` existed as a
  frontend `ActivityAction` and a fully-built dialog in
  `src/pages/admin/AssociateProfile.tsx`, but `mockApi.setAssociateStatus`
  only mutated an in-memory array -- there was no real table, no RPC, and
  no notification, even against a configured Supabase backend. Fixed with
  `associate_warnings` + `public.create_associate_warning()`.

## What was explicitly *not* built: webinar access approval

The brief describes an "associate requests webinar access → admin
approves/rejects" notification flow (sections 9/10). A full search of every
webinar-related migration and every admin page found no such workflow
anywhere -- associates are simply assigned to a webinar directly, or pick
one to work via `start_webinar_work`. Building a new approval-gated
workflow is a real feature addition to Phase 4's territory, not a
notification-system task, so **per explicit direction, this was
intentionally skipped** rather than fabricated. `WEBINAR_APPROVED`/
`WEBINAR_REJECTED`/`WEBINAR_APPROVAL_REQUESTED` are not implemented; the
`webinars` category's real notifications this phase ships are
`NEW_WEBINAR_AVAILABLE`/`WEBINAR_STARTING`/`WEBINAR_UPDATED`/
`WEBINAR_CANCELLED`/`WEBINAR_REMINDER`/`LEAD_ASSIGNED_TO_WEBINAR` (all
already-existing lead/webinar-lifecycle events, several of which only
started actually reaching anyone once this phase's direct-notification
fixes landed).

## Realtime: the first real frontend subscription in this codebase

Every prior phase used the refetch-after-mutation (`refreshKey` +
`useAsync`) pattern; nothing in `src/` ever called `.channel()` before this
phase (confirmed by an exhaustive search). `src/hooks/useNotificationRealtime.ts`
subscribes to the private `user:{id}` broadcast topic for
`notification.created` events, mounted once in `AppShell` (the layout
Route's own element, which persists across every child-route navigation --
deliberately not in `Header`, which is re-rendered fresh by every page and
would otherwise resubscribe on every navigation). On a broadcast: bump the
unread badge immediately, then refetch the real list.

## Notification Center + unread badge

`src/pages/associate/Notifications.tsx` (shared across both portals, same
reuse pattern as `Collections.tsx`): All / Unread / Follow-ups / Payments /
Webinars / Calls / Students tabs, mark read on open (navigates to
`action_url`), mark all read (optionally scoped to the current tab's
category). The unread count (`public.get_unread_notification_count()`,
backed by the partial index) appears in the desktop `NotificationBell`
dropdown, the sidebar's "Notifications" entry, and the mobile bottom-nav's
"More" button/tile -- one shared Zustand store
(`src/store/notificationStore.ts`), not three separate counters.

## Preferences

`Settings.tsx`'s existing "Notifications" card (previously three
channel-only toggles -- email/sms/push -- that were never persisted
anywhere, not even to localStorage, confirmed by reading it) now shows one
toggle per category (Follow-ups/Payments/Webinars/Calls/Students/Leads)
backed by `public.get_notification_preferences()`/`set_notification_preference()`
when Supabase is configured, falling back to the original local-only demo
toggles in mock mode. Admin messages/warnings are never offered as a
toggle -- they're critical by design.

## Admin warnings

`public.create_associate_warning(associate_id, title, message, priority?)`
is admin-only (checked explicitly, not just relying on RLS), inserts into
`associate_warnings`, sends a critical `ADMIN_WARNING` notification, and
writes an `audit_logs` row. `AssociateProfile.tsx`'s existing "Issue
Warning" dialog now calls this when Supabase is configured (an added
"Title" field alongside the existing message textarea) instead of the old
mock-only status flip -- and, correctly, no longer treats "warned" as if it
were an account status alongside active/inactive (an associate can be
warned and still fully active; the brief's own "do not implement
disciplinary scoring/ranking" is easier to honor once a warning is its own
append-only log rather than a account-status value).

## Message templates + WhatsApp/Web Share

`message_templates` (admin-managed via `src/pages/admin/MessageTemplates.tsx`)
stores `{variable}` text; `src/lib/templateEngine.ts` does the actual
substitution client-side, against data the caller already has authorized
access to (the student/lead/expectation record already loaded on screen) --
a template can never pull in a database field the caller didn't explicitly
pass in, since substitution only ever reads from an explicit key/value map,
never arbitrary object properties. `src/lib/whatsappShare.ts` wraps
`wa.me` opening, the Web Share API (`navigator.share`, graceful
`'unsupported'`/`'cancelled'` results, never a fabricated success), and
clipboard copy. Wired into `StudentProfile.tsx`'s and `Collections.tsx`'s
WhatsApp actions (using the `PAYMENT_REMINDER` template when one exists,
falling back to a plain message otherwise -- a missing template never
blocks sharing) and a new `MyPaymentLink.tsx` (brief section 19, reusing
the existing, RLS-scoped `listPaymentLinks()` from Phase 6 -- an associate
calling it already only ever gets back their own link).

No delivery/read state is ever claimed for WhatsApp -- opening `wa.me`
only records "WhatsApp action initiated" (`logWhatsappInitiated`, Phase 7,
unchanged).

## Browser push: subscription lifecycle complete, send path not wired

`push_subscriptions` + `save_push_subscription()`/`remove_push_subscription()`
are fully built and RLS-scoped. `src/services/notifications/pushService.ts`
implements the whole client lifecycle -- permission state, an explicit
user-initiated "Enable notifications" button in Settings (never
auto-prompted on login, per brief section 20), subscribe via
`PushManager.subscribe()`, unsubscribe -- and `public/sw.js` is a minimal
service worker that shows a notification on `push` and routes a click to
`action_url`.

**What's not wired: actually sending a push.** That requires a VAPID key
pair and a send-side Edge Function (using a `web-push`-equivalent library,
looking up each recipient's `push_subscriptions` rows and POSTing to each
endpoint) -- neither exists, since no VAPID keys were available in this
environment and no push provider was confirmed. `isPushConfigured()`
honestly reports this (checking for `VITE_VAPID_PUBLIC_KEY`) and the
Settings UI disables the Enable button with an explanatory message rather
than pretending to work.

### Environment variables required (not committed)

| Variable | Where | Purpose |
|---|---|---|
| `VITE_VAPID_PUBLIC_KEY` | frontend (`.env.local`) | The public half of a VAPID key pair, passed to `PushManager.subscribe()`. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Edge Function secrets (future) | Needed only once a send-side push-dispatch function is built. `VAPID_PRIVATE_KEY` must never be exposed to the frontend or committed. |

Generate a real pair with `npx web-push generate-vapid-keys` (or the
provider's own tooling) when a decision is made to actually wire up sending
-- never invent placeholder keys in a migration or commit.

## Realtime + audit + RLS

Every table this phase adds (`push_subscriptions`, `message_templates`,
`associate_warnings`) is RLS-scoped: push subscriptions and preferences are
strictly own-row-only; templates are organization-scoped read, admin-only
write; warnings are readable by the warned associate or an org admin,
writable only through the RPC (no direct insert/update/delete policy at
all). `notifications`/`notification_preferences`'s original personal-only
RLS (migration 0014) is untouched -- no admin oversight bypass was added,
since browsing another user's personal notification feed was never asked
for and would be a privacy overreach; an admin's own org-level
notifications already land in their own feed the same way.

Audited (brief section 30): notification preference changes, admin warning
issuance, message template save, push subscription save/remove -- all via
`audit_logs`, not the user-facing `activity_logs` timeline (these are
account/security-adjacent actions, not business activity, matching the
same distinction Phase 6 drew for `payment_link_assigned`).

## Global search

Not extended. `useGlobalSearch` remains its existing 4-entity
(leads/students/webinars/associates) hook; the brief itself says "do not
add notifications as a primary search result unless useful" (section 25),
and every notification already carries its own `action_url` to the correct
entity, making a redundant search-index entry unnecessary.
