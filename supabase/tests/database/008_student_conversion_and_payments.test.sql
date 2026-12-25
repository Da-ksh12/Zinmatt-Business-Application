-- Phase 6: student/enrollment creation (with and without a lead, with and
-- without an initial payment), flexible multi-payment balances, duplicate/
-- overpayment protection, lead conversion, RLS/associate isolation, admin
-- access, payment-link attribution, webhook signature-independent
-- idempotency + no-auto-enrollment guarantees, and audit logging. Same
-- simulated-session technique as 003/004/005/006/007.

begin;
select plan(38);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: two associates + an admin in one org, plus a second org's admin
-- for cross-org isolation; one course, one lead.
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'e6000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase6.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e6000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase6.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e6000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase6.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e6000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase6.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('e6000000-0000-0000-0000-00000000000a', 'Student Test Org', 'student-test-org'),
  ('e6000000-0000-0000-0000-00000000000f', 'Other Org', 'student-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('e6000000-0000-0000-0000-00000000000b', 'e6000000-0000-0000-0000-00000000000a', 'organization', 'Student Test HQ'),
  ('e6000000-0000-0000-0000-00000000000c', 'e6000000-0000-0000-0000-00000000000f', 'organization', 'Other Org HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('e6000000-0000-0000-0000-000000000001', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-00000000000b', 'associate'),
  ('e6000000-0000-0000-0000-000000000002', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-00000000000b', 'associate'),
  ('e6000000-0000-0000-0000-000000000003', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-00000000000b', 'admin'),
  ('e6000000-0000-0000-0000-000000000004', 'e6000000-0000-0000-0000-00000000000f', 'e6000000-0000-0000-0000-00000000000c', 'admin');

insert into courses (id, organization_id, name, default_fee) values
  ('e6000000-0000-0000-0000-000000000009', 'e6000000-0000-0000-0000-00000000000a', 'Test Course', 20000);

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('e6000000-0000-0000-0000-000000000010', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-00000000000b', 'e6000000-0000-0000-0000-000000000001', 'Student Test Lead', '+91 98123 00299', 'interested'),
  ('e6000000-0000-0000-0000-000000000011', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-00000000000b', 'e6000000-0000-0000-0000-000000000001', 'Lost Lead', '+91 98123 00298', 'lost');

-- ---------------------------------------------------------------------------
-- enroll_student: validation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';

select throws_ok(
  $$ select public.enroll_student(p_course_id => 'e6000000-0000-0000-0000-000000000099') $$,
  'COURSE_NOT_FOUND: course not found or inactive',
  'enroll_student rejects an unknown course'
);

select throws_ok(
  format($$ select public.enroll_student(p_course_id => %L) $$, 'e6000000-0000-0000-0000-000000000009'),
  'INVALID_STUDENT: name and phone are required to enroll a student without a lead',
  'enroll_student without a lead requires name + phone'
);

select throws_ok(
  format($$ select public.enroll_student(p_course_id => %L, p_lead_id => %L) $$, 'e6000000-0000-0000-0000-000000000009', 'e6000000-0000-0000-0000-000000000011'),
  'INVALID_LEAD_STATUS: a lost lead cannot be converted',
  'enroll_student rejects a lead marked lost'
);

-- Test 1/2 from the brief: create student + enroll with no payment. Stashed
-- in a temp table so both properties of the ONE call can be asserted
-- separately -- calling enroll_student a second time on the same lead would
-- hit ALREADY_CONVERTED instead of returning a comparable result.
create temporary table t_enroll_no_payment as
select public.enroll_student(p_course_id => 'e6000000-0000-0000-0000-000000000009', p_lead_id => 'e6000000-0000-0000-0000-000000000010') as result;

select ok(
  (select result -> 'student' ->> 'id' from t_enroll_no_payment) is not null,
  'enroll_student creates a student + enrollment from a lead, with no payment'
);
-- ->> (not ->) so a JSON null collapses to a true SQL NULL text value here.
select is(
  (select result ->> 'payment' from t_enroll_no_payment),
  null,
  'no payment was recorded since none was provided (payment is null)'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: associate scoping, admin org-wide, cross-organization isolation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from students where organization_id = 'e6000000-0000-0000-0000-00000000000a'), 0,
  'a different associate cannot see a student owned by associate one');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from students where organization_id = 'e6000000-0000-0000-0000-00000000000a'), 1,
  'the org admin sees the student in their organization');
select is((select count(*)::int from student_courses where organization_id = 'e6000000-0000-0000-0000-00000000000a'), 1,
  'the org admin sees the enrollment too (student_courses RLS, unaffected by this phase''s payments.student_course_id change)');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000004"}';
select is((select count(*)::int from students where organization_id = 'e6000000-0000-0000-0000-00000000000a'), 0,
  'an admin from a different organization sees none of this organization''s students');
reset role;

-- ---------------------------------------------------------------------------
-- Lead conversion: preserved history, correct status
-- ---------------------------------------------------------------------------

select is((select status from leads where id = 'e6000000-0000-0000-0000-000000000010'), 'converted'::lead_status,
  'the source lead flips to converted');
select ok((select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010') is not null,
  'converted_student_id is recorded on the original lead (never deleted)');
select ok(
  exists (select 1 from activity_logs where action = 'student_converted' and entity_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  'student_converted is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'enrollment_created' and entity_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  'enrollment_created is recorded in activity_logs'
);

-- ---------------------------------------------------------------------------
-- Flexible multi-payment balance (brief section 7's exact example)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';

select is(
  (select (public.record_payment(
    (select id from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
    8000, 'cash'::payment_method
  )).amount),
  8000.00,
  'first flexible payment of 8000 is recorded'
);
select is(
  (select amount_paid from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  8000.00,
  'amount_paid reflects the first payment'
);

select ok(
  (select (public.record_payment(
    (select id from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
    6000, 'card'::payment_method
  )).id) is not null,
  'second flexible payment of 6000 is recorded'
);
select is(
  (select amount_paid from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  14000.00,
  'amount_paid reflects both payments (8000 + 6000 = 14000, remaining 6000)'
);

-- Overpayment guard: only 6000 remains, 6001 must be rejected. 2-arg form
-- (just "does it throw") -- not asserting the exact message text here.
select throws_ok(
  format(
    $$ select public.record_payment(%L, 6001, 'cash'::payment_method) $$,
    (select id::text from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010'))
  ),
  'a payment exceeding the remaining balance is rejected'
);

select ok(
  (select (public.record_payment(
    (select id from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
    6000, 'upi'::payment_method
  )).id) is not null,
  'the exact remaining amount (6000) completes the enrollment'
);
select is(
  (select status from student_courses where student_id = (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  'completed'::student_status,
  'the enrollment auto-completes once amount_paid reaches course_fee'
);

reset role;

-- ---------------------------------------------------------------------------
-- Enrollment without a lead (direct student) + duplicate-enrollment
-- protection (re-converting an already-converted lead is rejected)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';

select throws_ok(
  format($$ select public.enroll_student(p_course_id => %L, p_lead_id => %L) $$, 'e6000000-0000-0000-0000-000000000009', 'e6000000-0000-0000-0000-000000000010'),
  'ALREADY_CONVERTED: this lead has already been converted to a student',
  'converting the same lead twice is rejected (duplicate enrollment protection)'
);

reset role;

-- ---------------------------------------------------------------------------
-- Payment-link attribution + webhook idempotency / no-auto-enrollment
-- ---------------------------------------------------------------------------

insert into razorpay_payment_links (id, organization_id, associate_id, payment_link_url, provider_payment_link_id, status) values
  ('e6000000-0000-0000-0000-000000000020', 'e6000000-0000-0000-0000-00000000000a', 'e6000000-0000-0000-0000-000000000001', 'https://rzp.io/l/test', 'plink_TEST01', 'active');

select is(
  (select public.process_razorpay_webhook_event('evt_test_01', 'payment.captured', '{"payment_id":"pay_test01","amount":500000,"payment_link_id":"plink_TEST01"}'::jsonb) ->> 'status'),
  'processed',
  'a webhook event for a mapped payment link is processed'
);
select is(
  (select associate_id from payments where provider_payment_id = 'pay_test01'),
  'e6000000-0000-0000-0000-000000000001'::uuid,
  'the resulting payment is attributed to the associate via the payment link, not any customer field'
);
select ok(
  (select student_course_id from payments where provider_payment_id = 'pay_test01') is null,
  'the webhook-ingested payment has no enrollment attached -- it never auto-enrolls a student'
);
select is(
  (select count(*)::int from students where phone = '+91 98123 00299' and id <> (select converted_student_id from leads where id = 'e6000000-0000-0000-0000-000000000010')),
  0,
  'no new student was created by the webhook'
);

-- Replaying the identical event id must be a no-op (idempotency).
select is(
  (select public.process_razorpay_webhook_event('evt_test_01', 'payment.captured', '{"payment_id":"pay_test01","amount":500000,"payment_link_id":"plink_TEST01"}'::jsonb) ->> 'status'),
  'duplicate',
  'replaying the same webhook event id does not reprocess it'
);
select is(
  (select count(*)::int from payments where provider_payment_id = 'pay_test01'),
  1,
  'exactly one payment row exists for this provider_payment_id despite the replay'
);

-- An event for an unmapped payment link is ignored, not attributed to anyone.
select is(
  (select public.process_razorpay_webhook_event('evt_test_02', 'payment.captured', '{"payment_id":"pay_test02","amount":100000,"payment_link_id":"plink_UNKNOWN"}'::jsonb) ->> 'status'),
  'ignored',
  'a webhook event for an unmapped payment link is ignored'
);
select is(
  (select count(*)::int from payments where provider_payment_id = 'pay_test02'),
  0,
  'no payment row is created for an unmapped payment link'
);

-- Reconciliation: the associate explicitly attaches the webhook payment to
-- a real enrollment -- this, not the webhook, is what makes it "count".
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';

select ok(
  (select (public.enroll_student(p_course_id => 'e6000000-0000-0000-0000-000000000009', p_name => 'Direct Student', p_phone => '+91 98123 00297') -> 'student' ->> 'id') is not null),
  'enroll_student creates a direct (no-lead) student + enrollment'
);

select ok(
  (select (public.reconcile_payment(
    (select id from payments where provider_payment_id = 'pay_test01'),
    (select id from student_courses where student_id = (select id from students where phone = '+91 98123 00297'))
  )).student_course_id) is not null,
  'reconcile_payment attaches the webhook-received payment to the direct student''s enrollment'
);
select is(
  (select amount_paid from student_courses where student_id = (select id from students where phone = '+91 98123 00297')),
  5000.00,
  'the reconciled payment (500000 paise = 5000 rupees) is reflected in the enrollment''s amount_paid'
);

select throws_ok(
  format(
    $$ select public.reconcile_payment(%L, %L) $$,
    (select id::text from payments where provider_payment_id = 'pay_test01'),
    (select id::text from student_courses where student_id = (select id from students where phone = '+91 98123 00297'))
  ),
  'ALREADY_RECONCILED: this payment is already linked to an enrollment',
  'reconciling an already-reconciled payment is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- Receipts
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';

select ok(
  (select (public.generate_receipt((select id from payments where provider_payment_id = 'pay_test01'))).receipt_number) is not null,
  'generate_receipt produces a receipt number for a reconciled payment'
);
select throws_ok(
  format($$ select public.generate_receipt(%L) $$, (select id::text from payments where provider_payment_id = 'pay_test01')),
  'RECEIPT_EXISTS: a receipt has already been generated for this payment',
  'a second receipt for the same payment is rejected'
);

reset role;

-- ---------------------------------------------------------------------------
-- Payment link assignment: admin-only
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000001"}';
select throws_ok(
  format($$ select public.assign_payment_link(%L, 'https://rzp.io/l/new', null) $$, 'e6000000-0000-0000-0000-000000000002'),
  'UNAUTHORIZED: only an admin can assign a Razorpay payment link',
  'an associate cannot assign a payment link'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e6000000-0000-0000-0000-000000000003"}';
select ok(
  (select (public.assign_payment_link('e6000000-0000-0000-0000-000000000002', 'https://rzp.io/l/new-assoc2', null)).id) is not null,
  'an admin can assign a payment link to an associate'
);
select ok(
  exists (select 1 from audit_logs where action = 'payment_link_assigned'),
  'payment_link_assigned is recorded in audit_logs (a security-relevant action, kept separate from activity_logs)'
);
reset role;

select * from finish();
rollback;
