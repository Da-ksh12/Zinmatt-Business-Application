# Production Deployment (Phase 4.5)

Status as of this pass: **blocked** — see "Current blocker" below. Everything
in this document is prepared and ready to run the moment that's resolved;
none of it has executed yet.

## The one production project on this account

Discovered via `supabase projects list` (using a personal access token
provided for this session only — never written to disk, never committed):

- **Project ref**: `ivcjhnljymzecjjbypqm`
- **Name**: "raushanzinmatt@gmail.com's Project"
- **Region**: ap-southeast-1
- **Postgres**: 17.6.1 (release channel: GA)
- **Created**: 2026-06-03

## Current blocker

The project's status is **`INACTIVE` / paused**. `supabase link` fails with:

```
LegacyProjectPausedError: project is paused
An admin must unpause it from the Supabase dashboard at
https://supabase.com/dashboard/project/ivcjhnljymzecjjbypqm
```

This is a Supabase platform action (resuming a paused project), not
something safely done by guessing at a Management API call from here —
the CLI's own error explicitly names the Dashboard as the correct path, and
this is exactly the kind of "don't take an uncertain, hard-to-reverse
action" situation this project's own rules ask to stop and report instead
of working around. **Nothing else in Phase 4.5 can proceed until the
project is resumed from that link.**

## Runbook — once the project is resumed

Run these in order. Each is safe to run against an *empty* project; if any
step reveals the project already has tables/data, stop and reconcile
instead of pushing blindly (see "Audit findings" below — as of this pass
there is no reason to expect existing data, but it must still be checked
live, not assumed).

```bash
# 1. Link (project ref is not secret; the access token used to authenticate
#    the CLI is -- provide it via SUPABASE_ACCESS_TOKEN in your own shell
#    environment, never pasted into a file)
npm run db:link

# 2. See exactly what would change before touching anything
npm run db:push:dry-run

# 3. If empty (expected) or the diff is safe: apply all 43 migrations
npm run db:push

# 4. Confirm what's actually there now
npx supabase migrations list --linked

# 5. Regenerate types from the real remote schema (replaces the
#    hand-authored supabase/functions/_shared/types/database.ts)
npm run db:remote:types

# 6. Deploy the real (non-stub) Edge Functions -- see "Edge Functions" below
npm run functions:deploy
```

## Edge Functions to deploy (and which to skip)

| Function | Deploy? | Why |
|---|---|---|
| `auth-profile` | yes | real |
| `convert-lead` | yes | real |
| `create-lead` | yes | real |
| `followups` | yes | real |
| `invite-user` | yes | real |
| `notifications-dispatch` | yes | real (but see "Scheduling" below) |
| `record-payment` | yes | real |
| `razorpay-webhook` | **no** | intentional 501 stub — brief says don't start Razorpay yet |
| `telephony-webhook` | **no** | intentional 501 stub — brief says don't start telephony yet |

No custom secrets are required for any of the seven real functions —
they only use `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`,
which Supabase injects automatically into every deployed function in
production. There is currently nothing to run via `supabase secrets set`.

**Scheduling** `notifications-dispatch`: it's designed to run on a schedule
(see docs/events-and-automations.md), not per-request. In production that
means either a `pg_cron` + `pg_net` job calling the function's URL with the
service-role key (same pattern as the SQL sweeps), or an external scheduler
hitting it — neither is wired up yet and doing so is a deliberate next step,
not assumed here.

## First real admin account

Do this after migrations are applied, and do not put the password in any
file:

1. Sign up through the actual app's `/login` page (or Supabase Studio's Auth
   panel) with the real admin's real email — this creates the `auth.users`
   row and, via `app.handle_new_auth_user()`, the matching `profiles` row
   automatically.
2. Run this once, against the linked project, with that person's email:

   ```sql
   -- Creates the one organization this business needs, then makes the
   -- signed-up user its admin. Safe to run once; re-running is a no-op
   -- (on conflict) rather than a duplicate.
   insert into organizations (name, slug) values ('Zinmatt', 'zinmatt')
     on conflict (slug) do nothing;

   insert into org_units (organization_id, node_type, name, code)
   select id, 'organization', 'Zinmatt HQ', 'HQ' from organizations where slug = 'zinmatt'
   on conflict do nothing;

   insert into organization_members (user_id, organization_id, org_unit_id, role)
   select
     (select id from auth.users where email = 'REPLACE_WITH_REAL_ADMIN_EMAIL'),
     (select id from organizations where slug = 'zinmatt'),
     (select id from org_units where organization_id = (select id from organizations where slug = 'zinmatt') and node_type = 'organization'),
     'admin'
   on conflict (user_id, organization_id) do update set role = 'admin';
   ```

3. Verify: `select u.email, p.full_name, m.role from auth.users u join profiles p on p.id = u.id join organization_members m on m.user_id = u.id;`
4. Log in through the real app with that account and confirm it lands on
   the admin dashboard.

## Do not run the development seed against production

`supabase/seed.sql` is fixture data for local development (fictional
associates/leads/webinars with literal UUIDs, `zinmatt123` passwords for
every seeded user). `supabase db push` does **not** run `seed.sql` — only
`supabase db reset` does, and `db reset` is a local-only command that drops
and rebuilds the target database, which must never be pointed at
production. The bootstrap SQL above is the entire production "seed" — one
real organization, one real admin, nothing fictional.

## Frontend environment

```bash
npx supabase projects api-keys --project-ref ivcjhnljymzecjjbypqm
```

prints the project's URL and anon (publishable) key — both are safe for
`.env.local` / a production build's environment variables (that's what
`VITE_SUPABASE_ANON_KEY` is *for*; it's meant to ship in the browser bundle,
protected by RLS, not a secret). The **service-role key must never** go into
any `VITE_`-prefixed variable or anywhere in `src/` — it isn't needed there;
every privileged operation already goes through a `SECURITY DEFINER` RPC or
an Edge Function, exactly so the frontend never needs it.

## Verification checklist (to run once unblocked, not assumed)

- [ ] `npx supabase migrations list --linked` shows all 43 as applied
- [ ] `select tablename from pg_tables where schemaname='public'` matches the local schema
- [ ] RLS enabled on every business table (`select tablename from pg_tables where schemaname='public' and rowsecurity=false` returns nothing)
- [ ] Sign up → login → logout → session restore, in the real app, against the real project
- [ ] First admin created via the runbook above, logs in, lands on `/admin`
- [ ] A second real user, invited and accepted (Phase 2 flow), logs in as associate
- [ ] Cross-organization isolation: create a second organization + associate, confirm neither can see the other's leads/webinars/students
- [ ] Two real browser sessions (admin + associate) confirm the Phase 3/4 realtime flows without a page refresh
- [ ] `get_advisors` (or Studio's own Security Advisor) shows no unexpected public-read tables

None of these have been run yet — the project must be resumed first.
