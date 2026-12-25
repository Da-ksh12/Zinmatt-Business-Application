-- Phase 2: permission resolution, account-status enforcement, and the
-- invitation accept flow. Same simulated-session technique as
-- 003_rls_role_scoping.test.sql -- `set local role authenticated` +
-- `request.jwt.claims` is exactly what PostgREST does for a real request.

begin;
select plan(12);

create extension if not exists pgtap with schema extensions;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase2.associate@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase2.suspendee@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase2.admin@zinmatt.dev',     extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'invitee.test@zinmatt.dev',     extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values ('d0000000-0000-0000-0000-00000000000a', 'Auth Test Org', 'auth-test-org');
insert into org_units (id, organization_id, node_type, name) values ('d0000000-0000-0000-0000-00000000000b', 'd0000000-0000-0000-0000-00000000000a', 'organization', 'Auth Test HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b', 'associate'),
  ('d0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b', 'associate'),
  ('d0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone) values
  ('d0000000-0000-0000-0000-00000000000c', 'd0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-00000000000b', 'd0000000-0000-0000-0000-000000000002', 'Owned By Suspendee', '+91 90000 00005');

-- ---------------------------------------------------------------------------
-- Permission resolution
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000001"}';
select ok((select app.has_permission('leads.create')), 'associate has leads.create');
select ok(not (select app.has_permission('settings.manage')), 'associate does not have settings.manage');
select is((select get_current_access() ->> 'role'), 'associate', 'get_current_access reports the associate role');
select ok((select (get_current_access() -> 'permissions') ? 'leads.create'), 'get_current_access permission list includes leads.create');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000003"}';
select ok((select app.has_permission('settings.manage')), 'admin has settings.manage');
reset role;

-- ---------------------------------------------------------------------------
-- Account status: suspending a profile removes access everywhere, including
-- to a lead the associate directly owns (the migration 0025 fix -- ownership
-- checks now route through app.current_user_id(), not raw auth.uid()).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from leads), 1, 'associate sees their own lead while active');
reset role;

update profiles set status = 'suspended' where id = 'd0000000-0000-0000-0000-000000000002';

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from leads), 0, 'suspended associate no longer sees the lead they own');
select is((select app.current_role()), null::app_role, 'suspended associate resolves to no role at all');
reset role;

select is(
  (select action from audit_logs where table_name = 'profiles' and record_id = 'd0000000-0000-0000-0000-000000000002' order by created_at desc limit 1),
  'USER_SUSPENDED',
  'suspending a profile writes a USER_SUSPENDED audit_logs row'
);

-- ---------------------------------------------------------------------------
-- Invitation flow: admin invites, invitee (already authenticated, matching
-- email) accepts.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000003"}';
create temporary table tmp_invite as
  select * from public.create_invitation('invitee.test@zinmatt.dev', 'associate', 'd0000000-0000-0000-0000-00000000000b');
reset role;

select isnt((select token from tmp_invite), null, 'create_invitation returns a raw token');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"d0000000-0000-0000-0000-000000000004"}';
select is(
  (select role from public.accept_invitation((select token from tmp_invite))),
  'associate'::app_role,
  'invitee accepts the invitation and is granted an associate membership'
);
reset role;

select is(
  (select status from invitations where id = (select invitation_id from tmp_invite)),
  'accepted'::invitation_status,
  'invitation is marked accepted'
);

select * from finish();
rollback;
