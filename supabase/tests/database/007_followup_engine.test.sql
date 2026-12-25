-- Phase 5: follow-up creation/validation, status state machine, outcome
-- guard, lifecycle RPCs (start/reschedule/snooze/cancel/complete), the
-- outcome -> confirmed-next-follow-up flow with duplicate prevention, the
-- Next Action Engine, search/bucket filtering, work summary, bulk ops +
-- permissions, RLS org isolation, and activity logging. Same simulated-
-- session technique as 003/004/005/006.

begin;
select plan(41);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures: two associates + an admin in one org, plus a second org's admin
-- for cross-org isolation; one lead and one student to attach follow-ups to.
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase5.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase5.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase5.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase5.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('f0000000-0000-0000-0000-00000000000a', 'Followup Test Org', 'followup-test-org'),
  ('f0000000-0000-0000-0000-00000000000f', 'Other Org', 'followup-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-00000000000a', 'organization', 'Followup Test HQ'),
  ('f0000000-0000-0000-0000-00000000000c', 'f0000000-0000-0000-0000-00000000000f', 'organization', 'Other Org HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'associate'),
  ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'associate'),
  ('f0000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'admin'),
  ('f0000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-00000000000f', 'f0000000-0000-0000-0000-00000000000c', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-000000000001', 'Followup Lead One', '+91 98123 00199', 'new');

insert into students (id, organization_id, org_unit_id, associate_id, name, phone) values
  ('f0000000-0000-0000-0000-000000000020', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-000000000001', 'Followup Student One', '+91 98123 00299');

-- ---------------------------------------------------------------------------
-- create_followup: validation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';

select throws_ok(
  $$ select public.create_followup(p_title => 'No target', p_scheduled_at => now() + interval '1 day') $$,
  'INVALID_FOLLOWUP: a follow-up must reference a lead or a student',
  'create_followup rejects a follow-up with neither lead nor student'
);

select throws_ok(
  format($$ select public.create_followup(p_lead_id => %L, p_title => 'No time') $$, 'f0000000-0000-0000-0000-000000000010'),
  'INVALID_FOLLOWUP: scheduled_at is required',
  'create_followup rejects a missing scheduled_at'
);

select throws_ok(
  format(
    $$ select public.create_followup(p_lead_id => %L, p_title => 'Assigned elsewhere', p_scheduled_at => now() + interval '1 day', p_assigned_to => %L) $$,
    'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000002'
  ),
  'UNAUTHORIZED_ASSIGNMENT: not authorized to assign a follow-up to another user',
  'an associate cannot create a follow-up pre-assigned to a different associate'
);

select ok(
  (select (public.create_followup(
    p_lead_id => 'f0000000-0000-0000-0000-000000000010', p_type => 'call', p_title => 'First Call',
    p_scheduled_at => now() + interval '1 day', p_priority => 'high'
  )).id is not null),
  'associate creates a valid lead-targeted follow-up'
);

select ok(
  (select (public.create_followup(
    p_student_id => 'f0000000-0000-0000-0000-000000000020', p_type => 'emi_collection', p_title => 'EMI Reminder',
    p_scheduled_at => now() + interval '2 days'
  )).id is not null),
  'associate creates a valid student-targeted follow-up'
);

reset role;

-- Raw table constraint (followups_target_check, migration 0009) is the
-- backstop RLS/the RPC's own check both rely on -- still enforced directly.
select throws_ok(
  format(
    $$ insert into followups (organization_id, associate_id, reason, scheduled_at, status, created_by)
       values (%L, %L, 'No target at all', now() + interval '1 day', 'pending', %L) $$,
    'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001'
  ),
  'a raw insert with neither lead_id nor student_id violates followups_target_check'
);

-- ---------------------------------------------------------------------------
-- RLS: associate scoping, admin org-wide, cross-organization isolation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000002"}';
select is((select count(*)::int from followups where lead_id = 'f0000000-0000-0000-0000-000000000010'), 0,
  'a different associate in the same org cannot see this lead''s follow-ups');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from followups where organization_id = 'f0000000-0000-0000-0000-00000000000a'), 2,
  'the org admin sees every follow-up in their organization');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000004"}';
select is((select count(*)::int from followups where organization_id = 'f0000000-0000-0000-0000-00000000000a'), 0,
  'an admin from a different organization sees none of these follow-ups');
reset role;

-- ---------------------------------------------------------------------------
-- Status state machine + outcome guard
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';

select ok(
  (select (public.start_followup((select id from followups where reason = 'First Call'))).status = 'in_progress'),
  'start_followup moves pending -> in_progress'
);
select ok(
  (select started_at from followups where reason = 'First Call') is not null,
  'started_at is stamped on entering in_progress'
);

select throws_ok(
  format($$ update followups set outcome = 'payment_received' where id = %L $$, (select id::text from followups where reason = 'First Call')),
  'INVALID_OUTCOME: "payment_received" is not a valid outcome for follow-up type call',
  'guard_followup_outcome rejects an outcome that is not in this type''s outcome set'
);

select ok(
  (select (public.complete_followup((select id from followups where reason = 'First Call'), p_outcome => 'interested')) ->> 'followup' is not null),
  'complete_followup completes a follow-up with a valid outcome'
);

select throws_ok(
  format($$ update followups set status = 'pending' where id = %L $$, (select id::text from followups where reason = 'First Call')),
  'INVALID_STATUS_TRANSITION: completed -> pending is not a permitted follow-up status transition',
  'completed is terminal -- no transition back to pending is permitted'
);

reset role;

-- ---------------------------------------------------------------------------
-- Reschedule / snooze / cancel
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';

select ok(
  (select (public.reschedule_followup((select id from followups where reason = 'EMI Reminder'), now() + interval '5 days')).scheduled_at > now() + interval '4 days'),
  'reschedule_followup moves scheduled_at forward'
);

select throws_ok(
  format($$ select public.snooze_followup(%L, now() - interval '1 hour') $$, (select id::text from followups where reason = 'EMI Reminder')),
  'INVALID_FOLLOWUP: snooze time must be in the future',
  'snooze_followup rejects a snooze time in the past'
);

select ok(
  (select (public.snooze_followup((select id from followups where reason = 'EMI Reminder'), now() + interval '3 days')).status = 'snoozed'),
  'snooze_followup moves the follow-up into snoozed'
);
select is(
  (select snooze_count from followups where reason = 'EMI Reminder'), 1,
  'snooze_count increments on snooze'
);

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by, missed_at)
values ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Missed One', now() - interval '3 days', 'medium', 'missed', 'manual', 'f0000000-0000-0000-0000-000000000001', now() - interval '2 days');

select ok(
  (select (public.reschedule_followup((select id from followups where reason = 'Missed One'), now() + interval '1 day')).status = 'pending'),
  'rescheduling a missed follow-up clears it back to pending (never left stuck missed)'
);

select ok(
  (select (public.cancel_followup((select id from followups where reason = 'Missed One'), 'No longer needed')).status = 'cancelled'),
  'cancel_followup cancels a follow-up with a reason'
);
select is(
  (select cancel_reason from followups where reason = 'Missed One'), 'No longer needed',
  'cancel_reason is recorded'
);

reset role;

-- ---------------------------------------------------------------------------
-- complete_followup + confirmed next-follow-up, with duplicate prevention
-- ---------------------------------------------------------------------------

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by)
values ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Outcome Call', now(), 'medium', 'pending', 'manual', 'f0000000-0000-0000-0000-000000000001');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';

select is(
  (select public.suggest_next_followup('call', 'interested') ->> 'type'), 'call',
  'suggest_next_followup proposes a call for an "interested" outcome'
);

select ok(
  (select public.complete_followup(
    (select id from followups where reason = 'Outcome Call'), p_outcome => 'interested',
    p_create_next => true, p_next_type => 'call', p_next_scheduled_at => now() + interval '2 days', p_next_title => 'Follow up — interested'
  ) -> 'next_followup') is not null,
  'complete_followup creates the confirmed next follow-up when p_create_next is true'
);

select is(
  (select count(*)::int from followups where lead_id = 'f0000000-0000-0000-0000-000000000010' and status = 'pending' and reason = 'Follow up — interested'),
  1,
  'exactly one system_generated next follow-up exists for this lead'
);

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by)
values ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Second Outcome Call', now(), 'medium', 'pending', 'manual', 'f0000000-0000-0000-0000-000000000001');

-- ->> (not ->) so a JSON null collapses to a true SQL NULL text value here,
-- rather than comparing against the non-null jsonb value 'null'::jsonb.
select is(
  (select public.complete_followup(
    (select id from followups where reason = 'Second Outcome Call'), p_outcome => 'interested',
    p_create_next => true, p_next_type => 'call', p_next_scheduled_at => now() + interval '3 days', p_next_title => 'Another follow-up'
  ) ->> 'next_followup'),
  null,
  'a second completion for the same lead does not create a duplicate active follow-up (one is already pending)'
);

reset role;

-- ---------------------------------------------------------------------------
-- Next Action Engine
-- ---------------------------------------------------------------------------

-- A fresh, already-due call follow-up -- the soonest active one on this lead
-- (sooner than 'Follow up -- interested', which is 2 days out and so would
-- otherwise only justify WAIT, not a type-specific action).
insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by)
values ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Due Now Call', now() - interval '1 hour', 'high', 'pending', 'manual', 'f0000000-0000-0000-0000-000000000001');

select is(
  app.compute_lead_next_action('f0000000-0000-0000-0000-000000000010', 'new'),
  'CALL',
  'compute_lead_next_action returns CALL when the soonest active follow-up is a due call'
);
select is(
  app.compute_lead_next_action('f0000000-0000-0000-0000-000000000010', 'converted'),
  'NO_ACTION',
  'compute_lead_next_action returns NO_ACTION for a converted lead regardless of open follow-ups'
);

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select is(
  (select public.get_lead_next_action('f0000000-0000-0000-0000-000000000010') ->> 'next_action'),
  'CALL',
  'get_lead_next_action returns the same value for the profile-page RPC'
);
reset role;

-- ---------------------------------------------------------------------------
-- search_followups: bucket filtering
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';

select is(
  (select (public.search_followups(p_bucket => 'completed', p_lead_id => 'f0000000-0000-0000-0000-000000000010') ->> 'total_count')::int >= 2),
  true,
  'search_followups completed bucket finds the completed follow-ups on this lead'
);
select is(
  (select (public.search_followups(p_query => 'Followup Lead One') ->> 'total_count')::int >= 1),
  true,
  'search_followups matches by the joined lead''s name'
);

select ok(
  (select public.get_followup_work_summary('f0000000-0000-0000-0000-000000000001') ->> 'total_active_count') is not null,
  'get_followup_work_summary returns counts for a given associate'
);

reset role;

-- ---------------------------------------------------------------------------
-- Bulk ops + followups.assign permission
-- ---------------------------------------------------------------------------

insert into followups (organization_id, lead_id, associate_id, type, reason, scheduled_at, priority, status, source, created_by) values
  ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Bulk Target A', now() + interval '1 day', 'low', 'pending', 'manual', 'f0000000-0000-0000-0000-000000000001'),
  ('f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-000000000010', 'f0000000-0000-0000-0000-000000000001', 'call', 'Bulk Target B', now() + interval '2 days', 'low', 'pending', 'manual', 'f0000000-0000-0000-0000-000000000001');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select throws_ok(
  format($$ select public.bulk_assign_followups(array[%L]::uuid[], %L) $$, (select id::text from followups where reason = 'Bulk Target A'), 'f0000000-0000-0000-0000-000000000002'),
  'UNAUTHORIZED_ASSIGNMENT: missing followups.assign permission',
  'an associate cannot bulk-reassign follow-ups (no followups.assign permission)'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';
select is(
  (select (public.bulk_assign_followups(
    array[(select id from followups where reason = 'Bulk Target A'), (select id from followups where reason = 'Bulk Target B')],
    'f0000000-0000-0000-0000-000000000002'
  ) ->> 'success_count')::int),
  2,
  'an admin can bulk-reassign follow-ups'
);
select is(
  (select associate_id from followups where reason = 'Bulk Target A'), 'f0000000-0000-0000-0000-000000000002'::uuid,
  'the reassigned follow-up''s associate_id reflects the bulk assignment'
);

select is(
  (select (public.bulk_cancel_followups(array[
    (select id from followups where reason = 'Bulk Target A'),
    '00000000-0000-0000-0000-000000000000'::uuid
  ]) ->> 'success_count')::int),
  1,
  'bulk_cancel_followups: the real id succeeds'
);
select is(
  (select (public.bulk_cancel_followups(array[
    (select id from followups where reason = 'Bulk Target A'),
    '00000000-0000-0000-0000-000000000000'::uuid
  ]) ->> 'failure_count')::int) >= 1,
  true,
  'bulk_cancel_followups: a nonexistent id fails without aborting the batch'
);
reset role;

-- ---------------------------------------------------------------------------
-- Activity logging
-- ---------------------------------------------------------------------------

select ok(
  exists (select 1 from activity_logs where action = 'FOLLOWUP_CREATED' and entity_id = (select id from followups where reason = 'First Call')),
  'FOLLOWUP_CREATED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'FOLLOWUP_COMPLETED' and entity_id = (select id from followups where reason = 'Outcome Call')),
  'FOLLOWUP_COMPLETED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'FOLLOWUP_SNOOZED' and entity_id = (select id from followups where reason = 'EMI Reminder')),
  'FOLLOWUP_SNOOZED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'FOLLOWUP_CANCELLED' and entity_id = (select id from followups where reason = 'Missed One')),
  'FOLLOWUP_CANCELLED is recorded in activity_logs'
);
select ok(
  exists (select 1 from activity_logs where action = 'FOLLOWUP_RESCHEDULED' and entity_id = (select id from followups where reason = 'Missed One')),
  'FOLLOWUP_RESCHEDULED is recorded in activity_logs'
);

select * from finish();
rollback;
