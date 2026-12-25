-- Simulates real client sessions by switching Postgres role to `authenticated`
-- and setting request.jwt.claims -- the same mechanism PostgREST uses, and
-- exactly what auth.uid() reads. This is how RLS gets exercised for real
-- instead of as the postgres superuser (which bypasses RLS entirely).

begin;
select plan(6);

create extension if not exists pgtap with schema extensions;

-- Two associates, each owning one lead, in the same organization.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'associate.one@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'associate.two@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'org.admin@zinmatt.dev',     extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values ('c0000000-0000-0000-0000-00000000000a', 'RLS Test Org', 'rls-test-org');
insert into org_units (id, organization_id, node_type, name) values ('c0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-00000000000a', 'organization', 'RLS Test HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('c0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'associate'),
  ('c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'associate'),
  ('c0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone) values
  ('c0000000-0000-0000-0000-00000000000c', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-000000000001', 'Owned By One', '+91 90000 00003'),
  ('c0000000-0000-0000-0000-00000000000d', 'c0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-000000000002', 'Owned By Two', '+91 90000 00004');

-- ---------------------------------------------------------------------------
-- Associate One: sees exactly their own lead, not associate Two's
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c0000000-0000-0000-0000-000000000001"}';

select is((select count(*)::int from leads), 1, 'associate one sees exactly one lead');
select is((select name from leads limit 1), 'Owned By One', 'associate one sees only their own lead');

-- RLS makes a cross-associate UPDATE a silent no-op (0 rows matched), not a
-- thrown error, so we assert on the row's unchanged value below instead of
-- expecting an exception here.
update leads set name = 'Hijacked' where id = 'c0000000-0000-0000-0000-00000000000d';
reset role;
select is((select name from leads where id = 'c0000000-0000-0000-0000-00000000000d'), 'Owned By Two', 'RLS silently blocked the cross-associate update -- name is unchanged');

-- ---------------------------------------------------------------------------
-- Associate Two: sees exactly their own lead
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c0000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from leads), 1, 'associate two sees exactly one lead');
select is((select name from leads limit 1), 'Owned By Two', 'associate two sees only their own lead');
reset role;

-- ---------------------------------------------------------------------------
-- Org admin: sees both leads
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c0000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from leads), 2, 'org admin sees every lead in the organization');
reset role;

select * from finish();
rollback;
