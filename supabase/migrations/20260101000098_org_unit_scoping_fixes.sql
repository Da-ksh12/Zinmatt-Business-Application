-- ---------------------------------------------------------------------------
-- Franchise hierarchy milestone, part 1: close the org_unit scoping gaps
-- found while auditing every table a franchise/sub_franchise account would
-- touch. franchise/sub_franchise roles (and app.can_access_org_unit /
-- app.org_unit_is_within) have existed since migration 0002 and are already
-- wired correctly into leads/students/student_courses/followups/
-- payment_expectations/associate_profiles/organization_members RLS -- this
-- migration does not touch any of those, they are already correct.
--
-- What's actually broken: calls/call_queue/call_sessions/call_attempts and
-- the unreconciled branch of payments have no org_unit column of their own
-- (only associate_id), so their RLS policies were written as
-- `app.can_access_org_unit(null, organization_id)`. Since
-- can_access_org_unit's franchise/sub_franchise branch requires
-- `p_org_unit_id is not null`, passing a literal null makes that branch
-- always false -- a franchise/sub_franchise account could see NONE of its
-- team's calls/queue/sessions, and none of its team's unreconciled Razorpay
-- payments (the opposite of a leak: real, currently-live data invisible to
-- a role that should see it).
--
-- activity_logs_select is a different kind of gap: it was a deliberate
-- Phase 1 decision that every org member sees the WHOLE organization's
-- activity feed (see its own comment in migration 0014). That was fine when
-- only associate/admin existed; with franchise/sub_franchise it would leak
-- other franchises' business activity to anyone who can reach it. Tightened
-- to self/admin/subtree, matching every other feed in this schema.
-- ---------------------------------------------------------------------------

-- Resolves the org_unit any organization member (associate, franchise
-- owner, sub_franchise owner -- anyone with an organization_members row)
-- sits at. This is the one thing calls/call_queue/call_sessions/
-- call_attempts/payments/activity_logs need and don't have as a column of
-- their own.
create function app.member_org_unit_id(p_user_id uuid, p_organization_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select org_unit_id from organization_members
  where user_id = p_user_id and organization_id = p_organization_id;
$$;

comment on function app.member_org_unit_id is
  'org_unit_id of a specific member, for RLS policies on tables that only '
  'carry associate_id/actor_id (no org_unit_id column of their own). Never '
  'call with an untrusted organization_id -- always app.current_organization_id() '
  'or a value already checked against it.';

-- ---------------------------------------------------------------------------
-- Calling engine: real org_unit resolved via the row's own associate_id,
-- replacing the literal null every one of these policies passed before.
-- ---------------------------------------------------------------------------

drop policy call_queue_select on call_queue;
drop policy call_queue_write on call_queue;

create policy call_queue_select on call_queue for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);
create policy call_queue_write on call_queue for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);

drop policy calls_select on calls;
drop policy calls_write on calls;

create policy calls_select on calls for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);
create policy calls_write on calls for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);

drop policy call_attempts_select on call_attempts;

create policy call_attempts_select on call_attempts for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);
-- call_attempts_insert (own row only) is unaffected, left as migration 0071 defined it.

drop policy call_sessions_select on call_sessions;
drop policy call_sessions_write on call_sessions;

create policy call_sessions_select on call_sessions for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);
create policy call_sessions_write on call_sessions for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id))
);

-- ---------------------------------------------------------------------------
-- Payments: the reconciled branch (app.can_access_student_course) was
-- already correct (resolves via students.org_unit_id). Only the
-- unreconciled-Razorpay-payment branch had the null bug.
-- ---------------------------------------------------------------------------

drop policy payments_select on payments;
create policy payments_select on payments for select using (
  (student_course_id is not null and app.can_access_student_course(student_course_id))
  or associate_id = app.current_user_id()
  or app.can_access_org_unit(app.member_org_unit_id(associate_id, organization_id), organization_id)
);

-- ---------------------------------------------------------------------------
-- Activity feed: was "every org member sees the whole organization" by
-- deliberate original design (migration 0014's own comment) -- too broad
-- now that franchise/sub_franchise exist. Scoped by the actor who performed
-- the action, same shape as everything else here.
-- ---------------------------------------------------------------------------

drop policy activity_logs_select on activity_logs;
create policy activity_logs_select on activity_logs for select using (
  organization_id = app.current_organization_id()
  and (
    actor_id = app.current_user_id()
    or app.is_admin_or_above()
    or app.can_access_org_unit(app.member_org_unit_id(actor_id, organization_id), organization_id)
  )
);

comment on policy activity_logs_select on activity_logs is
  'Tightened from "any org member sees everything" (migration 0014) once '
  'franchise/sub_franchise existed as real roles: self, admin-or-above '
  '(org-wide), or a franchise/sub_franchise whose subtree contains the '
  'actor. No associate-facing UI reads this table today (only /admin/activity '
  'does, gated by admin.view) so this is not a behavior change for any '
  'existing screen -- only for the franchise/sub_franchise scoping this '
  'milestone adds.';
