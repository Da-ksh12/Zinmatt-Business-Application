-- Run with: supabase test db
-- (requires `supabase start` -- see docs/local-development.md)

begin;
select plan(8);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: one org, one associate, one lead, one course
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at)
values ('00000000-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'test.associate@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values ('a0000000-0000-0000-0000-00000000000a', 'Test Org', 'test-org');
insert into org_units (id, organization_id, node_type, name) values ('a0000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-00000000000a', 'organization', 'Test Org HQ');
insert into organization_members (user_id, organization_id, org_unit_id, role)
  values ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000b', 'associate');

insert into courses (id, organization_id, name, default_fee) values
  ('a0000000-0000-0000-0000-00000000000c', 'a0000000-0000-0000-0000-00000000000a', 'Test Course', 20000);

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status)
  values ('a0000000-0000-0000-0000-00000000000d', 'a0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-000000000001', 'Test Lead', '+91 90000 00000', 'interested');

-- ---------------------------------------------------------------------------
-- 1. Direct UPDATE to status='converted' must be rejected (only
--    app.convert_lead_to_student may do this)
-- ---------------------------------------------------------------------------

select throws_ok(
  $$ update leads set status = 'converted' where id = 'a0000000-0000-0000-0000-00000000000d' $$,
  'Leads may only be converted via app.convert_lead_to_student()',
  'direct status=converted update is rejected'
);

-- ---------------------------------------------------------------------------
-- 2-8. app.convert_lead_to_student happy path, with a configured EMI plan
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    select app.convert_lead_to_student(
      'a0000000-0000-0000-0000-00000000000d', 'a0000000-0000-0000-0000-00000000000c',
      'a0000000-0000-0000-0000-000000000001', null, null,
      '[{"label":"Installment 1","amount":8000,"due_date":"2026-11-01"},
        {"label":"Installment 2","amount":6000,"due_date":"2026-12-01"},
        {"label":"Installment 3","amount":6000,"due_date":"2027-01-01"}]'::jsonb
    )
  $$,
  'convert_lead_to_student succeeds with a valid installment plan'
);

select is(
  (select status from leads where id = 'a0000000-0000-0000-0000-00000000000d'),
  'converted'::lead_status,
  'lead flips to converted'
);

select isnt(
  (select converted_student_id from leads where id = 'a0000000-0000-0000-0000-00000000000d'),
  null,
  'lead records the resulting student id'
);

select is(
  (select count(*)::int from students where source_lead_id = 'a0000000-0000-0000-0000-00000000000d'),
  1,
  'exactly one student was created'
);

select is(
  (select sum(amount) from installments i join payment_plans p on p.id = i.payment_plan_id
     join student_courses sc on sc.id = p.student_course_id join students s on s.id = sc.student_id
     where s.source_lead_id = 'a0000000-0000-0000-0000-00000000000d'),
  20000::numeric,
  'installments sum to the course fee'
);

select is(
  (select count(*)::int from activity_logs where entity_type = 'student' and action = 'student_converted'),
  1,
  'a student_converted activity row was written'
);

-- Installments that do not sum to the course fee must be rejected
insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status)
  values ('a0000000-0000-0000-0000-00000000000e', 'a0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-00000000000b', 'a0000000-0000-0000-0000-000000000001', 'Test Lead 2', '+91 90000 00001', 'interested');

select throws_ok(
  $$
    select app.convert_lead_to_student(
      'a0000000-0000-0000-0000-00000000000e', 'a0000000-0000-0000-0000-00000000000c',
      'a0000000-0000-0000-0000-000000000001', null, null,
      '[{"label":"Installment 1","amount":8000,"due_date":"2026-11-01"}]'::jsonb
    )
  $$,
  'Installments (8000) must sum to the course fee (20000)',
  'mismatched installment total is rejected'
);

select * from finish();
rollback;
