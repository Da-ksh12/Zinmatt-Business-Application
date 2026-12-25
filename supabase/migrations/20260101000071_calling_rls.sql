-- ---------------------------------------------------------------------------
-- RLS for the calling engine. call_lists_select/_write (migration 0014) were
-- already correctly organization-scoped and are untouched. call_queue/calls/
-- call_attempts's original policies predate organization_id existing on
-- these tables at all and only ever checked "own row or admin, anywhere" --
-- app.is_admin_or_above() alone, with no organization_id predicate. That is
-- a real cross-organization visibility gap for any multi-organization
-- deployment (the same class of issue as the is_admin_or_above()
-- security-definer bug fixed in Phase 6, migration 0062, but this one is a
-- missing predicate, not a broken helper) -- fixed here now that these
-- tables carry organization_id, using the exact same
-- `organization_id = current & (own or can_access_org_unit)` shape every
-- other table in this schema already uses (leads_select, payments_select, ...).
-- `calls` additionally never had insert/update/delete policies at all
-- (nothing wrote to it before this phase); added below.
-- ---------------------------------------------------------------------------

drop policy call_queue_select on call_queue;
drop policy call_queue_write on call_queue;

create policy call_queue_select on call_queue for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
create policy call_queue_write on call_queue for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);

drop policy calls_select on calls;

create policy calls_select on calls for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
create policy calls_write on calls for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);

drop policy call_attempts_select on call_attempts;
drop policy call_attempts_insert on call_attempts;

create policy call_attempts_select on call_attempts for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
create policy call_attempts_insert on call_attempts for insert with check (
  organization_id = app.current_organization_id()
  and associate_id = app.current_user_id()
);
-- No update/delete policy on call_attempts -- call history is never edited
-- or deleted once recorded (brief section 11: "Do not allow deletion of
-- historical call records"), the same append-only posture activity_logs
-- and audit_logs already have.

alter table call_sessions enable row level security;

create policy call_sessions_select on call_sessions for select using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
create policy call_sessions_write on call_sessions for all using (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
) with check (
  organization_id = app.current_organization_id()
  and (associate_id = app.current_user_id() or app.can_access_org_unit(null, organization_id))
);
