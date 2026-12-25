-- ---------------------------------------------------------------------------
-- Granular permission system, layered on top of (not replacing) the
-- role/level model from migration 0002. Roles decide ORG SCOPE (via
-- app.can_access_org_unit + direct ownership, enforced in RLS); permissions
-- decide CAPABILITY (can this role even attempt this action at all). Both
-- gates are real and server-side -- a frontend button being hidden is never
-- the only thing standing between a role and an action.
-- ---------------------------------------------------------------------------

create table permissions (
  key      text primary key, -- e.g. 'leads.create'
  category text not null,    -- e.g. 'leads' -- groups the frontend nav/settings UI can use
  label    text not null
);

create table role_permissions (
  role           app_role not null references roles(name),
  permission_key text not null references permissions(key) on delete cascade,
  primary key (role, permission_key)
);

create index role_permissions_permission_key_idx on role_permissions(permission_key);

insert into permissions (key, category, label) values
  ('dashboard.view',        'dashboard',  'View dashboard'),
  ('leads.view',            'leads',      'View leads'),
  ('leads.create',          'leads',      'Create leads'),
  ('leads.update',          'leads',      'Update leads'),
  ('leads.delete',          'leads',      'Delete leads'),
  ('leads.assign',          'leads',      'Reassign leads'),
  ('leads.import',          'leads',      'Import leads'),
  ('leads.export',          'leads',      'Export leads'),
  ('calls.view',            'calls',      'View calls'),
  ('calls.create',          'calls',      'Log calls'),
  ('calls.update',          'calls',      'Update calls'),
  ('calls.manage_queue',    'calls',      'Manage the call queue'),
  ('students.view',         'students',   'View students'),
  ('students.create',       'students',   'Create students'),
  ('students.update',       'students',   'Update students'),
  ('payments.view',         'payments',   'View payments'),
  ('payments.create',       'payments',   'Record payments'),
  ('payments.update',       'payments',   'Update payments'),
  ('payments.refund',       'payments',   'Issue refunds'),
  ('webinars.view',         'webinars',   'View webinars'),
  ('webinars.create',       'webinars',   'Create webinars'),
  ('webinars.update',       'webinars',   'Update webinars'),
  ('webinars.delete',       'webinars',   'Delete webinars'),
  ('followups.view',        'followups',  'View follow-ups'),
  ('followups.create',      'followups',  'Create follow-ups'),
  ('followups.update',      'followups',  'Update follow-ups'),
  ('followups.complete',    'followups',  'Complete follow-ups'),
  ('associates.view',       'associates', 'View associates'),
  ('associates.create',     'associates', 'Create associates'),
  ('associates.update',     'associates', 'Update associates'),
  ('associates.suspend',    'associates', 'Suspend/reactivate associates'),
  ('analytics.view',        'analytics',  'View analytics'),
  ('admin.view',            'admin',      'Access the admin area'),
  ('audit_logs.view',       'admin',      'View audit logs'),
  ('settings.manage',       'admin',      'Manage organization settings');

-- super_admin and admin: full capability set, explicit rows rather than a
-- hidden "role = admin => bypass" branch, so `role_permissions` stays the one
-- place that answers "what can this role do" for every role including these.
insert into role_permissions (role, permission_key)
  select 'super_admin'::app_role, key from permissions
  union all
  select 'admin'::app_role, key from permissions;

insert into role_permissions (role, permission_key) values
  ('franchise', 'dashboard.view'),
  ('franchise', 'leads.view'), ('franchise', 'leads.create'), ('franchise', 'leads.update'),
  ('franchise', 'leads.assign'), ('franchise', 'leads.import'), ('franchise', 'leads.export'),
  ('franchise', 'calls.view'), ('franchise', 'calls.create'), ('franchise', 'calls.update'), ('franchise', 'calls.manage_queue'),
  ('franchise', 'students.view'), ('franchise', 'students.create'), ('franchise', 'students.update'),
  ('franchise', 'payments.view'), ('franchise', 'payments.create'),
  ('franchise', 'webinars.view'),
  ('franchise', 'followups.view'), ('franchise', 'followups.create'), ('franchise', 'followups.update'), ('franchise', 'followups.complete'),
  ('franchise', 'associates.view'), ('franchise', 'associates.create'), ('franchise', 'associates.update'),
  ('franchise', 'analytics.view'),

  ('sub_franchise', 'dashboard.view'),
  ('sub_franchise', 'leads.view'), ('sub_franchise', 'leads.create'), ('sub_franchise', 'leads.update'), ('sub_franchise', 'leads.assign'),
  ('sub_franchise', 'calls.view'), ('sub_franchise', 'calls.create'), ('sub_franchise', 'calls.update'), ('sub_franchise', 'calls.manage_queue'),
  ('sub_franchise', 'students.view'), ('sub_franchise', 'students.create'), ('sub_franchise', 'students.update'),
  ('sub_franchise', 'payments.view'), ('sub_franchise', 'payments.create'),
  ('sub_franchise', 'webinars.view'),
  ('sub_franchise', 'followups.view'), ('sub_franchise', 'followups.create'), ('sub_franchise', 'followups.update'), ('sub_franchise', 'followups.complete'),
  ('sub_franchise', 'associates.view'), ('sub_franchise', 'associates.update'),
  ('sub_franchise', 'analytics.view'),

  ('associate', 'dashboard.view'),
  ('associate', 'leads.view'), ('associate', 'leads.create'), ('associate', 'leads.update'),
  ('associate', 'calls.view'), ('associate', 'calls.create'), ('associate', 'calls.update'),
  ('associate', 'students.view'), ('associate', 'students.create'), ('associate', 'students.update'),
  ('associate', 'payments.view'), ('associate', 'payments.create'),
  ('associate', 'webinars.view'),
  ('associate', 'followups.view'), ('associate', 'followups.create'), ('associate', 'followups.update'), ('associate', 'followups.complete'),
  ('associate', 'analytics.view');

create function app.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from role_permissions
    where role = app.current_role() and permission_key = p_permission
  );
$$;

comment on function app.has_permission is
  'Capability check (what a role may attempt at all). Row-level scope -- '
  'which specific records that capability applies to -- is still enforced '
  'separately by each table''s RLS policy; this is additive, never a substitute.';

alter table permissions enable row level security;
alter table role_permissions enable row level security;

create policy permissions_select on permissions for select using (true); -- static reference data
create policy permissions_write on permissions for all using (app.is_super_admin()) with check (app.is_super_admin());

create policy role_permissions_select on role_permissions for select using (auth.uid() is not null);
create policy role_permissions_write on role_permissions for all using (app.is_super_admin()) with check (app.is_super_admin());
