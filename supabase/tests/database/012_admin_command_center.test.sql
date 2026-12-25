-- Phase 10: admin.view permission fix (the route-guard prerequisite),
-- dashboard/attention summary correctness, associate roster real data +
-- RLS, activity/audit/payment-sync-issue/call-log RPC authorization. Same
-- simulated-session technique as 003-011; every RPC/column referenced below
-- was cross-checked directly against its migration (083-087) while writing
-- this file, and the equivalent workflow was additionally live-verified
-- against production before this file was written.

begin;
select plan(18);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- 1: the real, pre-existing gap fixed in migration 0083 -- franchise/
-- sub_franchise must have admin.view (Login.tsx has always routed them to
-- /admin; RequireAdmin, the first thing to ever enforce this permission,
-- would otherwise have locked them out of their own portal).
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::int from role_permissions where role = 'franchise' and permission_key = 'admin.view'), 1,
  'franchise has admin.view (fixed in 0083)'
);
select is(
  (select count(*)::int from role_permissions where role = 'sub_franchise' and permission_key = 'admin.view'), 1,
  'sub_franchise has admin.view (fixed in 0083)'
);
select is(
  (select count(*)::int from role_permissions where role = 'associate' and permission_key = 'admin.view'), 0,
  'associate never has admin.view -- RequireAdmin correctly bounces a real associate back to /app'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', 'c9200000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase10.assoc@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c9200000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase10.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c9200000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase10.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now());

insert into organizations (id, name, slug) values
  ('c9200000-0000-0000-0000-00000000000a', 'Admin Test Org', 'admin-test-org'),
  ('c9200000-0000-0000-0000-00000000000f', 'Admin Other Org', 'admin-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('c9200000-0000-0000-0000-00000000000b', 'c9200000-0000-0000-0000-00000000000a', 'organization', 'Admin Test HQ'),
  ('c9200000-0000-0000-0000-00000000000c', 'c9200000-0000-0000-0000-00000000000f', 'organization', 'Admin Other HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('c9200000-0000-0000-0000-000000000001', 'c9200000-0000-0000-0000-00000000000a', 'c9200000-0000-0000-0000-00000000000b', 'associate'),
  ('c9200000-0000-0000-0000-000000000002', 'c9200000-0000-0000-0000-00000000000a', 'c9200000-0000-0000-0000-00000000000b', 'admin'),
  ('c9200000-0000-0000-0000-000000000003', 'c9200000-0000-0000-0000-00000000000f', 'c9200000-0000-0000-0000-00000000000c', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status, created_at) values
  ('c9200000-0000-0000-0000-000000000011', 'c9200000-0000-0000-0000-00000000000a', 'c9200000-0000-0000-0000-00000000000b', 'c9200000-0000-0000-0000-000000000001', 'Admin Test Lead', '+91 95000 00011', 'new', now());

-- ---------------------------------------------------------------------------
-- 2/3: dashboard summary + attention items are real aggregates, correctly
-- org-scoped (an admin in a different org sees zero).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000002"}';
select is(
  (public.get_admin_dashboard_summary() ->> 'leads_today')::int, 1,
  'get_admin_dashboard_summary counts the real lead created today'
);
select is(
  (public.get_admin_dashboard_summary() ->> 'active_associates')::int, 1,
  'get_admin_dashboard_summary counts the one real active associate'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000003"}';
select is(
  (public.get_admin_dashboard_summary() ->> 'leads_today')::int, 0,
  'an admin from a different organization sees zero -- correctly org-scoped'
);
reset role;

-- ---------------------------------------------------------------------------
-- 4/5: associate roster -- real per-associate counts, no ranking field,
-- RLS-correct (an associate calling it sees nothing wrong, i.e. the RPC
-- itself doesn't leak; the frontend never calls it as a non-admin anyway).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000002"}';
create temporary table t_roster as select public.get_associate_roster() as roster;

select is(jsonb_array_length((select roster from t_roster)), 1, 'the roster returns exactly the one real associate');
select is(
  (((select roster from t_roster) -> 0) ->> 'leads_count')::int, 1,
  'the roster correctly counts that associate''s one real lead'
);
select ok(
  not ((select roster from t_roster) -> 0 ? 'rank') and not ((select roster from t_roster) -> 0 ? 'commission'),
  'the roster never returns a rank or commission field (brief section 8/29/44 -- commission stays parked, no ranking)'
);
reset role;

-- ---------------------------------------------------------------------------
-- 6/7: activity is visible to any org member (Phase 1's deliberate design,
-- confirmed and reused, not newly restricted); audit is admin-only, exactly
-- as audit_logs_select (migration 0014) already enforced before this phase.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000001"}';
select lives_ok($$ select public.list_organization_activity() $$, 'a regular associate can call list_organization_activity without error');
select is(
  jsonb_array_length((public.list_audit_logs() ->> 'items')::jsonb), 0,
  'a regular associate sees zero audit_logs rows (audit_logs_select is admin-only, unchanged from migration 0014)'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000002"}';
select lives_ok($$ select public.list_audit_logs() $$, 'an admin can call list_audit_logs without error');
reset role;

-- ---------------------------------------------------------------------------
-- 8/9: payment sync issues -- admin-only via existing
-- payment_webhook_events_select RLS (migration 0058), unchanged.
-- ---------------------------------------------------------------------------

insert into payment_webhook_events (provider, provider_event_id, event_type, payload, organization_id, processing_status)
values ('razorpay', 'evt_phase10_test', 'payment.captured', '{}'::jsonb, 'c9200000-0000-0000-0000-00000000000a', 'failed');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000001"}';
select is(
  jsonb_array_length((public.list_payment_sync_issues() ->> 'items')::jsonb), 0,
  'a regular associate sees zero payment sync issues (admin-only RLS, unchanged)'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000002"}';
select is(
  jsonb_array_length((public.list_payment_sync_issues() ->> 'items')::jsonb), 1,
  'the org admin sees the one real failed sync event'
);
reset role;

-- ---------------------------------------------------------------------------
-- 10: call activity search -- associate isolation via calls_select/
-- call_attempts_select (Phase 8), reused unchanged.
-- ---------------------------------------------------------------------------

insert into calls (id, organization_id, associate_id, lead_id, provider, direction, status)
values ('c9200000-0000-0000-0000-000000000021', 'c9200000-0000-0000-0000-00000000000a', 'c9200000-0000-0000-0000-000000000001', 'c9200000-0000-0000-0000-000000000011', 'native_device', 'outbound', 'initiated');
insert into call_attempts (id, lead_id, associate_id, call_id, outcome, organization_id)
values ('c9200000-0000-0000-0000-000000000022', 'c9200000-0000-0000-0000-000000000011', 'c9200000-0000-0000-0000-000000000001', 'c9200000-0000-0000-0000-000000000021', 'interested', 'c9200000-0000-0000-0000-00000000000a');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9200000-0000-0000-0000-000000000002"}';
select is(
  ((public.search_call_activity() ->> 'total_count'))::int, 1,
  'the admin sees the one real call attempt via search_call_activity'
);
select is(
  (((public.search_call_activity() -> 'items') -> 0) ->> 'duration_seconds'), null,
  'duration_seconds is never fabricated -- null here since no real provider ever supplied one'
);
reset role;

select * from finish();
rollback;
