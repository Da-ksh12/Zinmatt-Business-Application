-- ---------------------------------------------------------------------------
-- Row Level Security. Every table gets RLS enabled; a table with no matching
-- policy default-denies (safe by construction). service_role (used by Edge
-- Functions for privileged operations) bypasses RLS entirely, per Supabase's
-- standard role attributes -- it needs no explicit policies below.
-- ---------------------------------------------------------------------------

alter table organizations enable row level security;
alter table org_units enable row level security;
alter table roles enable row level security;
alter table profiles enable row level security;
alter table organization_members enable row level security;
alter table franchise_profiles enable row level security;
alter table sub_franchise_profiles enable row level security;
alter table associate_profiles enable row level security;

alter table lead_sources enable row level security;
alter table tags enable row level security;
alter table leads enable row level security;
alter table lead_tags enable row level security;
alter table lead_notes enable row level security;
alter table lead_assignments enable row level security;

alter table webinars enable row level security;
alter table webinar_registrations enable row level security;
alter table webinar_attendance enable row level security;

alter table call_lists enable row level security;
alter table call_queue enable row level security;
alter table calls enable row level security;
alter table call_attempts enable row level security;

alter table courses enable row level security;
alter table course_curriculum_modules enable row level security;
alter table batches enable row level security;
alter table students enable row level security;
alter table student_courses enable row level security;
alter table student_progress enable row level security;

alter table payment_plans enable row level security;
alter table installments enable row level security;
alter table payments enable row level security;
alter table payment_transactions enable row level security;
alter table refunds enable row level security;

alter table bills enable row level security;
alter table bill_items enable row level security;

alter table followups enable row level security;

alter table commission_rules enable row level security;
alter table commissions enable row level security;
alter table commission_transactions enable row level security;

alter table notifications enable row level security;
alter table notification_preferences enable row level security;
alter table activity_logs enable row level security;
alter table audit_logs enable row level security;
alter table attachments enable row level security;
alter table system_settings enable row level security;

-- ===========================================================================
-- Organizations / hierarchy / identity
-- ===========================================================================

create policy organizations_select on organizations for select
  using (id = app.current_organization_id() or app.is_super_admin());

create policy organizations_write on organizations for all
  using (app.is_super_admin()) with check (app.is_super_admin());

create policy org_units_select on org_units for select
  using (app.is_super_admin() or organization_id = app.current_organization_id());

create policy org_units_write on org_units for insert with check (app.is_admin_or_above());
create policy org_units_update on org_units for update
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());
create policy org_units_delete on org_units for delete using (app.is_admin_or_above() and organization_id = app.current_organization_id());

create policy roles_select on roles for select using (true); -- static reference data, harmless to expose

create policy profiles_select_self on profiles for select using (id = auth.uid());
create policy profiles_select_scoped on profiles for select using (
  exists (
    select 1 from organization_members m
    where m.user_id = profiles.id
      and (app.is_super_admin() or app.can_access_org_unit(m.org_unit_id, m.organization_id))
  )
);
create policy profiles_update_self on profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy organization_members_select_self on organization_members for select using (user_id = auth.uid());
create policy organization_members_select_scoped on organization_members for select using (
  app.is_super_admin() or app.can_access_org_unit(org_unit_id, organization_id)
);
create policy organization_members_write on organization_members for insert with check (
  app.is_super_admin() or (app.is_admin_or_above() and organization_id = app.current_organization_id())
);
create policy organization_members_update on organization_members for update using (
  app.is_super_admin() or (app.is_admin_or_above() and organization_id = app.current_organization_id())
);
create policy organization_members_delete on organization_members for delete using (
  app.is_super_admin() or (app.is_admin_or_above() and organization_id = app.current_organization_id())
);

create policy franchise_profiles_select on franchise_profiles for select using (
  exists (select 1 from org_units u where u.id = franchise_profiles.org_unit_id
    and (app.is_super_admin() or app.can_access_org_unit(u.id, u.organization_id)))
);
create policy franchise_profiles_write on franchise_profiles for all using (app.is_admin_or_above()) with check (app.is_admin_or_above());

create policy sub_franchise_profiles_select on sub_franchise_profiles for select using (
  exists (select 1 from org_units u where u.id = sub_franchise_profiles.org_unit_id
    and (app.is_super_admin() or app.can_access_org_unit(u.id, u.organization_id)))
);
create policy sub_franchise_profiles_write on sub_franchise_profiles for all using (app.is_admin_or_above()) with check (app.is_admin_or_above());

create policy associate_profiles_select_self on associate_profiles for select using (user_id = auth.uid());
create policy associate_profiles_select_scoped on associate_profiles for select using (
  app.is_super_admin() or app.can_access_org_unit(org_unit_id, app.current_organization_id())
);
create policy associate_profiles_upsert_self on associate_profiles for insert with check (user_id = auth.uid());
create policy associate_profiles_update_self on associate_profiles for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy associate_profiles_update_scoped on associate_profiles for update using (app.is_admin_or_above());

-- ===========================================================================
-- CRM: leads
-- ===========================================================================

create policy lead_sources_select on lead_sources for select using (true);
create policy lead_sources_write on lead_sources for all using (app.is_admin_or_above()) with check (app.is_admin_or_above());

create policy tags_select on tags for select using (organization_id = app.current_organization_id());
create policy tags_write on tags for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());

create function app.owns_lead(p_lead_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from leads where id = p_lead_id and assigned_to = auth.uid());
$$;

create policy leads_select on leads for select using (
  organization_id = app.current_organization_id()
  and (assigned_to = auth.uid() or app.can_access_org_unit(org_unit_id, organization_id))
);
create policy leads_insert on leads for insert with check (
  organization_id = app.current_organization_id()
  and (assigned_to = auth.uid() or app.can_access_org_unit(org_unit_id, organization_id))
);
create policy leads_update on leads for update using (
  organization_id = app.current_organization_id()
  and (assigned_to = auth.uid() or app.can_access_org_unit(org_unit_id, organization_id))
);
create policy leads_delete on leads for delete using (app.is_admin_or_above() and organization_id = app.current_organization_id());

create policy lead_tags_select on lead_tags for select using (app.owns_lead(lead_id) or exists (
  select 1 from leads l where l.id = lead_tags.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)));
create policy lead_tags_write on lead_tags for all using (app.owns_lead(lead_id) or exists (
  select 1 from leads l where l.id = lead_tags.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)));

create policy lead_notes_select on lead_notes for select using (app.owns_lead(lead_id) or exists (
  select 1 from leads l where l.id = lead_notes.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)));
create policy lead_notes_insert on lead_notes for insert with check (app.owns_lead(lead_id) or exists (
  select 1 from leads l where l.id = lead_notes.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id)));

create policy lead_assignments_select on lead_assignments for select using (
  assigned_to = auth.uid() or exists (
    select 1 from leads l where l.id = lead_assignments.lead_id and app.can_access_org_unit(l.org_unit_id, l.organization_id))
);

-- ===========================================================================
-- Webinars -- centrally managed, org-wide visible
-- ===========================================================================

create policy webinars_select on webinars for select using (organization_id = app.current_organization_id());
create policy webinars_write on webinars for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());

create policy webinar_registrations_select on webinar_registrations for select using (
  exists (select 1 from webinars w where w.id = webinar_registrations.webinar_id and w.organization_id = app.current_organization_id())
);
create policy webinar_registrations_write on webinar_registrations for all using (
  app.is_admin_or_above() or app.owns_lead(lead_id)
);

create policy webinar_attendance_select on webinar_attendance for select using (
  exists (select 1 from webinar_registrations r join webinars w on w.id = r.webinar_id
    where r.id = webinar_attendance.registration_id and w.organization_id = app.current_organization_id())
);
create policy webinar_attendance_write on webinar_attendance for all using (app.is_admin_or_above());

-- ===========================================================================
-- Calling
-- ===========================================================================

create policy call_lists_select on call_lists for select using (organization_id = app.current_organization_id());
create policy call_lists_write on call_lists for all
  using (organization_id = app.current_organization_id()) with check (organization_id = app.current_organization_id());

create policy call_queue_select on call_queue for select using (associate_id = auth.uid() or app.is_admin_or_above());
create policy call_queue_write on call_queue for all using (associate_id = auth.uid() or app.is_admin_or_above());

create policy calls_select on calls for select using (
  app.is_admin_or_above() or exists (select 1 from call_attempts a where a.call_id = calls.id and a.associate_id = auth.uid())
);

create policy call_attempts_select on call_attempts for select using (associate_id = auth.uid() or app.is_admin_or_above());
create policy call_attempts_insert on call_attempts for insert with check (associate_id = auth.uid() or app.is_admin_or_above());

-- ===========================================================================
-- Students
-- ===========================================================================

create policy courses_select on courses for select using (organization_id = app.current_organization_id());
create policy courses_write on courses for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());

create policy curriculum_modules_select on course_curriculum_modules for select using (
  exists (select 1 from courses c where c.id = course_curriculum_modules.course_id and c.organization_id = app.current_organization_id())
);
create policy curriculum_modules_write on course_curriculum_modules for all using (app.is_admin_or_above());

create policy batches_select on batches for select using (
  exists (select 1 from courses c where c.id = batches.course_id and c.organization_id = app.current_organization_id())
);
create policy batches_write on batches for all using (app.is_admin_or_above());

create function app.owns_student(p_student_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from students where id = p_student_id and associate_id = auth.uid());
$$;

create policy students_select on students for select using (
  organization_id = app.current_organization_id()
  and (associate_id = auth.uid() or app.can_access_org_unit(org_unit_id, organization_id))
);
create policy students_insert on students for insert with check (organization_id = app.current_organization_id());
create policy students_update on students for update using (
  organization_id = app.current_organization_id()
  and (associate_id = auth.uid() or app.can_access_org_unit(org_unit_id, organization_id))
);

create policy student_courses_select on student_courses for select using (
  app.owns_student(student_id) or exists (
    select 1 from students s where s.id = student_courses.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))
);
create policy student_courses_write on student_courses for all using (
  app.owns_student(student_id) or app.is_admin_or_above()
);

create policy student_progress_select on student_progress for select using (
  exists (select 1 from student_courses sc where sc.id = student_progress.student_course_id and
    (app.owns_student(sc.student_id) or exists (select 1 from students s where s.id = sc.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))))
);
create policy student_progress_write on student_progress for all using (
  exists (select 1 from student_courses sc where sc.id = student_progress.student_course_id and
    (app.owns_student(sc.student_id) or app.is_admin_or_above()))
);

-- ===========================================================================
-- Payments (installments/payments/transactions/refunds all inherit access
-- from the student_course -> student ownership chain)
-- ===========================================================================

create function app.can_access_student_course(p_student_course_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from student_courses sc join students s on s.id = sc.student_id
    where sc.id = p_student_course_id
      and (s.associate_id = auth.uid() or app.can_access_org_unit(s.org_unit_id, s.organization_id))
  );
$$;

create policy payment_plans_select on payment_plans for select using (app.can_access_student_course(student_course_id));
create policy payment_plans_write on payment_plans for all using (app.can_access_student_course(student_course_id));

create policy installments_select on installments for select using (
  exists (select 1 from payment_plans p where p.id = installments.payment_plan_id and app.can_access_student_course(p.student_course_id))
);
create policy installments_write on installments for all using (
  app.is_admin_or_above() or exists (select 1 from payment_plans p where p.id = installments.payment_plan_id and app.can_access_student_course(p.student_course_id))
);

create policy payments_select on payments for select using (app.can_access_student_course(student_course_id));
-- No direct insert policy: payments are created exclusively through
-- app.record_payment() (SECURITY DEFINER, bypasses RLS by design).

create policy payment_transactions_select on payment_transactions for select using (
  exists (select 1 from payments p where p.id = payment_transactions.payment_id and app.can_access_student_course(p.student_course_id))
);

create policy refunds_select on refunds for select using (
  exists (select 1 from payments p where p.id = refunds.payment_id and app.can_access_student_course(p.student_course_id))
);
create policy refunds_insert on refunds for insert with check (app.is_admin_or_above());

-- ===========================================================================
-- Billing
-- ===========================================================================

create policy bills_select on bills for select using (app.can_access_student_course(student_course_id));
create policy bills_write on bills for all using (app.can_access_student_course(student_course_id));

create policy bill_items_select on bill_items for select using (
  exists (select 1 from bills b where b.id = bill_items.bill_id and app.can_access_student_course(b.student_course_id))
);
create policy bill_items_write on bill_items for all using (
  exists (select 1 from bills b where b.id = bill_items.bill_id and app.can_access_student_course(b.student_course_id))
);

-- ===========================================================================
-- Follow-ups
-- ===========================================================================

create policy followups_select on followups for select using (
  associate_id = auth.uid() or app.can_access_org_unit(
    (select org_unit_id from leads where id = followups.lead_id
     union all select org_unit_id from students where id = followups.student_id limit 1),
    organization_id
  )
);
create policy followups_write on followups for all using (associate_id = auth.uid() or app.is_admin_or_above());

-- ===========================================================================
-- Commission engine -- rule configuration is admin-only; associates can see
-- (never edit) their own accrued commissions.
-- ===========================================================================

create policy commission_rules_select on commission_rules for select using (organization_id = app.current_organization_id());
create policy commission_rules_write on commission_rules for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());

create policy commissions_select on commissions for select using (
  associate_id = auth.uid() or (app.is_admin_or_above() and organization_id = app.current_organization_id())
);

create policy commission_transactions_select on commission_transactions for select using (
  exists (select 1 from commissions c where c.id = commission_transactions.commission_id
    and (c.associate_id = auth.uid() or app.is_admin_or_above()))
);
create policy commission_transactions_write on commission_transactions for all using (app.is_admin_or_above());

-- ===========================================================================
-- System
-- ===========================================================================

create policy notifications_select on notifications for select using (user_id = auth.uid());
create policy notifications_update on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy notification_preferences_all on notification_preferences for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Every org member sees org-wide activity (mirrors the existing "Recent
-- Activity" UI feed); tighten to app.is_admin_or_above() if that feed becomes
-- admin-only later.
create policy activity_logs_select on activity_logs for select using (
  organization_id = app.current_organization_id()
);

create policy audit_logs_select on audit_logs for select using (app.is_admin_or_above() and organization_id = app.current_organization_id());

create policy attachments_select on attachments for select using (organization_id = app.current_organization_id());
create policy attachments_insert on attachments for insert with check (organization_id = app.current_organization_id() and uploaded_by = auth.uid());
create policy attachments_delete on attachments for delete using (uploaded_by = auth.uid() or app.is_admin_or_above());

create policy system_settings_select on system_settings for select using (
  organization_id is null or organization_id = app.current_organization_id()
);
create policy system_settings_write on system_settings for all
  using (app.is_admin_or_above() and (organization_id is null or organization_id = app.current_organization_id()))
  with check (organization_id = app.current_organization_id());
