begin;
select plan(6);

create extension if not exists pgtap with schema extensions;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at)
values ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'test.payer@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values ('b0000000-0000-0000-0000-00000000000a', 'Payments Test Org', 'payments-test-org');
insert into org_units (id, organization_id, node_type, name) values ('b0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-00000000000a', 'organization', 'Payments Test HQ');
insert into organization_members (user_id, organization_id, org_unit_id, role)
  values ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000b', 'associate');

insert into students (id, organization_id, org_unit_id, associate_id, name, phone)
  values ('b0000000-0000-0000-0000-00000000000c', 'b0000000-0000-0000-0000-00000000000a', 'b0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', 'Test Student', '+91 90000 00002');
insert into courses (id, organization_id, name, default_fee) values ('b0000000-0000-0000-0000-00000000000d', 'b0000000-0000-0000-0000-00000000000a', 'Test Course', 20000);
insert into student_courses (id, student_id, course_id, course_fee)
  values ('b0000000-0000-0000-0000-00000000000e', 'b0000000-0000-0000-0000-00000000000c', 'b0000000-0000-0000-0000-00000000000d', 20000);

-- 1-2: a partial payment updates amount_paid and does not mark the course completed
select lives_ok(
  $$ select app.record_payment('b0000000-0000-0000-0000-00000000000e', 8000, 'upi', 'b0000000-0000-0000-0000-000000000001') $$,
  'record_payment accepts a valid partial payment'
);
select is(
  (select amount_paid from student_courses where id = 'b0000000-0000-0000-0000-00000000000e'),
  8000::numeric,
  'amount_paid reflects the partial payment'
);
select is(
  (select status from student_courses where id = 'b0000000-0000-0000-0000-00000000000e'),
  'active'::student_status,
  'student_course is not yet completed'
);

-- 3: an overpayment beyond the remaining balance is rejected -- this is the
-- literal "never trust frontend calculations / prevent duplicate or invalid
-- payment" requirement from the architecture brief.
select throws_like(
  $$ select app.record_payment('b0000000-0000-0000-0000-00000000000e', 50000, 'upi', 'b0000000-0000-0000-0000-000000000001') $$,
  'exceeds remaining balance%',
  'a payment larger than the remaining balance is rejected'
);

-- 4-5: paying off the remainder marks the course completed
select lives_ok(
  $$ select app.record_payment('b0000000-0000-0000-0000-00000000000e', 12000, 'upi', 'b0000000-0000-0000-0000-000000000001') $$,
  'record_payment accepts the remaining balance'
);
select is(
  (select status from student_courses where id = 'b0000000-0000-0000-0000-00000000000e'),
  'completed'::student_status,
  'student_course flips to completed once fully paid'
);

-- 6: a further payment against an already-settled course is rejected (remaining = 0)
select throws_like(
  $$ select app.record_payment('b0000000-0000-0000-0000-00000000000e', 1, 'upi', 'b0000000-0000-0000-0000-000000000001') $$,
  'exceeds remaining balance%',
  'no further payment is accepted once the balance is settled'
);

select * from finish();
rollback;
