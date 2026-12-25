# Authentication, RBAC & Organization Hierarchy (Phase 2)

Phase 1 built the schema, RLS, and role hierarchy. Phase 2 adds the actual
identity/authorization layer on top: account status, granular permissions,
invitations, auth audit logging, Realtime authorization, and a real (not
mock) frontend session layer — while leaving the existing UI and its
mock-data demo mode completely intact. See "Frontend: real auth as an
additive layer" below for exactly what that means and why.

## The pipeline

```
Supabase Auth (auth.users)
        |  app.handle_new_auth_user() trigger (migration 0002)
        v
profiles                    -- identity + status (0019)
        |  organization_members.user_id
        v
organization_members        -- role + org_unit_id, one row per (user, org)
        |  role_permissions.role
        v
role_permissions             -- what that role may attempt (0020)
        v
application access
```

Concretely, on login the frontend calls one RPC —
`public.get_current_access()` (migration 0024) — and gets back:

```json
{
  "user_id": "...",
  "status": "active",
  "organization_id": "...",
  "org_unit_id": "...",
  "role": "associate",
  "permissions": ["dashboard.view", "leads.view", "leads.create", ...]
}
```

Nothing here is ever computed client-side: `status`/`organization_id`/
`org_unit_id`/`role`/`permissions` are all read from the database by a
`SECURITY DEFINER` function running as the authenticated user, and — this is
the important part — **every one of these values is also what every RLS
policy in the schema independently checks**, via `app.current_membership()`,
`app.current_role()`, `app.has_permission()`, etc. The frontend's copy of
"who am I" is a convenience for rendering the right screen; it is never the
authorization boundary. A request that isn't allowed is rejected by Postgres
regardless of what the frontend believes.

## Account status

`profiles.status` (migration 0019): `active` / `invited` / `suspended` /
`deactivated`. This is the single chokepoint — `app.current_membership()`
(the function every RLS helper is built on: `current_organization_id()`,
`current_role()`, `has_min_role()`, `can_access_org_unit()`, ...) requires
`status = 'active'`. A suspended or deactivated user:

- Keeps their `auth.users` row and can still authenticate (their password
  still works) — this is deliberate, so the frontend can show *why* they're
  locked out instead of a generic login failure.
- Gets `null` back from `current_role()`/`current_organization_id()`, which
  cascades into every RLS policy built on them returning zero rows.
- **Also** loses access to rows they *directly own* (a lead with
  `assigned_to = them`, a student with `associate_id = them`, ...) — this
  needed a separate fix (migration 0025, `app.current_user_id()`) because
  those ownership checks compare against the raw JWT `auth.uid()`, which
  doesn't go through `current_membership()` on its own. Found and fixed
  during Phase 2, not a pre-existing guarantee.
- Can still read (not write) their own `profiles` row — `profiles_select_self`
  keys off `id = auth.uid()` directly, on purpose, so "your account is
  suspended" has something to render.

`invited` is entered only by the invitation flow below, and only exits back
to `active` via `accept_invitation()`.

## Permissions

`permissions` + `role_permissions` (migration 0020) — the full seeded list
(27 keys across dashboard/leads/calls/students/payments/webinars/followups/
associates/analytics/admin) and the role → permission mapping is in
[roles-and-permissions.md](./roles-and-permissions.md). `app.has_permission(key)`
is the server-side check; `src/services/auth/permissions.ts` mirrors the key
list on the frontend (hand-maintained, same reasoning as `database.ts` — no
live Postgres to generate against yet).

Permissions are a **capability** gate (can this role attempt this action at
all); RLS is a separate **scope** gate (which specific rows). Both are real
and both are server-side. An admin having `settings.manage` doesn't mean
they can touch another organization's settings — `system_settings_write`
still checks `organization_id = app.current_organization_id()` independently.

## Invitations

No production email provider exists yet, so this is the backend + local-dev
flow (migration 0021, `supabase/functions/invite-user`):

1. Admin (or franchise/sub_franchise, scoped to their own subtree) calls
   `invite-user` (or directly `public.create_invitation(email, role,
   org_unit_id)`), which creates an `invitations` row and, via
   `auth.admin.inviteUserByEmail`, a real `auth.users` row + sends a real
   invite email — through Inbucket locally (`http://127.0.0.1:54324`), a
   real SMTP/provider once one is configured.
2. `app.handle_new_auth_user()` fires as usual, creating a `profiles` row —
   `invite-user` immediately flips its `status` to `invited`.
3. The invitee opens the email, sets a password through Supabase's own
   recovery flow (`/reset-password` in this app — see below), which
   establishes a real session.
4. The invitee's client calls `public.accept_invitation(token)` with the raw
   token from step 1. This checks the token hash, expiry, and that the
   caller's own email matches the invitation, then creates the
   `organization_members` row and flips `profiles.status` back to `active`.

**Try it locally** without an email provider: the seed data
(`supabase/seed.sql`) includes a pending invitation for
`kavita.rao@zinmatt.dev` with the literal raw token
`dev-invite-token-kavita-0001`. Sign that email up locally (Studio's Auth
panel, or `supabase.auth.signUp`), then as that session call:

```sql
select * from public.accept_invitation('dev-invite-token-kavita-0001');
```

## Auth events → audit_logs

See migration 0022. `USER_LOGIN` and `PASSWORD_CHANGED` ride on columns
GoTrue itself updates (`auth.users.last_sign_in_at` /
`encrypted_password`) — a client session can never forge these by calling an
RPC. `ROLE_CHANGED`/`ORGANIZATION_MEMBERSHIP_*`/`USER_SUSPENDED`/
`USER_REACTIVATED`/`USER_DEACTIVATED`/`PERMISSION_CHANGED` ride on the
ordinary row changes those tables already go through. `USER_LOGOUT` is the
one event a client reports explicitly, via `public.log_auth_event` — and
that RPC's allow-list is hard-coded to just that one action, so it can't be
used to forge anything else.

## Realtime authorization

`postgres_changes` (row-level change events) already inherit every RLS
policy above for free. For private broadcast/presence channels, migration
0023 adds RLS policies on `realtime.messages` using the topic convention:

- `organization:{organization_id}` — org-wide broadcast
- `user:{user_id}` — one user
- `associate:{associate_id}` — one associate's scope (readable by them, or
  anyone whose org_unit covers them)

Not wired into the frontend in this phase (see
[events-and-automations.md](./events-and-automations.md) for why realtime
integration is deliberately deferred) — this just means the moment it is
wired in, a client can only ever subscribe to a topic these policies
actually grant.

## Frontend: real auth as an additive layer

This app's existing UI (`useAuthStore`, `currentAssociateId`, the
`associate`/`admin` role toggle) runs entirely on mock data
(`src/services/mockApi.ts`) and is used by dozens of components. Phase 2
does not rewire that — doing so would break the "don't remove existing
functionality" constraint for no reason, since there's no live Supabase
project attached to real business data yet anyway.

Instead, the real auth layer is new and parallel:

- `src/lib/supabaseClient.ts` — `isSupabaseConfigured` is `false` whenever
  `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` aren't set (true today, in
  this repo — no `.env.local` exists). Every file below no-ops or
  pass-throughs when that's the case.
- `src/services/auth/sessionService.ts` — `signInWithPassword`, `signOut`,
  `requestPasswordReset`, `updatePassword`, `fetchCurrentAccess` (calls
  `get_current_access()`), `onAuthStateChange`.
- `src/store/sessionStore.ts` — the real session (`status`: `unconfigured` /
  `loading` / `authenticated` / `unauthenticated`, plus `access`).
- `src/components/auth/RequireAuth.tsx` / `RequirePermission.tsx` — route/UI
  guards. Pass-through when unconfigured; real enforcement (on top of RLS,
  never instead of it) once wired into a route tree.
- `src/pages/marketing/Login.tsx` — the existing form now really calls
  `signInWithPassword` + `get_current_access` and redirects by role
  (`super_admin`/`admin`/`franchise`/`sub_franchise` → `/admin`,
  `associate` → `/app`) **whenever Supabase is configured**; falls back to
  the exact previous demo behavior otherwise. The "Continue as
  Associate/Admin" demo buttons are untouched.
- `src/pages/auth/ResetPassword.tsx` (new route, `/reset-password`) — real
  `resetPasswordForEmail` / `updateUser` flow.

**Known gap, not fixed in this phase**: there's no dedicated
Franchise/Sub-Franchise portal shell — only `/app` (associate) and `/admin`
exist. Those two roles land on `/admin` today. Building a third shell is a
UI task explicitly out of scope for a backend phase.

**Not yet done** (deliberately): `RequireAuth`/`RequirePermission` are not
wired into `AssociatePortalRoutes`/`AdminPortalRoutes` yet. Doing that is the
natural next step once a local Supabase project actually exists to log into
— see the Phase 2 completion report for why that's sequenced after, not
during, this phase.

## Local dev: log in as each role

Every seeded user's password is `zinmatt123` (`supabase/seed.sql`):

| Email | Role | Status |
|---|---|---|
| `superadmin@zinmatt.dev` | super_admin | active |
| `admin@zinmatt.dev` | admin | active |
| `franchise@zinmatt.dev` | franchise | active |
| `subfranchise@zinmatt.dev` | sub_franchise | active |
| `vikram.patel@zinmatt.dev` | associate | active |
| `sunita.yadav@zinmatt.dev` | associate | active |
| `rohit.kumar@zinmatt.dev` | associate | active |
| `deepika.nair@zinmatt.dev` | associate | active |
| `naveen.singh@zinmatt.dev` | associate | **suspended** |

Once `.env.local` points at a running local Supabase project (see
[local-development.md](./local-development.md)), signing in as
`naveen.singh@zinmatt.dev` is the fastest way to confirm account-status
enforcement end to end: the password still works (a session is created),
but `get_current_access()` comes back with `status: "suspended"` and
`role: null`, and every table query returns nothing.
