-- Phase 7: payment expectations (create/edit/cancel), the actual-payment/
-- expectation independence, flexible multi-payment balances, overdue
-- detection (derived, never stored), payment status computation, the
-- 27/28-day reminder sweep + its idempotency, duplicate-reminder
-- prevention, Next Action integration, RLS/associate isolation, admin
-- visibility, and audit logging. Same simulated-session technique as
-- 003-008.

begin;
select plan(33);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'e7000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase7.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e7000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase7.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e7000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase7.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'e7000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase7.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('e7000000-0000-0000-0000-00000000000a', 'Collection Test Org', 'collection-test-org'),
  ('e7000000-0000-0000-0000-00000000000f', 'Other Org', 'collection-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('e7000000-0000-0000-0000-00000000000b', 'e7000000-0000-0000-0000-00000000000a', 'organization', 'Collection Test HQ'),
  ('e7000000-0000-0000-0000-00000000000c', 'e7000000-0000-0000-0000-00000000000f', 'organization', 'Other Org HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('e7000000-0000-0000-0000-000000000001', 'e7000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-00000000000b', 'associate'),
  ('e7000000-0000-0000-0000-000000000002', 'e7000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-00000000000b', 'associate'),
  ('e7000000-0000-0000-0000-000000000003', 'e7000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-00000000000b', 'admin'),
  ('e7000000-0000-0000-0000-000000000004', 'e7000000-0000-0000-0000-00000000000f', 'e7000000-0000-0000-0000-00000000000c', 'admin');

insert into courses (id, organization_id, name, default_fee) values
  ('e7000000-0000-0000-0000-000000000009', 'e7000000-0000-0000-0000-00000000000a', 'Collection Test Course', 20000);

insert into students (id, organization_id, org_unit_id, associate_id, name, phone) values
  ('e7000000-0000-0000-0000-000000000010', 'e7000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-00000000000b', 'e7000000-0000-0000-0000-000000000001', 'Collection Test Student', '+91 98123 00399');

insert into student_courses (id, student_id, course_id, course_fee, amount_paid, organization_id, associate_id) values
  ('e7000000-0000-0000-0000-000000000011', 'e7000000-0000-0000-0000-000000000010', 'e7000000-0000-0000-0000-000000000009', 20000, 8000, 'e7000000-0000-0000-0000-00000000000a', 'e7000000-0000-0000-0000-000000000001');

-- ---------------------------------------------------------------------------
-- 1/2/3: create, edit, cancel a payment expectation (not a payment)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000001"}';

select throws_ok(
  format($$ select public.create_payment_expectation(%L, -100, current_date + 5) $$, 'e7000000-0000-0000-0000-000000000011'),
  'create_payment_expectation rejects a non-positive expected amount'
);

create temporary table t_expectation as
select public.create_payment_expectation('e7000000-0000-0000-0000-000000000011', 6000, (current_date + 10)::date, 'high', 'Second payment') as row;

select ok((select (row).id from t_expectation) is not null, 'create_payment_expectation creates an expectation');
select is((select (row).status from t_expectation), 'pending'::followup_status, 'a new expectation starts pending');
select is((select (row).expected_amount from t_expectation), 6000.00, 'expected_amount is recorded exactly as entered');
-- This is only ever a reminder, never a payment (brief section 1/2).
select is((select count(*)::int from payments where student_course_id = 'e7000000-0000-0000-0000-000000000011'), 0,
  'creating an expectation records zero payments');

select ok(
  (select (public.update_payment_expectation((select (row).id from t_expectation), 6500)).expected_amount) = 6500.00,
  'update_payment_expectation edits the expected amount'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: associate isolation + admin visibility (brief sections 16/17/22)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from payment_expectations where student_id = 'e7000000-0000-0000-0000-000000000010'), 0,
  'a different associate cannot see this student''s payment expectation');
select throws_ok(
  format($$ select public.update_payment_expectation(%L, 7000) $$, (select (row).id from t_expectation)),
  'EXPECTATION_ACCESS_DENIED: not authorized to edit this payment expectation',
  'a different associate cannot edit this payment expectation'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from payment_expectations where student_id = 'e7000000-0000-0000-0000-000000000010'), 1,
  'the org admin sees the expectation');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000004"}';
select is((select count(*)::int from payment_expectations where student_id = 'e7000000-0000-0000-0000-000000000010'), 0,
  'an admin from a different organization sees nothing');
reset role;

-- ---------------------------------------------------------------------------
-- 4/5/6/7/8: manual payment collection, flexible/partial amounts, expected
-- vs actual independence, remaining balance
-- ---------------------------------------------------------------------------

select is(
  (select (app.record_payment('e7000000-0000-0000-0000-000000000011', 5000, 'upi'::payment_method, 'e7000000-0000-0000-0000-000000000001')).amount),
  5000.00,
  'record_payment accepts an amount different from any expectation (5000 actual vs 6500 expected)'
);
select is((select amount_paid from student_courses where id = 'e7000000-0000-0000-0000-000000000011'), 13000.00,
  'amount_paid reflects only the actual payment (8000 + 5000 = 13000)');
-- The expectation is completely untouched by recording an unrelated actual payment.
select is((select status from payment_expectations where id = (select (row).id from t_expectation)), 'pending'::followup_status,
  'the expectation stays pending -- recording a different actual amount never auto-completes it');
select is((select expected_amount from payment_expectations where id = (select (row).id from t_expectation)), 6500.00,
  'the expectation''s amount is unchanged by the unrelated actual payment');

select throws_ok(
  $$ select app.record_payment('e7000000-0000-0000-0000-000000000011', 8000, 'cash'::payment_method, 'e7000000-0000-0000-0000-000000000001') $$,
  'a payment exceeding the remaining balance (7000) is rejected'
);

-- A second, concurrent expectation is explicitly allowed (brief section 9/32).
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000001"}';
select ok(
  (select (public.create_payment_expectation('e7000000-0000-0000-0000-000000000011', 7000, current_date + 20)).id) is not null,
  'a second concurrent expectation can be created while the first is still pending'
);
reset role;

-- ---------------------------------------------------------------------------
-- 9/12: overdue detection (derived, never stored) + payment status
-- ---------------------------------------------------------------------------

select is(app.compute_payment_status('e7000000-0000-0000-0000-000000000011'), 'PARTIALLY_PAID',
  'payment status is PARTIALLY_PAID when no expectation is yet overdue');

select public.reschedule_followup((select followup_id from payment_expectations where id = (select (row).id from t_expectation)), now() - interval '2 days');

select is((select status from payment_expectations where id = (select (row).id from t_expectation)), 'pending'::followup_status,
  'rescheduling into the past does NOT change the stored status -- overdue is derived, never stored (brief section 8/9)');
select is(app.compute_payment_status('e7000000-0000-0000-0000-000000000011'), 'OVERDUE',
  'payment status becomes OVERDUE once a real expectation''s date has passed (never merely from a remaining balance)');

select is(
  (select (public.search_payment_expectations(p_bucket => 'overdue') ->> 'total_count')::int) >= 1,
  true,
  'search_payment_expectations overdue bucket finds it'
);

-- Running the overdue sweep must never create a payment, enrollment, or EMI.
select app.sweep_followup_overdue();
select is((select count(*)::int from payments where student_course_id = 'e7000000-0000-0000-0000-000000000011'), 1,
  'the overdue sweep creates no new payment (still exactly the one real payment recorded earlier)');
select is((select count(*)::int from student_courses where student_id = 'e7000000-0000-0000-0000-000000000010'), 1,
  'the overdue sweep creates no new enrollment');
select is((select count(*)::int from installments where payment_plan_id in (select id from payment_plans where student_course_id = 'e7000000-0000-0000-0000-000000000011')), 0,
  'the overdue sweep creates no EMI/installment schedule');

-- ---------------------------------------------------------------------------
-- Cancel an expectation -- goes through the existing cancel_followup, synced
-- back onto payment_expectations by the trigger (no separate cancel RPC).
-- ---------------------------------------------------------------------------

select public.cancel_followup((select followup_id from payment_expectations where id = (select (row).id from t_expectation)), 'No longer needed');
select is((select status from payment_expectations where id = (select (row).id from t_expectation)), 'cancelled'::followup_status,
  'cancelling the linked followup mirrors onto the expectation (status=cancelled)');
select ok((select cancelled_at from payment_expectations where id = (select (row).id from t_expectation)) is not null,
  'cancelled_at is stamped on the expectation');
select throws_ok(
  format($$ select public.update_payment_expectation(%L, 9999) $$, (select (row).id from t_expectation)),
  'INVALID_STATUS: a cancelled expectation cannot be edited',
  'a cancelled expectation cannot be edited'
);

-- ---------------------------------------------------------------------------
-- 10: Next Action integration
-- ---------------------------------------------------------------------------

-- The first expectation was cancelled; the second is still pending but not
-- yet due (expected 20 days out) -- an active-but-not-yet-due follow-up
-- reads as WAIT, never COLLECT_PAYMENT/SEND_PAYMENT_REMINDER.
select is(
  app.compute_student_next_action('e7000000-0000-0000-0000-000000000010'),
  'WAIT',
  'a pending expectation that is not yet due reads as WAIT, not an action'
);

-- ---------------------------------------------------------------------------
-- 10/11/25: the 27/28-day reminder + its idempotency + duplicate prevention
-- ---------------------------------------------------------------------------

-- Cancel the remaining pending expectation so "no active followup" holds,
-- then backdate the one real payment to make the enrollment sweep-eligible.
select public.cancel_followup(
  (select followup_id from payment_expectations where student_course_id = 'e7000000-0000-0000-0000-000000000011' and status = 'pending'),
  'test cleanup'
);
update payments set occurred_at = now() - interval '28 days' where student_course_id = 'e7000000-0000-0000-0000-000000000011';

select app.sweep_payment_reminders();
select is(
  (select count(*)::int from followups where student_id = 'e7000000-0000-0000-0000-000000000010' and source = 'system_generated' and type = 'payment_reminder'),
  1,
  'the 27/28-day sweep creates exactly one bare payment_reminder followup -- no amount invented'
);
select is(
  (select reason from followups where student_id = 'e7000000-0000-0000-0000-000000000010' and source = 'system_generated'),
  'Payment follow-up due',
  'the system-generated reminder carries a generic reason, never a fabricated amount'
);
select is(
  (select count(*)::int from payment_expectations where followup_id in (
    select id from followups where student_id = 'e7000000-0000-0000-0000-000000000010' and source = 'system_generated'
  )),
  0,
  'the system-generated reminder never gets its own payment_expectations row (no amount to expect)'
);

-- Idempotency: running it again must not create a second reminder.
select app.sweep_payment_reminders();
select is(
  (select count(*)::int from followups where student_id = 'e7000000-0000-0000-0000-000000000010' and source = 'system_generated'),
  1,
  'running the reminder sweep twice does not create a duplicate reminder'
);
select is(
  (select count(*)::int from notifications where entity_id = 'e7000000-0000-0000-0000-000000000010' and type = 'payment_reminder.due'),
  1,
  'exactly one payment_reminder.due notification was created despite the sweep running twice'
);

-- ---------------------------------------------------------------------------
-- 21: WhatsApp action never claims delivery
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"e7000000-0000-0000-0000-000000000001"}';
select public.log_whatsapp_initiated(p_student_id => 'e7000000-0000-0000-0000-000000000010');
reset role;
select ok(
  exists (select 1 from activity_logs where action = 'whatsapp_initiated' and detail = 'WhatsApp action initiated (not a delivery confirmation).'),
  'log_whatsapp_initiated records an initiation, never a delivery claim'
);

-- ---------------------------------------------------------------------------
-- Audit logging (brief section 23): activity_logs covers the business
-- timeline (payment_expectation_created/modified, whatsapp_initiated above);
-- generic row-level audit_logs (migration 0012's app.audit_row_change,
-- attached to `payments`) independently covers the payment insert itself.
-- ---------------------------------------------------------------------------

select ok(
  exists (select 1 from activity_logs where action = 'payment_expectation_created' and entity_id = 'e7000000-0000-0000-0000-000000000010'),
  'payment_expectation_created is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'payment_expectation_modified' and entity_id = 'e7000000-0000-0000-0000-000000000010'),
  'payment_expectation_modified is recorded in activity_logs'
);
select ok(
  exists (select 1 from audit_logs where table_name = 'payments' and record_id in (select id from payments where student_course_id = 'e7000000-0000-0000-0000-000000000011')),
  'the payment insert itself is covered by the generic audit_logs row-change trigger'
);

select * from finish();
rollback;
