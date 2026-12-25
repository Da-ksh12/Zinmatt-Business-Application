# Backend Architecture

Phase 1 foundation for the Zinmatt Business Application backend. Supabase
(Postgres + Auth + Storage + Realtime + Edge Functions) end to end — no
Make.com, Zapier, or n8n anywhere in this stack.

## Stack

| Concern | Choice |
|---|---|
| Database | Supabase-hosted Postgres 17, all schema changes via migrations |
| Auth | Supabase Auth (`auth.users`), bridged into our own `profiles` table |
| Authorization | Row Level Security everywhere; role hierarchy enforced by SQL helper functions, not frontend filtering |
| Business logic | Postgres functions (`app.*` schema) for anything transactional; Edge Functions (`supabase/functions/*`) for HTTP-facing orchestration and anything needing an external API key |
| Automation | Our own event log (`events.event_log`) + `pg_cron` scheduled sweeps + a real Edge Function consumer (`notifications-dispatch`) — see [events-and-automations.md](./events-and-automations.md) |
| Realtime | Supabase Realtime on `public` tables, scoped by the same RLS policies that protect reads |
| Storage | Private buckets, `organization_id`-prefixed object paths, RLS-equivalent storage policies |

## Why Postgres functions, not just Edge Functions, for business logic

Three operations in this domain are genuinely transactional and must never
be half-applied: converting a lead into a student, recording a payment, and
calculating a commission. Postgres functions running inside the same
transaction as the row changes they cause are the only way to get atomicity
without hand-rolling a saga. Concretely:

- `app.convert_lead_to_student(...)` — [20260101000013_lead_conversion.sql](../supabase/migrations/20260101000013_lead_conversion.sql)
- `app.record_payment(...)` — [20260101000007_payments.sql](../supabase/migrations/20260101000007_payments.sql)
- `app.calculate_commission(...)` — [20260101000010_commissions.sql](../supabase/migrations/20260101000010_commissions.sql)

Edge Functions call these through a small, deliberately narrow set of
`public` schema wrapper functions
([20260101000017_public_rpc_wrappers.sql](../supabase/migrations/20260101000017_public_rpc_wrappers.sql))
rather than exposing the whole `app` schema to PostgREST. The wrappers do the
one bit of authorization the underlying `SECURITY DEFINER` function can't do
for itself (SECURITY DEFINER bypasses RLS by design, so the wrapper
re-checks ownership/scope explicitly before delegating).

## Repository layout

```
supabase/
  config.toml            -- local dev config (ports, auth, storage, cron)
  migrations/             -- every schema change, in order, numbered
  functions/
    _shared/
      services/           -- one file per business operation (thin -- the
                             real logic lives in the DB functions above)
      repositories/        -- reserved for direct-table data access helpers
                             as Phase 2 adds more read-heavy endpoints
      validators/          -- zod schemas -- the only place request shapes
                             are defined
      types/database.ts    -- hand-authored stand-in for generated DB types
                             (see docs/local-development.md)
      utils/               -- cors, json response helpers, supabase clients
    <function-name>/index.ts
  seed.sql                -- realistic Indian dev fixtures
  tests/database/*.test.sql -- pgTAP
docs/                     -- this folder
```

`src/services/*` in the existing Vite frontend is untouched and still talks
to the mock API layer — see "What remains" in the Phase 1 completion summary
for why integration is a deliberate later step, not part of this pass.

## Edge Functions shipped in Phase 1

| Function | Status | What it does |
|---|---|---|
| `record-payment` | Real | Validates input, calls `record_payment` + `calculate_commission` |
| `convert-lead` | Real | Validates input, calls `convert_lead_to_student` |
| `create-lead` | Real | Inserts a lead (RLS-checked), logs activity |
| `followups` | Real | `/schedule` and `/complete` actions |
| `auth-profile` | Real | GET/POST the caller's own `profiles` + `associate_profiles` |
| `notifications-dispatch` | Real | Claims `events.event_log` rows, fans out `in_app` notifications |
| `razorpay-webhook` | Stub (501) | Waiting on real Razorpay credentials — see its README |
| `telephony-webhook` | Stub (501) | Waiting on a chosen telephony provider — see its README |

Webinars, analytics, and admin were explicitly listed in the brief as future
function surfaces but deliberately have **no** dedicated Edge Function yet:
they're read/CRUD-shaped, and RLS-scoped direct PostgREST queries
(`supabase.from('webinars').select()`, etc.) already give the correct,
secure answer without an extra network hop. A dedicated function is worth
adding the moment one of them needs logic beyond CRUD (e.g. a
multi-table analytics rollup that's expensive to compute per-request).

## Non-negotiables this schema already enforces

- No table is publicly readable — every table has RLS enabled ([20260101000014_row_level_security.sql](../supabase/migrations/20260101000014_row_level_security.sql)).
- Lead status can only reach `converted` through `app.convert_lead_to_student` (a trigger blocks any other write path).
- `payments` has no client-facing INSERT policy — the only way a row is created is `record_payment()`.
- Every payment is checked against the actual remaining balance server-side before it's accepted (`record_payment` raises if `amount > remaining`).
- Storage buckets are private; objects are isolated by organization via a path-prefix policy.
