-- ---------------------------------------------------------------------------
-- Phase 4 permissions. webinars.view/create/update/delete already existed
-- (Phase 2, migration 0020, already admin+-only); this adds the finer-grained
-- keys the brief names for the workflow this phase actually builds.
-- ---------------------------------------------------------------------------

insert into permissions (key, category, label) values
  ('webinars.publish',            'webinars', 'Publish webinars'),
  ('webinars.cancel',              'webinars', 'Cancel webinars'),
  ('webinars.archive',             'webinars', 'Archive webinars'),
  ('webinars.assign_leads',        'webinars', 'Assign webinar leads to associates'),
  ('webinars.view_analytics',      'webinars', 'View webinar analytics'),
  ('webinars.manage_associates',   'webinars', 'Manage associate access to webinars'),
  ('webinars.work',                'webinars', 'Select and work a webinar'),
  ('webinars.add_leads',           'webinars', 'Add leads to a webinar'),
  ('webinars.view_assigned_leads', 'webinars', 'View own assigned webinar leads'),
  ('webinars.update_lead_activity','webinars', 'Update activity on webinar leads');

-- super_admin/admin: every permission gets an explicit row (migration 0020's
-- reasoning still applies -- no hidden role-based bypass, role_permissions
-- stays the single source of truth).
insert into role_permissions (role, permission_key)
  select 'super_admin'::app_role, key from permissions where key like 'webinars.%'
    and not exists (select 1 from role_permissions where role = 'super_admin' and permission_key = permissions.key)
  union all
  select 'admin'::app_role, key from permissions where key like 'webinars.%'
    and not exists (select 1 from role_permissions where role = 'admin' and permission_key = permissions.key);

insert into role_permissions (role, permission_key) values
  ('franchise', 'webinars.view_analytics'),
  ('franchise', 'webinars.assign_leads'),
  ('sub_franchise', 'webinars.view_analytics'),
  ('sub_franchise', 'webinars.assign_leads'),
  ('associate', 'webinars.work'),
  ('associate', 'webinars.add_leads'),
  ('associate', 'webinars.view_assigned_leads'),
  ('associate', 'webinars.update_lead_activity');

-- ---------------------------------------------------------------------------
-- Tighten webinars_select (migration 0014): a draft is admin-only
-- configuration in progress -- it never becomes "available to associates"
-- (brief, section 1) until published. Associates/franchise/sub_franchise
-- see everything from 'published' onward; admin+ sees drafts too.
-- ---------------------------------------------------------------------------

drop policy webinars_select on webinars;
create policy webinars_select on webinars for select using (
  organization_id = app.current_organization_id()
  and (app.is_admin_or_above() or status <> 'draft')
);

-- Compliance audit trail for admin-only webinar configuration changes --
-- same trigger already used for leads/students/payments (migration 0018).
create trigger audit_webinars
  after update on webinars
  for each row execute function app.audit_row_change();
