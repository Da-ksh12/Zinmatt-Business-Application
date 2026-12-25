# Roles and Permissions

## The hierarchy

```
super_admin           -- platform-wide, every organization
  admin                -- everything within one organization
    franchise           -- its org_unit and everything beneath it
      sub_franchise       -- its org_unit and everything beneath it
        associate           -- only rows it directly owns
```

`roles.level` encodes this ordering (0 = most authority). `app.has_min_role(p_role)`
compares levels, so "is this caller at least an admin" is
`app.has_min_role('admin')` regardless of whether they're actually admin,
franchise-owner-acting-as-admin, or super_admin.

A user's role is **not** stored on `profiles` — it lives in
`organization_members.role`, one row per (user, organization). This is
deliberate: `profiles` is self-editable (the "My Profile" screen), and if
`role` lived there, a user updating their own profile row would be able to
promote themselves. Only `admin`+ can write to `organization_members`
(see the RLS policies in migration 14).

## How access is decided (RLS, not frontend filtering)

Every table that carries `organization_id`/`org_unit_id` or a direct owner
column (`assigned_to`, `associate_id`) is scoped by a small number of SQL
helper functions defined in
[20260101000012_functions_triggers_and_events.sql](../supabase/migrations/20260101000012_functions_triggers_and_events.sql):

| Function | Answers |
|---|---|
| `app.current_organization_id()` | Which organization is the caller in? |
| `app.current_role()` | What's their role in it? |
| `app.current_org_unit_id()` | Where do they sit in the org_units tree? |
| `app.has_min_role(role)` | Are they at least this senior? |
| `app.org_unit_is_within(ancestor, node)` | Is `node` the same as or beneath `ancestor` in the tree? |
| `app.can_access_org_unit(org_unit_id, organization_id)` | The actual RLS predicate: super_admin → true; admin → true if same org; franchise/sub_franchise → true if `org_unit_id` is within their own node; associate → always false here (associates are scoped by direct ownership instead, checked separately per table) |

Every RLS policy in the schema is built from these five functions plus a
direct ownership check (`assigned_to = auth.uid()`, `associate_id = auth.uid()`,
or an `EXISTS` join up to whichever row actually carries ownership for child
tables like `lead_notes` or `installments`). There is no path in this schema
where a franchise or associate's visibility depends on something the
frontend chose not to render — a request that isn't allowed returns zero
rows or a policy violation, not a hidden button.

## Practical read/write matrix

| Table (representative) | associate | sub_franchise / franchise | admin+ |
|---|---|---|---|
| `leads` | own (`assigned_to`) | within their org_unit subtree | all in org |
| `students` | own (`associate_id`) | within their org_unit subtree | all in org |
| `payments` (read) | via owned student | via owned student | all in org |
| `payments` (write) | never directly — only through `record_payment()` | same | same |
| `organization_members` | own row only | within subtree | all in org, can change roles |
| `commission_rules` | read-only, org-wide | read-only | full read/write |
| `activity_logs` | org-wide read | org-wide read | org-wide read |
| `audit_logs` | no access | no access | org-wide read |

## Testing this locally

`supabase/tests/database/003_rls_role_scoping.test.sql` simulates two
associates and an admin in the same organization by switching
`role`/`request.jwt.claims` mid-transaction (the same mechanism PostgREST
uses for a real request) and asserts:

- Each associate sees exactly their own lead, never the other's.
- An associate's attempt to update another associate's lead is a silent
  no-op (RLS filters the `UPDATE`'s `WHERE` clause — it's not an exception,
  it's zero rows affected, which the test asserts directly).
- The org admin sees both.

Run it with `supabase test db` (see [local-development.md](./local-development.md)).

## Permissions (Phase 2)

Role/org-scope (above) answers "which rows"; `permissions`/`role_permissions`
(migration 0020) answers "which actions at all" — a separate, additive gate
checked via `app.has_permission(key)`. Full architecture, invitation flow,
account status, and the frontend session layer are in
[authentication.md](./authentication.md); the seeded mapping:

| Category | Keys | associate | sub_franchise | franchise | admin / super_admin |
|---|---|---|---|---|---|
| dashboard | `dashboard.view` | ✓ | ✓ | ✓ | ✓ |
| leads | `leads.view/create/update` | ✓ | ✓ | ✓ | ✓ |
| leads | `leads.assign` | – | ✓ | ✓ | ✓ |
| leads | `leads.import/export` | – | – | ✓ | ✓ |
| leads | `leads.delete` | – | – | – | ✓ |
| calls | `calls.view/create/update` | ✓ | ✓ | ✓ | ✓ |
| calls | `calls.manage_queue` | – | ✓ | ✓ | ✓ |
| students | `students.view/create/update` | ✓ | ✓ | ✓ | ✓ |
| payments | `payments.view/create` | ✓ | ✓ | ✓ | ✓ |
| payments | `payments.update/refund` | – | – | – | ✓ |
| webinars | `webinars.view` | ✓ | ✓ | ✓ | ✓ |
| webinars | `webinars.create/update/delete` | – | – | – | ✓ |
| followups | `followups.view/create/update/complete` | ✓ | ✓ | ✓ | ✓ |
| followups | `followups.assign` (Phase 5, migration 0052 — reassign to another associate) | – | ✓ | ✓ | ✓ |
| associates | `associates.view/update` | – | ✓ | ✓ | ✓ |
| associates | `associates.create` | – | – | ✓ | ✓ |
| associates | `associates.suspend` | – | – | – | ✓ |
| analytics | `analytics.view` | ✓ | ✓ | ✓ | ✓ |
| admin | `admin.view`, `audit_logs.view`, `settings.manage` | – | – | – | ✓ |

super_admin and admin hold every key as explicit `role_permissions` rows
(not a hidden bypass) — see migration 0020 for why that was a deliberate
choice.

## Webinar permissions (Phase 4)

`webinars.publish/cancel/archive/assign_leads/view_analytics/
manage_associates` (admin+, franchise/sub_franchise also get
view_analytics/assign_leads) and `webinars.work/add_leads/
view_assigned_leads/update_lead_activity` (associate) — migration 0042. See
[webinar-management.md](./webinar-management.md) for the full lifecycle and
why create/publish/cancel/archive stay behind `app.is_admin_or_above()` as a
role-level rule, not just a permission grant.

## Seeded local test accounts

All seeded users use the password `zinmatt123` (see `supabase/seed.sql`):

| Email | Role |
|---|---|
| `superadmin@zinmatt.dev` | super_admin |
| `admin@zinmatt.dev` | admin |
| `franchise@zinmatt.dev` | franchise (Rajasthan) |
| `subfranchise@zinmatt.dev` | sub_franchise (Jaipur) |
| `vikram.patel@zinmatt.dev` | associate |
| `sunita.yadav@zinmatt.dev` | associate |
| `rohit.kumar@zinmatt.dev` | associate |
| `deepika.nair@zinmatt.dev` | associate |
| `naveen.singh@zinmatt.dev` | associate, seeded **suspended** (see [authentication.md](./authentication.md)) |
