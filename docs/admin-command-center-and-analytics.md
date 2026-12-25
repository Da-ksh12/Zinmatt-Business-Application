# Admin Command Center + Business Analytics (Phase 10)

## The critical finding: no real route guard existed

Before writing any feature code, inspecting the routing/auth architecture
(brief section 1/2) surfaced the most serious issue in this phase: **there
was no server-verified role check gating `/admin/*` at all.** `authStore.role`
(read by every `isAdmin` check across the whole app) was a pure client-side
Zustand toggle with no connection to the real Supabase session; `AdminLayout`
unconditionally forced it to `'admin'` on mount regardless of who was
actually signed in; `Login.tsx` rendered "Continue as Admin"/"Continue as
Associate" demo buttons unconditionally, not gated behind mock mode. A real,
authenticated associate could reach the entire `/admin` UI shell simply by
navigating there.

The underlying data was never actually at risk — every admin-only RPC
already checks `app.is_admin_or_above()` server-side, and RLS already scopes
what a non-admin can read regardless of what the frontend believes its role
is (confirmed function-by-function). What was missing was the UX-layer
consequence: no redirect, no blank/denied state, just the full admin shell
rendering for anyone.

Fixed with:
- **`RequireAdmin`** (new), reading `useSessionStore().access.permissions`
  (from `public.get_current_access()`, real, server-verified) and checking
  for `admin.view` — redirects a real non-admin to `/app`, never trusts the
  client's own role state.
- **`RequireAuth`** (already existed, was simply never wired into a route)
  now wraps both `/app/*` and `/admin/*` in `App.tsx`.
- A new sync effect in `App.tsx` keeps `authStore.role` (still read
  everywhere else in the app — changing that would have meant touching
  dozens of files) in step with the real session's role once Supabase is
  configured, rather than letting the layouts force it.
- `AdminLayout.tsx`/`AssociateLayout.tsx`'s forced role-setting is now
  `!isSupabaseConfigured`-gated — mock-mode demo convenience only.
- `Login.tsx`'s demo buttons are now `!isSupabaseConfigured`-gated too.

**A second, related real bug found in the same pass**: `franchise`/
`sub_franchise` roles have always been routed to `/admin` by `Login.tsx`'s
own `PORTAL_BY_ROLE` map (a Phase 2 decision, predating this phase), but
migration 0020's `role_permissions` seed never actually granted them
`admin.view` — harmless until something finally checked that permission.
`RequireAdmin` would have locked out every real franchise/sub_franchise
login the moment it shipped. Fixed in migration 0083. Both fixes were
verified live against production: a genuine associate's permission set
lacks `admin.view` (bounces to `/app`); a genuine admin's includes it;
franchise/sub_franchise now do too.

## Backend: five new migrations, all SECURITY INVOKER relying on existing RLS

Following the established precedent (`get_admin_call_analytics`,
`get_payment_collection_summary`): every new analytics/listing RPC is
`SECURITY INVOKER`, trusting each table's own, already-correct RLS policy
rather than re-implementing a role check. An associate calling one gets
their own data back (harmless, not an error); an admin gets the
organization's.

| Migration | Adds |
|---|---|
| 0083 | Grants `admin.view` to `franchise`/`sub_franchise` (the bug above) |
| 0084 | `get_admin_dashboard_summary()`, `get_admin_attention_items()` |
| 0085 | `get_lead_funnel_analytics()`, `get_revenue_analytics()`, `get_collection_analytics()`, `get_source_analytics()`, `get_associate_roster()` |
| 0086 | `list_organization_activity()`, `list_audit_logs()`, `list_payment_sync_issues()`, `search_call_activity()` |
| 0087 | `get_revenue_trend()` (day-by-day, for the Analytics chart) |

Every metric's source is documented inline in the migration next to its
computation (brief section 52's explicit requirement), for example:
"Revenue collected" = `sum(payments.amount) where status='paid' and
student_course_id is not null` (excluding any unattached/unreconciled
Razorpay webhook payment — brief's most-important-rule #7/#15); "Students
converted" = `count(student_courses)` created in the period, never inferred
from a payment; "Outstanding" = `sum(course_fee - amount_paid)` across
active enrollments; "Overdue" = `payment_expectations` past their expected
date with `pending`/`in_progress` status. All percentages are computed with
an explicit zero-denominator guard (`case when total = 0 then 0 else ...`),
never producing `NaN`/`Infinity` (brief section 24).

## What "Needs Attention" and "webinar registration approval" honestly cover

`get_admin_attention_items()` surfaces five real, currently-true
conditions: overdue collections, missed follow-ups, leads that have never
had a single follow-up scheduled, failed/ignored payment webhook events
(last 30 days), and unreconciled Razorpay payments. The brief's own example
("N webinar registrations awaiting approval") describes a workflow that
does not exist anywhere in this codebase — confirmed exhaustively while
surveying for Phase 9 and reconfirmed here; per your explicit prior
direction, this is documented as a gap rather than fabricated, in both
phases.

## Associate management: real roster, real activate/deactivate, no ranking

`Associates.tsx`/`AssociateProfile.tsx` previously ran entirely on
`mockApi`'s in-memory data, even against a configured Supabase backend —
including a numbered gold/silver/bronze "Who's Selling?" leaderboard on the
dashboard, which is explicitly out of scope regardless of whether the
underlying data is real (brief section 8/29/44: no ranking, no
"best associate", commission stays parked). Both pages now branch on
`isSupabaseConfigured`: real mode uses `get_associate_roster()` (per-
associate leads/calls/follow-ups/students/revenue/outstanding/last-activity,
alphabetical, no rank/commission field at all) and the previously-unused
`public.set_profile_status` RPC (existed since migration 0024, real
role-hierarchy checks, was never wired to Activate/Deactivate — only
Phase 9's "Issue Warning" had been wired to a real RPC before this). Mock
mode is untouched.

## Activity vs. Audit — kept explicitly separate

`Activity.tsx` now has two tabs in real mode: **Activity**
(`activity_logs`, visible org-wide by Phase 1's own deliberate design — not
newly restricted) and **Audit** (`audit_logs`, admin-only, already enforced
by `audit_logs_select` since migration 0014 — no new restriction needed,
just a new way to read it). Never merged (brief section 33/34).

## New: `/admin/calls` (raw log) vs. `/admin/call-analytics` (aggregate, Phase 8)

A raw, filterable per-attempt call log — distinct from the existing
aggregate analytics page. `duration_seconds`/`call_status`/`provider` are
returned exactly as stored (null/`'initiated'` for every native call this
app can create today) — never fabricated.

## Analytics: real filters, persisted to the URL

`/admin/analytics` now reads/writes `?preset=&from=&to=&associate=` in the
URL (brief section 23's exact shape). Date presets (Today/Yesterday/Last 7/
Last 30/This Month/Previous Month/Custom) all resolve against the
Asia/Kolkata business day (`istToday()`, newly exported from
`src/lib/utils.ts` — previously a file-local helper duplicated only in
`studentService.ts`), never the browser's local date.

## Disclosed scope decisions

- **Payment reconciliation UI** (brief section 17/18): the backend
  (`list_payment_sync_issues`, reading `payment_webhook_events` — never
  read by any frontend code before this phase) is built, tested, and
  RLS-correct, but no dedicated frontend section was wired into `Payments.tsx`
  in this pass — a real, disclosed gap, not fabricated.
- **Associate Profile's Leads/Calls/Follow-ups/Webinars/Students/Payments
  tabs** (brief section 9): implemented as "Quick Links" to the existing,
  already-real admin list pages rather than six embedded duplicate tables —
  avoids duplicating each list's UI a second time (brief section 43's own
  "do not create separate admin copies" principle), at the cost of not
  being pre-filtered to just that associate on arrival.
- **Multi-dimension analytics filters** (webinar/course/batch/source
  dropdowns beyond date range + associate): the backend RPCs already accept
  all of these as parameters; only date range + associate are wired into
  the actual filter bar UI in this pass.
- **CSV exports** for the new admin surfaces (collections, associate
  roster, call log): `exportToCsv` (`src/lib/utils.ts`) is fully generic and
  already proven (Leads.tsx, AdminReports.tsx) — not newly wired into every
  Phase 10 page in this pass.

None of these are fabricated features; each is a real backend capability
with frontend wiring intentionally left for a follow-up pass, listed here
rather than silently dropped.
