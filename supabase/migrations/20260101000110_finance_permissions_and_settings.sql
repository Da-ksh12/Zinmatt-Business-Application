-- ---------------------------------------------------------------------------
-- Registers 'finance' as a real role (level 15 -- deliberately > admin's 10,
-- so app.is_admin_or_above()/app.has_min_role('admin') stay false for
-- finance; it is a parallel operational role, not part of the
-- admin->franchise->sub_franchise->associate authority chain) and grants it
-- exactly the permission keys the brief lists -- nothing broader. Admin/
-- super_admin already get every permission via migration 0020's blanket
-- insert, so they automatically gain these too without a separate grant.
-- ---------------------------------------------------------------------------

insert into roles (name, label, level, description) values
  ('finance', 'Finance', 15, 'Manages payments, refunds, commission transfers, and tools entitlement. Not part of the franchise authority chain and never inherits admin capability.');

insert into permissions (key, category, label) values
  ('finance.view',              'finance', 'Access the finance panel'),
  ('finance.payments.create',   'finance', 'Record manual payments'),
  ('finance.payments.view',     'finance', 'View payments and student financials'),
  ('finance.refunds.create',    'finance', 'Process refunds'),
  ('finance.refunds.view',      'finance', 'View refund history'),
  ('finance.commission.view',   'finance', 'View commission records'),
  ('finance.commission.transfer','finance','Transfer commission payouts'),
  ('finance.tools.view',        'finance', 'View tools entitlement status'),
  ('finance.tools.provide',     'finance', 'Mark tools as provided');

insert into role_permissions (role, permission_key)
  select 'super_admin'::app_role, key from permissions where category = 'finance'
  union all
  select 'admin'::app_role, key from permissions where category = 'finance'
  union all
  select 'finance'::app_role, key from permissions where category = 'finance';

-- ---------------------------------------------------------------------------
-- Two org-wide financial policy toggles, admin-configurable, living
-- alongside the existing billing settings rather than a new settings table:
--   - tools_threshold_amount: the brief's Rs 7,000 rule, kept a real column
--     (not hard-coded in a function body) so a future rate change is a
--     normal UPDATE, not a migration.
--   - commission_clawback_on_refund: the brief explicitly says not to invent
--     whether ALREADY-TRANSFERRED commission is clawed back on a refund --
--     "create the data model/status needed... flag the policy for Admin
--     configuration". Defaults to false (the conservative choice: a refund
--     always reduces PENDING/not-yet-transferred commission, but never
--     claws back money already paid out to an associate unless an admin
--     explicitly opts in).
-- ---------------------------------------------------------------------------

alter table organization_billing_settings
  add column tools_threshold_amount numeric(12,2) not null default 7000,
  add column commission_clawback_on_refund boolean not null default false;

comment on column organization_billing_settings.commission_clawback_on_refund is
  'Business-policy decision explicitly left to Admin (brief section 17): when '
  'a refund reduces the eligible revenue behind an ALREADY-transferred '
  'commission, should that transferred amount be clawed back? false '
  '(default) = only pending/untransferred commission is reduced; true = a '
  'reversal is recorded against paid commission too, which can put an '
  'associate''s running balance negative until squared by a future transfer.';
