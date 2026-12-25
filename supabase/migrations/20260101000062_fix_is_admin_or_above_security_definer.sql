-- ---------------------------------------------------------------------------
-- Real, pre-existing bug found while testing Phase 6 RLS against production
-- (not introduced by Phase 6, but affecting every phase back to migration
-- 0012): app.is_admin_or_above() and app.is_super_admin() were the only two
-- functions in the app.current_role()/has_min_role() family missing
-- `security definer` -- every sibling (current_role, has_min_role,
-- can_access_org_unit, owns_lead, owns_student, can_access_student_course,
-- current_user_id, current_organization_id) already has it.
--
-- Because they're simple `language sql stable` one-liners, Postgres inlines
-- their body into the calling query. When one of them is referenced
-- DIRECTLY inside an RLS policy's USING clause (roughly 26 policies do this,
-- e.g. student_courses_write, leads_update, webinar/followup/payment
-- policies), that inlined reference to app.has_min_role()/app.current_role()
-- is evaluated in the QUERYING ROLE's own security context, not a definer's
-- -- and neither `anon` nor `authenticated` has USAGE on schema `app`
-- (intentionally: app is internal plumbing, never exposed directly). Result:
-- "permission denied for schema app" for any caller whose row access can
-- only be justified through the admin-override branch of an OR'd policy
-- (an admin viewing/managing a row they do not personally own -- the exact
-- scenario admin oversight exists for), rather than the intended false/empty
-- result for a non-admin, or true for an admin.
--
-- Caught here because student_courses_write ("for all", so it also applies
-- to SELECT) OR's owns_student(...) with is_admin_or_above(); testing as an
-- admin who did NOT already own the row via the first branch forced
-- evaluation into the second, broken branch. When calling code happened to
-- satisfy an earlier OR-branch first (e.g. direct ownership), Postgres's
-- left-to-right short-circuiting meant this was never reached -- which is
-- exactly why it went uncaught through five prior phases.
--
-- Fix: add security definer + set search_path, matching every sibling
-- function. This only ever adds correctness (the two paths that already
-- worked -- an admin who owns the row, or a call from within another
-- SECURITY DEFINER RPC -- are unaffected); it fixes every admin-oversight
-- RLS path that was silently broken.
-- ---------------------------------------------------------------------------

create or replace function app.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select app.current_role() = 'super_admin';
$$;

create or replace function app.is_admin_or_above()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select app.has_min_role('admin');
$$;
