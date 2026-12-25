-- ---------------------------------------------------------------------------
-- Closes a gap the account-status work in migration 0019 left open.
-- app.current_membership() (and everything built on it: current_role,
-- has_min_role, can_access_org_unit, ...) already returns nothing for a
-- suspended/deactivated profile. But a good number of policies from
-- migration 0014 grant access via *direct row ownership* instead --
-- `assigned_to = auth.uid()`, `associate_id = auth.uid()` -- which reads the
-- JWT's `sub` claim straight off the session and doesn't go through
-- current_membership() at all. A suspended associate who still directly owns
-- a lead would keep seeing it. This migration routes every ownership check
-- through app.current_user_id() instead, which is auth.uid() gated the same
-- way current_membership() is.
--
-- Left deliberately alone: profiles_select_self / profiles_update_self /
-- associate_profiles_select_self / notifications_select /
-- notification_preferences_all. Those are "is this literally my own row"
-- checks with no business data at stake beyond the user's own account --
-- letting a suspended user still see their own profile or past
-- notifications is the point (so the frontend can show *why* they're
-- locked out), not a gap.
-- ---------------------------------------------------------------------------

create function app.current_user_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when app.current_organization_id() is not null then auth.uid() end;
$$;

comment on function app.current_user_id is
  'auth.uid(), but null for any session without an active (status=active, '
  'membership.is_active) organization membership. Use this -- never raw '
  'auth.uid() -- for ownership-based RLS checks (assigned_to = ..., '
  'associate_id = ...), so a suspended/deactivated account cannot keep '
  'access through rows it directly owns.';

-- ---------------------------------------------------------------------------
-- Centralized ownership helpers (fixing these covers every policy that
-- calls them: lead_tags, lead_notes, webinar_registrations_write,
-- public.convert_lead_to_student, student_courses, student_progress,
-- payment_plans, installments, payments, payment_transactions, refunds,
-- bills, bill_items)
-- ---------------------------------------------------------------------------

create or replace function app.owns_lead(p_lead_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from leads where id = p_lead_id and assigned_to = app.current_user_id());
$$;

create or replace function app.owns_student(p_student_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from students where id = p_student_id and associate_id = app.current_user_id());
$$;

create or replace function app.can_access_student_course(p_student_course_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from student_courses sc join students s on s.id = sc.student_id
    where sc.id = p_student_course_id
      and (s.associate_id = app.current_user_id() or app.can_access_org_unit(s.org_unit_id, s.organization_id))
  );
$$;

-- ---------------------------------------------------------------------------
-- Policies with an inline `= auth.uid()` ownership check, not routed through
-- one of the helpers above -- swapped one for one, everything else unchanged.
-- ---------------------------------------------------------------------------

drop policy leads_select on leads;
create policy leads_select on leads for select using (
  organization_id = app.current_organization_id()
  and (assigned_to = app.current_user_id() or app.can_access_org_unit(org_unit_id, organization_id))
);

drop policy leads_insert on leads;
create policy leads_insert on leads for insert with check (
  organization_id = app.current_organization_id()
  and (assigned_to = app.current_user_id() or app.can_access_org_unit(org_unit_id, organization_id))
);

drop policy leads_update on leads;
create policy leads_update on leads for update using (
  organization_id = app.current_organization_id()
  and (assigned_to = app.current_user_id() or app.can_access_org_unit(org_unit_id, organization_id))
);

drop policy lead_assignments_select on lead_assignments;
create policy lead_assignments_select on lead_assignments for select using (
  assigned_to = app.current_user_id() or exists (
    select 1 from leads l where l.id = lead_assignments.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
);

drop policy students_select on students;
create policy students_select on students for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(org_unit_id, organization_id))
);

drop policy students_update on students;
create policy students_update on students for update using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(org_unit_id, organization_id))
);

drop policy call_queue_select on call_queue;
create policy call_queue_select on call_queue for select using (associate_id = app.current_user_id() or app.is_admin_or_above());

drop policy call_queue_write on call_queue;
create policy call_queue_write on call_queue for all using (associate_id = app.current_user_id() or app.is_admin_or_above());

drop policy call_attempts_select on call_attempts;
create policy call_attempts_select on call_attempts for select using (associate_id = app.current_user_id() or app.is_admin_or_above());

drop policy call_attempts_insert on call_attempts;
create policy call_attempts_insert on call_attempts for insert with check (associate_id = app.current_user_id() or app.is_admin_or_above());

drop policy followups_select on followups;
create policy followups_select on followups for select using (
  associate_id = app.current_user_id() or app.can_access_org_unit(
    (select org_unit_id from leads where id = followups.lead_id
     union all select org_unit_id from students where id = followups.student_id limit 1),
    organization_id
  )
);

drop policy followups_write on followups;
create policy followups_write on followups for all using (associate_id = app.current_user_id() or app.is_admin_or_above());

drop policy commissions_select on commissions;
create policy commissions_select on commissions for select using (
  associate_id = app.current_user_id() or (app.is_admin_or_above() and organization_id = app.current_organization_id())
);
