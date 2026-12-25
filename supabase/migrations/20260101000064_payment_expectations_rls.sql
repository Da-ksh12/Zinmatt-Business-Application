-- ---------------------------------------------------------------------------
-- RLS for payment_expectations -- same shape as followups_select/_write
-- (migration 0025's fixed, status-gated version): associate_id ownership or
-- org-unit access via the student's own org_unit, using app.current_user_id()
-- (never raw auth.uid()) so a suspended associate can't keep access through
-- direct ownership.
-- ---------------------------------------------------------------------------

alter table payment_expectations enable row level security;

create policy payment_expectations_select on payment_expectations for select using (
  associate_id = app.current_user_id() or exists (
    select 1 from students s where s.id = payment_expectations.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id)
  )
);
create policy payment_expectations_write on payment_expectations for all using (
  associate_id = app.current_user_id() or app.is_admin_or_above()
);
