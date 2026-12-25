-- Phase 8: calling queue/session lifecycle, native call initiation, the
-- SAVE & NEXT outcome workflow, multiple attempts, follow-up integration,
-- no-fake-telephony guarantees, no-auto-conversion, RLS/associate isolation,
-- and admin visibility. Same simulated-session technique as 003-009. Every
-- RPC/error-code/column referenced below was cross-checked directly against
-- its migration (069-076) while writing this file, not recalled from memory.

begin;
select plan(34);

create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'c8100000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase8.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'c8100000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase8.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'c8100000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase8.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'c8100000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase8.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('c8100000-0000-0000-0000-00000000000a', 'Calling Test Org', 'calling-test-org'),
  ('c8100000-0000-0000-0000-00000000000f', 'Calling Other Org', 'calling-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('c8100000-0000-0000-0000-00000000000b', 'c8100000-0000-0000-0000-00000000000a', 'organization', 'Calling Test HQ'),
  ('c8100000-0000-0000-0000-00000000000c', 'c8100000-0000-0000-0000-00000000000f', 'organization', 'Calling Other HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('c8100000-0000-0000-0000-000000000001', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'associate'),
  ('c8100000-0000-0000-0000-000000000002', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'associate'),
  ('c8100000-0000-0000-0000-000000000003', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'admin'),
  ('c8100000-0000-0000-0000-000000000004', 'c8100000-0000-0000-0000-00000000000f', 'c8100000-0000-0000-0000-00000000000c', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('c8100000-0000-0000-0000-000000000011', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'c8100000-0000-0000-0000-000000000001', 'Phase8 Lead One',   '+91 91111 00011', 'new'),
  ('c8100000-0000-0000-0000-000000000012', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'c8100000-0000-0000-0000-000000000001', 'Phase8 Lead Two',   '+91 91111 00012', 'new'),
  ('c8100000-0000-0000-0000-000000000013', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'c8100000-0000-0000-0000-000000000001', 'Phase8 Lead Three', '+91 91111 00013', 'new'),
  ('c8100000-0000-0000-0000-000000000014', 'c8100000-0000-0000-0000-00000000000a', 'c8100000-0000-0000-0000-00000000000b', 'c8100000-0000-0000-0000-000000000002', 'Phase8 Lead Four (other associate)', '+91 91111 00014', 'new');

-- ---------------------------------------------------------------------------
-- 1/2/3/4/5: bulk add to dialer + duplicate prevention + unauthorized-lead guard
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c8100000-0000-0000-0000-000000000001"}';

select is(
  (public.bulk_add_to_call_queue(array['c8100000-0000-0000-0000-000000000011','c8100000-0000-0000-0000-000000000012']::uuid[]) ->> 'success_count')::int,
  2,
  'bulk_add_to_call_queue queues two authorized leads'
);
select is(
  (public.bulk_add_to_call_queue(array['c8100000-0000-0000-0000-000000000011']::uuid[]) ->> 'skipped_count')::int,
  1,
  'adding an already-queued lead again is skipped, not a duplicate queue entry (brief section 2/30.5)'
);
select is(
  (select count(*)::int from call_queue where lead_id = 'c8100000-0000-0000-0000-000000000011' and status in ('pending','in_progress')),
  1,
  'exactly one open queue row exists for the duplicate-add attempt'
);
select is(
  (public.bulk_add_to_call_queue(array['c8100000-0000-0000-0000-000000000014']::uuid[]) ->> 'skipped_count')::int,
  1,
  'a lead assigned to a different associate is skipped, never silently queued (brief section 3/26/30.25)'
);

-- ---------------------------------------------------------------------------
-- 6/13: start a calling session -- attaches the queued (unattached) leads
-- ---------------------------------------------------------------------------

create temporary table t_session as
select public.start_call_session() as snap;

select is((select (snap->'session'->>'status') from t_session), 'active', 'start_call_session creates an active session');
select is((select (snap->'session'->>'total_queued')::int from t_session), 2, 'the session picks up both previously-queued leads');
select is((select jsonb_array_length(snap->'queue') from t_session), 2, 'get_current_call_session returns the full queue');

-- Calling start again while a session is already open must not create a
-- second one (idempotent get-or-create, brief section 13/14).
select is(
  (select count(*)::int from call_sessions where associate_id = 'c8100000-0000-0000-0000-000000000001' and status in ('active','paused')),
  1,
  'only one open session exists per associate'
);

-- ---------------------------------------------------------------------------
-- 7/26/29: native call initiation -- CALL_INITIATED only, never fake CONNECTED
-- ---------------------------------------------------------------------------

create temporary table t_queue_item as
select id as queue_item_id, lead_id from call_queue where session_id = (select (snap->'session'->>'id')::uuid from t_session) order by position limit 1;

create temporary table t_call as
select public.initiate_call(
  (select lead_id from t_queue_item),
  (select (snap->'session'->>'id')::uuid from t_session),
  (select queue_item_id from t_queue_item)
) as call;

select is((select (call).status from t_call), 'initiated'::call_status, 'initiate_call records CALL_INITIATED only');
select ok((select (call).duration_seconds from t_call) is null, 'no fake duration is ever recorded (brief section 18/29)');
select ok((select (call).recording_url from t_call) is null, 'no fake recording URL is ever recorded (brief section 19/29)');
select is((select status from call_queue where id = (select queue_item_id from t_queue_item)), 'in_progress'::call_queue_status, 'the queue item flips to in_progress once called');

-- ---------------------------------------------------------------------------
-- 8/9/10/17/22/23: SAVE & NEXT -- outcome, lead status, follow-up, activity,
-- queue/session progression, Next Action, all in one call
-- ---------------------------------------------------------------------------

create temporary table t_outcome as
select public.save_call_outcome(
  p_lead_id => (select lead_id from t_queue_item),
  p_outcome => 'interested',
  p_notes => 'Asked for evening batch details',
  p_call_id => (select (call).id from t_call),
  p_queue_item_id => (select queue_item_id from t_queue_item),
  p_create_followup => true,
  p_next_type => 'call_back',
  p_next_scheduled_at => now() + interval '2 days',
  p_priority => 'high'
) as result;

select is((select (result->'call'->>'status') from t_outcome), 'ended', 'the call is marked ended once an outcome is saved');
select ok((select (result->'call'->>'duration_seconds') from t_outcome) is null, 'ending the call still never invents a duration');
select is((select status from leads where id = (select lead_id from t_queue_item)), 'interested'::lead_status,
  'a brand-new lead reaches ''interested'' via the two-hop contacted transition (brief section 7)');
select is((select status from call_queue where id = (select queue_item_id from t_queue_item)), 'completed'::call_queue_status, 'the queue item is marked completed');
select is((select total_completed from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session)), 1, 'session total_completed increments');
select ok((select (result->'followup') from t_outcome) is not null, 'a follow-up is created when explicitly requested with a date (brief section 8/17)');
select is((select type from followups where id = (select (result->'followup'->>'id')::uuid from t_outcome)), 'call_back'::followup_type, 'the created follow-up has the requested type');
select ok(
  exists (select 1 from activity_logs where action = 'call_completed' and entity_id = (select lead_id from t_queue_item)),
  'a call_completed activity_logs row is recorded (brief section 23)'
);
select is(
  (select count(*)::int from call_attempts where lead_id = (select lead_id from t_queue_item)),
  1,
  'exactly one call_attempts row exists for this attempt'
);

-- Next Action: a call_back followup 2 days out is not yet due -> WAIT (reuses
-- the existing Phase 5 Next Action Engine, brief section 22 -- never duplicated).
select is(app.compute_lead_next_action((select lead_id from t_queue_item), 'interested'), 'WAIT', 'Next Action correctly reflects the not-yet-due follow-up');

-- ---------------------------------------------------------------------------
-- 8 (duplicate prevention): a second outcome save with a duplicate
-- create_followup request must not create a second active follow-up.
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$ select public.save_call_outcome(p_lead_id => %L, p_outcome => 'interested', p_queue_item_id => %L) $$,
    (select lead_id from t_queue_item), (select queue_item_id from t_queue_item)
  ),
  'QUEUE_ITEM_ALREADY_PROCESSED: this queue item was already completed',
  'saving an outcome twice for the same (already-completed) queue item is rejected, not silently duplicated'
);

-- ---------------------------------------------------------------------------
-- 16/28: 'converted' never auto-enrolls or auto-converts lead status
-- ---------------------------------------------------------------------------

create temporary table t_call3 as select public.initiate_call('c8100000-0000-0000-0000-000000000013') as call;

create temporary table t_outcome3 as
select public.save_call_outcome(
  p_lead_id => 'c8100000-0000-0000-0000-000000000013',
  p_outcome => 'converted',
  p_call_id => (select (call).id from t_call3)
) as result;

select is((select (result->>'proceed_to_enrollment')::boolean from t_outcome3), true, '''converted'' surfaces proceed_to_enrollment');
select is((select status from leads where id = 'c8100000-0000-0000-0000-000000000013'), 'new'::lead_status, '''converted'' never touches leads.status directly (brief section 7/29)');
select is((select count(*)::int from students where phone = '+91 91111 00013'), 0, '''converted'' never creates a student (brief section 28)');
select is((select count(*)::int from student_courses sc join students s on s.id = sc.student_id where s.phone = '+91 91111 00013'), 0, '''converted'' never creates an enrollment');

-- ---------------------------------------------------------------------------
-- 11/16: skip the remaining queue item -> session auto-completes
-- ---------------------------------------------------------------------------

create temporary table t_second_item as
select id from call_queue where session_id = (select (snap->'session'->>'id')::uuid from t_session) and status = 'pending';

select public.skip_call_queue_item((select id from t_second_item));

select is(
  (select status from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session)),
  'completed'::call_session_status,
  'the session auto-completes once no pending/in_progress items remain (brief section 6 step 8-ish / acceptance test step 23)'
);
select is(
  (select total_skipped from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session)),
  1,
  'total_skipped reflects the skip'
);

-- ---------------------------------------------------------------------------
-- 14 (pause/resume) on a fresh second session
-- ---------------------------------------------------------------------------

select public.bulk_add_to_call_queue(array['c8100000-0000-0000-0000-000000000013']::uuid[]);
create temporary table t_session2 as select public.start_call_session() as snap;

select public.pause_call_session((select (snap->'session'->>'id')::uuid from t_session2));
select is((select status from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session2)), 'paused'::call_session_status, 'pause_call_session pauses an active session');

select public.resume_call_session((select (snap->'session'->>'id')::uuid from t_session2));
select is((select status from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session2)), 'active'::call_session_status, 'resume_call_session resumes it, preserving queue position');

reset role;

-- ---------------------------------------------------------------------------
-- 20/21: RLS -- associate isolation + admin visibility
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c8100000-0000-0000-0000-000000000002"}';
select is(
  (select count(*)::int from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session2)),
  0,
  'a different associate cannot see this session (RLS)'
);
select throws_ok(
  format($$ select public.pause_call_session(%L) $$, (select (snap->'session'->>'id')::uuid from t_session2)),
  'SESSION_ACCESS_DENIED: not authorized to pause this calling session',
  'a different associate cannot pause another associate''s session'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c8100000-0000-0000-0000-000000000003"}';
select is(
  (select count(*)::int from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session2)),
  1,
  'the org admin can see the session'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"c8100000-0000-0000-0000-000000000004"}';
select is(
  (select count(*)::int from call_sessions where id = (select (snap->'session'->>'id')::uuid from t_session2)),
  0,
  'an admin from a different organization sees nothing'
);
reset role;

select * from finish();
rollback;
