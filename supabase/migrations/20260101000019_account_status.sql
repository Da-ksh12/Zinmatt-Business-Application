-- ---------------------------------------------------------------------------
-- Phase 2: account status lifecycle.
--
-- `profiles.is_active` (from migration 0002) is left in place untouched --
-- nothing reads it today (grep confirms) and dropping a column nobody asked
-- to remove isn't worth the churn. `status` below is the real lifecycle the
-- brief asks for (ACTIVE / INVITED / SUSPENDED / DEACTIVATED) and is what
-- `app.current_membership()` is updated to actually gate on.
-- ---------------------------------------------------------------------------

create type profile_status as enum ('active', 'invited', 'suspended', 'deactivated');

alter table profiles add column status profile_status not null default 'active';
alter table profiles add column last_login_at timestamptz;

comment on column profiles.status is
  'Account lifecycle. INVITED = auth user exists (via admin invite) but has not '
  'accepted yet; ACTIVE = normal access; SUSPENDED/DEACTIVATED = auth session '
  'can still exist, but app.current_membership() below returns nothing, which '
  'RLS relies on everywhere access is decided -- never delete a user, flip this.';

-- ---------------------------------------------------------------------------
-- The single chokepoint: every RLS helper (current_organization_id,
-- current_role, current_org_unit_id, has_min_role, is_super_admin, ...) is
-- built on top of app.current_membership(). Requiring an active profile
-- status here means a suspended/deactivated account loses all application
-- access everywhere in one place, with no need to touch a single policy.
--
-- Deliberately NOT touched: `profiles_select_self` / `profiles_update_self`
-- (migration 0014) key off `id = auth.uid()` directly, not this function, so
-- a suspended user can still read their own profile row -- enough for the
-- frontend to show "your account is suspended", not enough to see anything
-- else.
-- ---------------------------------------------------------------------------

create or replace function app.current_membership()
returns organization_members
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.* from organization_members m
  join profiles p on p.id = m.user_id
  where m.user_id = auth.uid()
    and m.is_active
    and p.status = 'active'
  order by m.created_at asc
  limit 1;
$$;
