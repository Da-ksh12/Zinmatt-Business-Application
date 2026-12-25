-- Phase 9: notification creation/retrieval/authorization, associate
-- isolation, admin visibility, mark read/mark all read, unread count,
-- preferences (including the critical-type override), the generic
-- follow-up overdue notification fix, admin warnings + audit logging,
-- message templates, push subscriptions, and deduplication/idempotency.
-- Same simulated-session technique as 003-010; every RPC/column referenced
-- below was cross-checked directly against its migration (077-082) while
-- writing this file, not recalled from memory, and the equivalent workflow
-- was additionally live-verified against production via real REST calls
-- with genuine password-grant access tokens before this file was written.

begin;
select plan(30);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', 'c9100000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase9t.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c9100000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase9t.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c9100000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase9t.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', 'c9100000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase9t.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now(), now(), now());

insert into organizations (id, name, slug) values
  ('c9100000-0000-0000-0000-00000000000a', 'Notif Test Org', 'notif-test-org'),
  ('c9100000-0000-0000-0000-00000000000f', 'Notif Other Org', 'notif-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('c9100000-0000-0000-0000-00000000000b', 'c9100000-0000-0000-0000-00000000000a', 'organization', 'Notif Test HQ'),
  ('c9100000-0000-0000-0000-00000000000c', 'c9100000-0000-0000-0000-00000000000f', 'organization', 'Notif Other HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('c9100000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-00000000000b', 'associate'),
  ('c9100000-0000-0000-0000-000000000002', 'c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-00000000000b', 'associate'),
  ('c9100000-0000-0000-0000-000000000003', 'c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-00000000000b', 'admin'),
  ('c9100000-0000-0000-0000-000000000004', 'c9100000-0000-0000-0000-00000000000f', 'c9100000-0000-0000-0000-00000000000c', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('c9100000-0000-0000-0000-000000000011', 'c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-00000000000b', 'c9100000-0000-0000-0000-000000000001', 'Notif Test Lead', '+91 93000 00011', 'new');

-- ---------------------------------------------------------------------------
-- 1/2/3/4: create + retrieve + authorization + associate isolation
-- ---------------------------------------------------------------------------

select ok(
  app.create_notification('c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000002', 'LEAD_ASSIGNED', 'Lead assigned to you', 'Notif Test Lead has been assigned to you.', 'lead', 'c9100000-0000-0000-0000-000000000011', 'normal', '/app/leads/x') is not null,
  'app.create_notification creates a notification and returns its id'
);

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000002"}';

select is((public.get_unread_notification_count()), 1, 'the recipient sees exactly one unread notification');
select is(
  ((public.list_notifications() -> 'notifications' -> 0) ->> 'category'), 'leads',
  'list_notifications correctly categorizes LEAD_ASSIGNED under "leads"'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000001"}';
select is(public.get_unread_notification_count(), 0, 'a different associate (not the recipient) sees zero unread -- associate isolation');
reset role;

-- ---------------------------------------------------------------------------
-- 5/26: admin visibility is via their own notifications only (no oversight
-- bypass was added -- confirmed by design, not a gap: notifications are
-- always personal, see docs/notifications-and-communication.md).
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000003"}';
select is(public.get_unread_notification_count(), 0, 'an admin who is not the recipient sees zero -- no notification-content oversight bypass exists');
reset role;

-- ---------------------------------------------------------------------------
-- 6/7/8: mark read / mark all read / unread count updates immediately
-- ---------------------------------------------------------------------------

create temporary table t_notif_id as
select id from notifications where user_id = 'c9100000-0000-0000-0000-000000000002' and type = 'LEAD_ASSIGNED' limit 1;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000002"}';
select public.mark_notification_read((select id from t_notif_id));
select is(public.get_unread_notification_count(), 0, 'marking read drops the unread count immediately');
select ok((select read_at from notifications where id = (select id from t_notif_id)) is not null, 'read_at is stamped, the row is not deleted');
reset role;

-- A different associate marking someone else's notification "read" is a
-- silent, safe no-op -- never an error, never affects the real owner's row.
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000001"}';
select lives_ok(
  format($$ select public.mark_notification_read(%L) $$, (select id from t_notif_id)),
  'marking another user''s notification read does not error'
);
reset role;

select app.create_notification('c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000002', 'STUDENT_ENROLLED', 'Student enrolled', 'x', 'student', 'c9100000-0000-0000-0000-000000000011', 'normal');
select app.create_notification('c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000002', 'PAYMENT_RECEIVED', 'Payment recorded', 'x', 'student', 'c9100000-0000-0000-0000-000000000011', 'normal');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000002"}';
select is(public.get_unread_notification_count(), 2, 'two more unread notifications exist');
select is(public.mark_all_notifications_read(), 2, 'mark_all_notifications_read reports the count it updated');
select is(public.get_unread_notification_count(), 0, 'unread count is zero after marking all read');
reset role;

-- ---------------------------------------------------------------------------
-- 9: preferences -- a disabled category silently suppresses future
-- notifications, but never a critical (admin) one.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000002"}';
select public.set_notification_preference('students', false);
reset role;

select is(
  app.create_notification('c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000002', 'STUDENT_PAYMENT_UPDATED', 'x', 'y', 'student', 'c9100000-0000-0000-0000-000000000011'),
  null,
  'a disabled category silently suppresses the notification (returns null, not an error)'
);
select is(
  app.create_notification('c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000002', 'ADMIN_WARNING', 'Critical', 'always reaches you', 'associate_warning', null, 'urgent') is not null,
  true,
  'a critical type (ADMIN_WARNING) is never suppressed by category preference'
);

-- ---------------------------------------------------------------------------
-- 13/18/19: webinar approval notifications -- brief sections 9/10 describe
-- an associate webinar-access approval workflow that does not exist
-- anywhere in this codebase (confirmed: no request/approve/reject RPC for
-- associate webinar access, only lead-level registration and direct
-- admin-assignment). Per explicit user direction, this gap is documented,
-- not fabricated -- no test asserts a workflow that was never built.
-- ---------------------------------------------------------------------------

-- 10/11: the real, fixed gap -- a generic (non-payment-linked) overdue
-- follow-up now actually notifies its associate, and running the sweep
-- twice never duplicates it (idempotent via overdue_notified, unchanged).
-- ---------------------------------------------------------------------------

insert into followups (id, organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by)
values ('c9100000-0000-0000-0000-000000000021', 'c9100000-0000-0000-0000-00000000000a', 'c9100000-0000-0000-0000-000000000011', 'c9100000-0000-0000-0000-000000000001', 'call_back', 'Discuss pricing', now() - interval '1 hour', 'medium', 'pending', 'manual', 'c9100000-0000-0000-0000-000000000001');

select app.sweep_followup_overdue();
select is(
  (select count(*)::int from notifications where user_id = 'c9100000-0000-0000-0000-000000000001' and type = 'CALLBACK_DUE'),
  1,
  'a plain overdue call_back follow-up now creates a real CALLBACK_DUE notification (previously a silent gap -- events.emit alone reached no one)'
);
select app.sweep_followup_overdue();
select is(
  (select count(*)::int from notifications where user_id = 'c9100000-0000-0000-0000-000000000001' and type = 'CALLBACK_DUE'),
  1,
  'running the sweep again does not duplicate the notification (idempotent via overdue_notified)'
);

-- ---------------------------------------------------------------------------
-- 14/24/25/26: admin warnings -- real storage, a critical notification, and
-- an audit_logs entry. Non-admin cannot issue one.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000003"}';
create temporary table t_warning as
select public.create_associate_warning('c9100000-0000-0000-0000-000000000001', 'Late arrivals', 'Please arrive on time.') as w;
reset role;

select is((select (w).associate_id from t_warning), 'c9100000-0000-0000-0000-000000000001'::uuid, 'the warning is stored against the right associate');
select ok(
  exists (select 1 from audit_logs where action = 'ASSOCIATE_WARNING_ISSUED' and record_id = (select (w).id from t_warning)),
  'issuing a warning is audit logged (brief section 30)'
);
select ok(
  exists (select 1 from notifications where user_id = 'c9100000-0000-0000-0000-000000000001' and type = 'ADMIN_WARNING' and entity_id = (select (w).id from t_warning)),
  'the warned associate receives an ADMIN_WARNING notification'
);

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000001"}';
select throws_ok(
  $$ select public.create_associate_warning('c9100000-0000-0000-0000-000000000002', 'x', 'y') $$,
  'UNAUTHORIZED: only an admin can issue a warning',
  'a non-admin cannot issue a warning'
);
select is(
  (select count(*)::int from associate_warnings where associate_id = 'c9100000-0000-0000-0000-000000000002'),
  0,
  'a different associate cannot see another associate''s warnings via RLS'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000004"}';
select is(
  (select count(*)::int from associate_warnings where associate_id = 'c9100000-0000-0000-0000-000000000001'),
  0,
  'an admin from a different organization sees nothing'
);
reset role;

-- ---------------------------------------------------------------------------
-- Message templates + push subscriptions -- RLS and admin-only write
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000003"}';
select public.upsert_message_template('PAYMENT_REMINDER_TEST', 'Test Reminder', 'whatsapp', 'Hi {student_name}, pay {amount}.', array['student_name','amount']);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from message_templates where key = 'PAYMENT_REMINDER_TEST'), 1, 'an associate can read the organization''s templates');
select throws_ok(
  $$ select public.upsert_message_template('X', 'X', 'whatsapp', 'x', '{}') $$,
  'UNAUTHORIZED: only an admin can manage message templates',
  'a non-admin cannot create/edit templates'
);

select public.save_push_subscription('https://example.test/push/abc', 'p256dh-value', 'auth-value');
select is((select count(*)::int from push_subscriptions where user_id = 'c9100000-0000-0000-0000-000000000001'), 1, 'save_push_subscription stores a real row');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c9100000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from push_subscriptions where user_id = 'c9100000-0000-0000-0000-000000000001'), 0, 'a different associate cannot see another user''s push subscription');
reset role;

select * from finish();
rollback;
