-- Phase 3: lead creation/duplicates, RLS scoping (same org, cross org),
-- status transitions, assignment, search/filter/pagination, bulk ops,
-- import, and audit logging. Same simulated-session technique as
-- 003/004 -- `set local role authenticated` + `request.jwt.claims`.

begin;
select plan(27);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: two associates + an admin in one org, plus a second org with its
-- own admin, to prove cross-organization isolation.
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase3.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase3.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase3.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e0000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase3.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('e0000000-0000-0000-0000-00000000000a', 'Lead Test Org', 'lead-test-org'),
  ('e0000000-0000-0000-0000-00000000000f', 'Other Org', 'other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('e0000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-00000000000a', 'organization', 'Lead Test HQ'),
  ('e0000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-00000000000f', 'organization', 'Other Org HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'associate'),
  ('e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'associate'),
  ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'admin'),
  ('e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-00000000000f', 'e0000000-0000-0000-0000-00000000000c', 'admin');

-- ---------------------------------------------------------------------------
-- Creation: valid, duplicate, invalid phone, unauthorized assignment
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000001"}';

select ok(
  not ((select public.create_lead('Test Lead One', '9812300001')) ->> 'duplicate')::boolean,
  'associate creates a valid lead'
);

select ok(
  ((select public.create_lead('Test Lead One Again', '9812300001')) ->> 'duplicate')::boolean,
  'creating a second lead with the same phone is flagged as a duplicate, not silently inserted'
);

select throws_ok(
  $$ select public.create_lead('No Phone Lead', '123') $$,
  'INVALID_PHONE: "123" is not a usable phone number',
  'a too-short phone number is rejected'
);

select throws_ok(
  format($$ select public.create_lead('Assigned Elsewhere', '9812300002', p_assigned_to => %L) $$, 'e0000000-0000-0000-0000-000000000002'),
  'UNAUTHORIZED_ASSIGNMENT: not authorized to create a lead assigned to another user',
  'an associate cannot create a lead pre-assigned to a different associate'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: associate scoping, admin org-wide, cross-organization isolation
-- ---------------------------------------------------------------------------

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone) values
  ('e0000000-0000-0000-0000-000000000010', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-000000000002', 'Owned By Two', '+91 98123 00099'),
  ('e0000000-0000-0000-0000-00000000001f', 'e0000000-0000-0000-0000-00000000000f', 'e0000000-0000-0000-0000-00000000000c', 'e0000000-0000-0000-0000-000000000004', 'In Other Org', '+91 98123 00098');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from leads where assigned_to = 'e0000000-0000-0000-0000-000000000002'), 0,
  'associate one cannot see a lead owned by associate two');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from leads where organization_id = 'e0000000-0000-0000-0000-00000000000a'), 2,
  'the org admin sees every lead in their organization (the one created via create_lead + the fixture row -- the duplicate attempt created no second row)');
select is((select count(*)::int from leads where id = 'e0000000-0000-0000-0000-00000000001f'), 0,
  'the org admin cannot see a lead belonging to a different organization');
reset role;

-- ---------------------------------------------------------------------------
-- Status transitions
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000002"}';

update leads set status = 'contacted' where id = 'e0000000-0000-0000-0000-000000000010';
select is((select status from leads where id = 'e0000000-0000-0000-0000-000000000010'), 'contacted'::lead_status,
  'new -> contacted is a valid transition');

select throws_ok(
  $$ update leads set status = 'converted' where id = 'e0000000-0000-0000-0000-000000000010' $$,
  'Leads may only be converted via app.convert_lead_to_student()',
  'a direct UPDATE into converted is rejected -- only app.convert_lead_to_student() may set it'
);

update leads set status = 'wrong_number' where id = 'e0000000-0000-0000-0000-000000000010';
select throws_ok(
  $$ update leads set status = 'interested' where id = 'e0000000-0000-0000-0000-000000000010' $$,
  'INVALID_STATUS_TRANSITION: wrong_number -> interested is not a permitted lead status transition',
  'wrong_number -> interested is not in the allowed transition graph'
);

update leads set temperature = 'hot' where id = 'e0000000-0000-0000-0000-000000000010';
select is((select temperature from leads where id = 'e0000000-0000-0000-0000-000000000010'), 'hot'::lead_temperature,
  'temperature can change independently of status, with no transition restriction');

reset role;

-- ---------------------------------------------------------------------------
-- Assignment: bulk_assign_leads
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000001"}';
select throws_ok(
  format($$ select public.bulk_assign_leads(array[%L]::uuid[], %L) $$, 'e0000000-0000-0000-0000-000000000010', 'e0000000-0000-0000-0000-000000000001'),
  'UNAUTHORIZED_ASSIGNMENT: missing leads.assign permission',
  'an associate cannot bulk-reassign leads (no leads.assign permission)'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000003"}';
select is(
  (select (public.bulk_assign_leads(array['e0000000-0000-0000-0000-000000000010']::uuid[], 'e0000000-0000-0000-0000-000000000001') ->> 'success_count')::int),
  1,
  'an admin can bulk-reassign a lead'
);
select is((select assigned_to from leads where id = 'e0000000-0000-0000-0000-000000000010'), 'e0000000-0000-0000-0000-000000000001'::uuid,
  'the lead''s assigned_to reflects the reassignment');
select is((select count(*)::int from lead_assignments where lead_id = 'e0000000-0000-0000-0000-000000000010'), 2,
  'lead_assignments recorded the reassignment as a new history row');
reset role;

-- ---------------------------------------------------------------------------
-- search_leads: query, filter, pagination
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000003"}';

select is(
  (select jsonb_array_length(public.search_leads(p_query => 'Owned By Two')->'leads')),
  1,
  'search_leads finds a lead by name substring'
);
select is(
  (select (public.search_leads(p_status => array['wrong_number']::lead_status[]) ->> 'total_count')::int),
  1,
  'search_leads status filter narrows to exactly the matching lead'
);
select is(
  (select jsonb_array_length(public.search_leads(p_page => 1, p_page_size => 1)->'leads')),
  1,
  'search_leads honors page_size'
);
reset role;

-- ---------------------------------------------------------------------------
-- Bulk status update: partial success (one valid transition, one invalid)
-- ---------------------------------------------------------------------------

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('e0000000-0000-0000-0000-000000000011', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-000000000001', 'Bulk Target A', '+91 98123 00097', 'new'),
  ('e0000000-0000-0000-0000-000000000012', 'e0000000-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-00000000000b', 'e0000000-0000-0000-0000-000000000001', 'Bulk Target B', '+91 98123 00096', 'lost');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000001"}';
select is(
  (select (public.bulk_update_lead_status(array['e0000000-0000-0000-0000-000000000011', 'e0000000-0000-0000-0000-000000000012']::uuid[], 'contacted') ->> 'success_count')::int),
  1,
  'bulk status update: the valid transition (new -> contacted) succeeds'
);
select is(
  (select (public.bulk_update_lead_status(array['e0000000-0000-0000-0000-000000000011', 'e0000000-0000-0000-0000-000000000012']::uuid[], 'contacted') ->> 'failure_count')::int),
  1,
  'bulk status update: the invalid transition (lost -> contacted) fails without aborting the batch'
);
reset role;

-- ---------------------------------------------------------------------------
-- Import: stage + commit
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e0000000-0000-0000-0000-000000000003"}';

select ok(
  (select (public.create_lead_import('test.csv', $$[
    {"name": "Import Valid", "phone": "9812300090"},
    {"name": "", "phone": "9812300091"},
    {"name": "Import Dup", "phone": "9812300001"}
  ]$$::jsonb) ->> 'valid_rows')::int = 1),
  'import validation: exactly one of three rows is valid (one missing name, one duplicate phone)'
);

select is(
  (select status from lead_import_rows r join lead_imports i on i.id = r.import_id where r.name = 'Import Dup' and i.filename = 'test.csv'),
  'duplicate'::lead_import_row_status,
  'import validation correctly flags the row matching an existing lead''s phone as a duplicate'
);

select is(
  (select (public.commit_lead_import((select id from lead_imports where filename = 'test.csv')) ->> 'created_rows')::int),
  1,
  'committing the import creates exactly the one valid row'
);

select ok(
  exists (select 1 from leads where name = 'Import Valid' and organization_id = 'e0000000-0000-0000-0000-00000000000a'),
  'the valid imported row became a real lead'
);

reset role;

-- ---------------------------------------------------------------------------
-- Audit / activity: creation and status changes are on the timeline
-- ---------------------------------------------------------------------------

select ok(
  exists (select 1 from activity_logs where action = 'LEAD_CREATED' and entity_id = (select id from leads where phone_normalized = '+919812300001')),
  'LEAD_CREATED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'LEAD_STATUS_CHANGED' and entity_id = 'e0000000-0000-0000-0000-000000000010'),
  'LEAD_STATUS_CHANGED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'LEAD_REASSIGNED' and entity_id = 'e0000000-0000-0000-0000-000000000010'),
  'LEAD_REASSIGNED is recorded in activity_logs'
);

select * from finish();
rollback;
