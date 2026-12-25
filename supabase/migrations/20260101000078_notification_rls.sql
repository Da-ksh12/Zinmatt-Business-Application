-- ---------------------------------------------------------------------------
-- RLS for the three new tables. notifications_select/_update and
-- notification_preferences_all (migration 0014) are untouched -- personal
-- data, no admin oversight bypass added (an admin's own notifications
-- already come through the same table as their own user_id; browsing every
-- associate's personal notification feed was never asked for and would be
-- a privacy overreach the brief doesn't request).
-- ---------------------------------------------------------------------------

alter table push_subscriptions enable row level security;
alter table message_templates enable row level security;
alter table associate_warnings enable row level security;

create policy push_subscriptions_select on push_subscriptions for select using (user_id = app.current_user_id());
create policy push_subscriptions_write on push_subscriptions for all
  using (user_id = app.current_user_id()) with check (user_id = app.current_user_id());

create policy message_templates_select on message_templates for select using (
  organization_id = app.current_organization_id()
);
create policy message_templates_write on message_templates for all using (
  app.is_admin_or_above() and organization_id = app.current_organization_id()
) with check (
  app.is_admin_or_above() and organization_id = app.current_organization_id()
);

create policy associate_warnings_select on associate_warnings for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
-- No direct write policy -- warnings are only ever created via
-- public.create_associate_warning (admin-only, checked explicitly), never a
-- raw client insert/update/delete. History is permanent (brief section 6/24
-- -- "do not simply delete", extended here to warnings too).
