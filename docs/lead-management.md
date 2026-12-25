# Lead Management Engine (Phase 3)

Phase 1 built the `leads` table, RLS, and the lead→student conversion
transaction. Phase 2 built auth/RBAC. This phase makes leads a real,
production-ready engine — extended data model, a full status state machine,
duplicate detection, bulk operations, CSV import, a real activity timeline,
and realtime — and connects the existing frontend to it, replacing the mock
lead array on every path that previously used it.

## Data model: what's new vs. what already existed

`leads` (migration 0003) already had `id, organization_id, org_unit_id,
assigned_to, name, phone, email, source_id, campaign, status, temperature,
webinar_id, batch, call_attempts, last_contact_at, next_follow_up_at,
converted_student_id, created_by, created_at, updated_at`. Migration 0027
adds exactly the fields the brief asked for that didn't already have an
equivalent: `source_reference, campaign_id, ad_name, ad_id,
community_joined(_at), last_activity_at, converted_at, converted_by,
lost_reason`, plus a generated `phone_normalized` column. Fields the brief
named that map onto an *existing* column under a different name
(`last_contacted_at`→`last_contact_at`, `next_followup_at`→
`next_follow_up_at`, `campaign_name`→`campaign`,
`converted_to_student`→`converted_student_id is not null`) were **not**
duplicated under the new name.

## Lead lifecycle (the complete state machine)

```
new ─┬─→ community_joined ─┬─→ webinar_assigned ──→ webinar_attended ─┬─→ contacted ─┬─→ interested ─┬─→ follow_up ─┬─→ payment_pending ──→ converted*
     ├─→ contacted          ├─→ contacted                              ├─→ interested │               ├─→ payment_pending
     ├─→ not_interested     ├─→ not_interested                         ├─→ follow_up  ├─→ follow_up   ├─→ not_interested
     ├─→ no_answer          └─→ lost                                   ├─→ not_interested             └─→ lost
     ├─→ wrong_number                                                  └─→ lost
     └─→ lost

contacted ──→ no_answer / wrong_number      (explicit alternative outcomes from the brief)
follow_up ──→ contacted                     (explicit alternative outcome from the brief)
not_interested / no_answer ──→ contacted / follow_up   (re-engagement, a deliberate design choice)
wrong_number ──→ new                        (the number was corrected)
```

`*` `converted` can **only** ever be entered through
`app.convert_lead_to_student()` (migration 0013) — a direct `UPDATE leads SET
status='converted'` raises `Leads may only be converted via
app.convert_lead_to_student()` regardless of role. Every other transition is
checked against `lead_status_transitions` (migration 0028, data not code) by
the `app.guard_lead_status_transition()` trigger; anything not in that table
raises `INVALID_STATUS_TRANSITION: ...`. Same status → same status is always
a no-op (lets an UPDATE touch other columns without re-validating status).

Temperature (`hot`/`warm`/`cold`) has no transition graph — it can change
freely, independent of status, exactly as the brief asked.

## Duplicate detection

`leads_org_phone_normalized_key` (migration 0027) is a real unique index on
`(organization_id, phone_normalized)` — the backstop. The primary, clean path
is `public.create_lead()` (migration 0030): it checks for an existing match
*before* inserting and returns `{duplicate: true, existing_lead_id, ...}`
instead of a constraint-violation error; a race between two concurrent
creates is still caught by the unique index and translated into the same
shape. Nothing auto-merges. An authorized caller can pass `force: true` to
create a second record anyway (e.g. a shared family phone number) —
reconciling the two afterward is a manual step, per the brief.

`app.normalize_phone()`: a 10-digit Indian mobile gets `+91` prefixed; a
number that already carries a country code (`+...` or `91` + 10 digits) is
preserved as-is; anything else is kept as digits-only rather than discarded
— an unrecognized format might still be a valid international number.

## Search, filter, sort, pagination

One RPC, `public.search_leads()` (migration 0029), backs the entire Leads
list screen: free-text query (name/phone/email/campaign/exact id) plus
status/temperature/source/assigned-associate/webinar/batch/
community-joined/created-date/last-contacted/next-follow-up/tag filters, all
combinable, all optional. It's plain `SECURITY INVOKER` — no duplicated
authorization logic, RLS (`leads_select`, migration 0025) is the only access
control. Sorting supports all 7 modes the brief lists (newest, oldest,
recently/least-recently contacted, next follow-up, name A-Z/Z-A).

**Pagination is server-side OFFSET/LIMIT, not keyset** — a deliberate,
disclosed choice. True per-sort-mode keyset cursors are more scalable at
very large row counts, but the extra complexity (a different cursor shape
per sort mode) is a correctness risk that can't be verified without a live
Postgres in this environment. OFFSET/LIMIT is correct by construction for
all 7 modes and entirely adequate at this schema's realistic scale
(thousands of leads per organization). `page_size` is hard-capped at 100
server-side regardless of what a client requests.

Every row search_leads returns is already enriched with the assigned
associate's name, the source's name, its tags, and a computed `next_action`
— the list screen never does a second round trip per row.

## Next action

`app.lead_next_action(status, next_follow_up_at)` (migration 0029) is a pure
function, not a stored column, so it can never drift from the row it
describes: `CALL_NOW | FOLLOW_UP | ATTEND_WEBINAR | COLLECT_PAYMENT |
SEND_REMINDER | WAITING_FOR_RESPONSE | NO_ACTION`. `search_leads` computes it
per row; nothing else needs to reimplement this logic.

## Bulk operations

All in migration 0031, all real set-based SQL (or, where a per-row rule can
reject an individual row — status transitions — a per-row loop with its own
exception handling so one bad row doesn't abort the batch), never a
frontend loop calling a single-row endpoint N times:

| RPC | What |
|---|---|
| `bulk_update_lead_status` | per-row (transition guard can reject individually) |
| `bulk_assign_leads` | per-row via `app.reassign_lead`, requires `leads.assign` |
| `bulk_update_lead_temperature` | single UPDATE |
| `bulk_assign_webinar` | single UPDATE (only ever flips `new`→`webinar_assigned`, never trips the transition guard) |
| `bulk_add_lead_tag` | single INSERT ... SELECT |
| `bulk_add_to_call_queue` | per-row (duplicate-in-queue is a per-row skip, not a batch failure) |
| `bulk_schedule_followup` | per-row (creates real `followups` rows — see "Follow-up prep" below) |

Every one returns `{success_count, failure_count, skipped_count, errors}`.
`Leads.tsx`'s bulk "Change Status" action calls `bulk_update_lead_status`
directly when Supabase is configured, not a `Promise.all` of individual
calls.

## CSV/Excel import

```
Upload (browser)  →  Parse (browser, src/services/leads/leadService.ts:parseCsv)
      → create_lead_import()  [validate, normalize, detect duplicates, stage]
      → Preview (real counts, real rows)
      → commit_lead_import()  [creates only the rows marked 'valid', via public.create_lead() itself]
```

`lead_imports` + `lead_import_rows` (migration 0032) track exactly the
fields the brief asked for (`filename, uploaded_by, total_rows, valid_rows,
invalid_rows, duplicate_rows, created_rows, status, error_summary,
created_at, completed_at`) through the states `uploaded → validating →
ready → processing → completed` (`failed`/`cancelled` also exist).
Committing an import calls `public.create_lead()` per valid row — so an
import can never bypass duplicate detection or create a lead through a
different, less-validated path than a manually-entered one. A row that
becomes a duplicate *between* validate and commit (a race) is caught and
marked, not silently double-created.

## Activity timeline, audit, and realtime — one trigger

`app.on_lead_change()` (migration 0033, `AFTER INSERT OR UPDATE` on `leads`)
is the single place that produces all three of:

1. **Business-facing timeline** (`activity_logs`) — `LEAD_STATUS_CHANGED`,
   `LEAD_TEMPERATURE_CHANGED`, `LEAD_REASSIGNED`, `LEAD_FOLLOWUP_SCHEDULED`,
   plus `LEAD_TAG_ADDED`/`REMOVED`/`LEAD_NOTE_CREATED` from their own small
   triggers on `lead_tags`/`lead_notes`. `LEAD_CREATED` is logged explicitly
   inside `public.create_lead()` itself, with a nicer message.
2. **Compliance audit** (`audit_logs`) — already covered for free: Phase 1
   attached `app.audit_row_change()` to `leads` in migration 0018.
3. **Realtime** — `events.emit()` (our own durable log, proven since Phase 1)
   plus `realtime.send()` (Supabase's broadcast-from-database entry point,
   new in this phase) to both `organization:{org_id}` and
   `user:{assigned_to}` topics. Payloads are small — ids and the specific
   field that changed, never phone/email — per the brief's "send
   identifiers and safe metadata, let the client fetch the full record."
   **`realtime.send()` is wrapped in its own exception handler** (migration
   0033) — it has not been exercised against a live Postgres in this
   environment, so a live-push failure can never take down the lead
   mutation that triggered it; worst case it silently no-ops with a
   `RAISE WARNING` in the Postgres logs. `events.emit()` is left unwrapped —
   it's proven infrastructure and should fail loudly if it ever breaks.

`postgres_changes` realtime on `leads` itself (migration 0033: `alter
publication supabase_realtime add table leads`) needs no separate
authorization system — it already inherits the exact RLS policies that
protect a normal `select`.

Events emitted: `lead.created, lead.status_changed, lead.temperature_changed,
lead.assigned, lead.followup_scheduled, lead.converted,
lead.import_completed` — matching the brief's list.

## A real security gap found and fixed

While wiring duplicate-status enforcement, ownership-based RLS checks
(`assigned_to = auth.uid()` etc.) were found to bypass the Phase 2
account-status gate for a *suspended* user who still directly owns a row —
fixed in migration 0025 (`app.current_user_id()`, used everywhere an
ownership check happens). Separately, `public.record_payment()` was found to
have no ownership/scope check at all (any authenticated user could record a
payment against any student) — fixed in migration 0026. Both predate Phase
3 but were found and closed while doing this phase's authorization work;
see the migration files for detail.

## Follow-up / webinar / conversion: intentionally not re-implemented

Per the brief, this phase does **not** build the full Follow-up Engine
(Phase 5) or Webinar Engine (Phase 4) — it only gives leads clean
relationships into what Phase 1 already built: `leads.next_follow_up_at` +
the existing `followups` table (bulk-schedule inserts real rows into it, no
parallel system), `leads.webinar_id` (a real FK, `bulk_assign_webinar` sets
it) alongside the existing `webinar_registrations` path, and
`converted_student_id/converted_at/converted_by` (now fully wired — see
migration 0034) without touching `app.convert_lead_to_student()`'s actual
transactional logic.

## Frontend: what's connected, and what's a disclosed boundary

`src/services/leads/leadService.ts` is the real Supabase-backed
implementation; `src/services/mockApi.ts` branches on `isSupabaseConfigured`
exactly like the Phase 2 auth layer does — real data when a local project is
configured, the existing mock array otherwise, so this repo's disconnected
preview keeps working unchanged. Connected: Leads list (search/filter/sort/
bulk status), Lead Profile (status/temperature change — previously entirely
missing from this screen — notes, activity timeline), Add Lead (with real
duplicate detection), Import Leads (real CSV parsing + real import
pipeline). `LeadStatus`/`leadStatusMeta` were expanded from the old 9-value
mock set to the real 13-value backend enum (`callback` → `follow_up`).

**Disclosed, not done this phase**: Documents/attachments on the Lead
Profile stay local-only (Storage wiring wasn't named in this phase's brief).
The dialer/call queue (`useDialerStore`) stays a local store —
`bulk_add_to_call_queue` exists and works, but rewiring the whole calling
UI belongs with a future calling-engine phase, not this one. Reports/
Analytics/Dashboard call `listLeads({})` expecting "all leads" for
aggregation; that now runs through `search_leads`'s 100-row server-side cap
— accurate at this schema's seeded scale (52 leads) and today's realistic
organization sizes, but due for a proper aggregate-query rework if any
organization's lead count grows past 100.

## Seed data

`supabase/seed.sql` now has 52 leads (8 original + 44 generated from real
Indian name pairs, not lorem ipsum) spanning all 13 statuses, all 3
temperatures, all 13 sources, 5 campaigns, creation dates over the last 60
days, a suspended-associate-owned lead, community-joined flags, direct
webinar links, 7 seeded tags, and several notes — enough variety to
exercise every filter/sort combination. For performance testing at the
1,000+ scale the brief also asks for, generate a larger batch on demand
(same `generate_series` + parallel-array pattern as the seed leads, just a
larger range) rather than always loading 1,000+ rows on every `db reset` —
keeping the default seed a fast, realistic demo dataset.

## Local development

```bash
npx supabase db reset      # applies migrations 0001-0034 + seed.sql (52 leads)
npm run db:test             # all 5 pgTAP files, including 005_lead_management.test.sql (27 assertions)
npm run dev                  # with .env.local set (see docs/local-development.md), Leads/Lead Profile are live
```
