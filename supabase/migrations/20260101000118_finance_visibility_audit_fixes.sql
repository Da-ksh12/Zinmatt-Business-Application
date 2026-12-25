-- ---------------------------------------------------------------------------
-- Systematic sweep for the same gap caught twice already (migrations
-- 0116/0117): every table a Finance-facing RPC touches needs its own
-- explicit finance branch -- can_access_student_course alone does not
-- propagate to tables that don't call it. Two more found by direct testing:
--   - organization_members: get_associate_roster's own FROM table -- without
--     this, Finance's Commission/Manual Payment associate list came back
--     completely empty (only its own membership row was visible).
--   - payment_expectations: get_finance_dashboard_summary's
--     pending_collections sum silently returned less than the real number.
-- Same narrow, read-only pattern each time.
-- ---------------------------------------------------------------------------

drop policy organization_members_select_scoped on organization_members;
create policy organization_members_select_scoped on organization_members for select using (
  app.is_super_admin()
  or app.can_access_org_unit(org_unit_id, organization_id)
  or (organization_id = app.current_organization_id() and app.has_permission('finance.payments.view'))
);

drop policy payment_expectations_select on payment_expectations;
create policy payment_expectations_select on payment_expectations for select using (
  associate_id = app.current_user_id()
  or exists (select 1 from students s where s.id = payment_expectations.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))
  or exists (select 1 from students s where s.id = payment_expectations.student_id and s.organization_id = app.current_organization_id() and app.has_permission('finance.payments.view'))
);
