-- ---------------------------------------------------------------------------
-- RLS for the new Phase 6 tables + the one existing policy that needs
-- updating now that payments.student_course_id can be null (an unreconciled
-- Razorpay payment has no enrollment yet, so app.can_access_student_course(null)
-- would otherwise hide it from everyone, including the owning associate).
--
-- Every ownership check below uses app.current_user_id(), never raw
-- auth.uid() (migration 0025's fix: a suspended/deactivated associate must
-- not keep access through a row they directly own).
-- ---------------------------------------------------------------------------

drop policy payments_select on payments;
create policy payments_select on payments for select using (
  (student_course_id is not null and app.can_access_student_course(student_course_id))
  or associate_id = app.current_user_id()
  or app.can_access_org_unit(null, organization_id)
);

-- ---------------------------------------------------------------------------
-- razorpay_payment_links: an associate sees only their own mapped link (the
-- brief is explicit -- associates never configure or see other associates'
-- links); admin+ manages the mapping org-wide. No insert/update policy for
-- ordinary associates at all -- assignment is an admin action, enforced both
-- here and again explicitly inside the RPCs in migration 0059.
-- ---------------------------------------------------------------------------

alter table razorpay_payment_links enable row level security;

create policy razorpay_payment_links_select on razorpay_payment_links for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.is_admin_or_above())
);
create policy razorpay_payment_links_write on razorpay_payment_links for all using (
  organization_id = app.current_organization_id() and app.is_admin_or_above()
);

-- ---------------------------------------------------------------------------
-- payment_webhook_events: raw provider payloads -- admin+ only, and only once
-- an organization has been resolved for it (an event that matched no known
-- payment link has organization_id null and is visible to no one via RLS;
-- service_role, which bypasses RLS, is how the webhook function itself reads
-- and writes these regardless).
-- ---------------------------------------------------------------------------

alter table payment_webhook_events enable row level security;

create policy payment_webhook_events_select on payment_webhook_events for select using (
  organization_id is not null and organization_id = app.current_organization_id() and app.is_admin_or_above()
);

-- ---------------------------------------------------------------------------
-- organization_billing_settings + receipts
-- ---------------------------------------------------------------------------

alter table organization_billing_settings enable row level security;

create policy organization_billing_settings_select on organization_billing_settings for select using (
  organization_id = app.current_organization_id()
);
create policy organization_billing_settings_write on organization_billing_settings for all using (
  organization_id = app.current_organization_id() and app.is_admin_or_above()
);

alter table receipts enable row level security;

create policy receipts_select on receipts for select using (
  organization_id = app.current_organization_id()
  and (
    app.is_admin_or_above()
    or exists (select 1 from students s where s.id = receipts.student_id and s.associate_id = app.current_user_id())
  )
);
-- No direct insert/update policy: receipts are only created through
-- public.generate_receipt() (migration 0059, SECURITY DEFINER).
