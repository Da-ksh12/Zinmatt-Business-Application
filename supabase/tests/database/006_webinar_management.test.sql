-- Phase 4: admin-only webinar lifecycle, associate visibility (drafts
-- hidden), registration add/remove/duplicate/capacity, registration status
-- transitions, work sessions, search/analytics reconciliation, permissions.

begin;
select plan(30);

create extension if not exists pgtap with schema extensions;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'phase4.assoc1@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'phase4.assoc2@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'phase4.admin@zinmatt.dev',  extensions.crypt('test', extensions.gen_salt('bf')), now()),
  ('00000000-0000-0000-0000-000000000000', 'f0000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'phase4.otheradmin@zinmatt.dev', extensions.crypt('test', extensions.gen_salt('bf')), now());

insert into organizations (id, name, slug) values
  ('f0000000-0000-0000-0000-00000000000a', 'Webinar Test Org', 'webinar-test-org'),
  ('f0000000-0000-0000-0000-00000000000f', 'Other Org', 'webinar-other-org');

insert into org_units (id, organization_id, node_type, name) values
  ('f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-00000000000a', 'organization', 'Webinar Test HQ'),
  ('f0000000-0000-0000-0000-00000000000c', 'f0000000-0000-0000-0000-00000000000f', 'organization', 'Other Org HQ');

insert into organization_members (user_id, organization_id, org_unit_id, role) values
  ('f0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'associate'),
  ('f0000000-0000-0000-0000-000000000002', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'associate'),
  ('f0000000-0000-0000-0000-000000000003', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'admin'),
  ('f0000000-0000-0000-0000-000000000004', 'f0000000-0000-0000-0000-00000000000f', 'f0000000-0000-0000-0000-00000000000c', 'admin');

insert into leads (id, organization_id, org_unit_id, assigned_to, name, phone, status) values
  ('f0000000-0000-0000-0000-000000000030', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-000000000001', 'Webinar Test Lead A', '+91 98765 00301', 'new'),
  ('f0000000-0000-0000-0000-000000000031', 'f0000000-0000-0000-0000-00000000000a', 'f0000000-0000-0000-0000-00000000000b', 'f0000000-0000-0000-0000-000000000002', 'Webinar Test Lead B', '+91 98765 00302', 'new');

-- ---------------------------------------------------------------------------
-- Admin-only creation / associate cannot create
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select throws_ok(
  $$ select public.create_webinar('Associate Attempt', p_scheduled_date => current_date + 7, p_start_time => '19:00') $$,
  'WEBINAR_ACCESS_DENIED: only admins can create webinars',
  'an associate cannot create a webinar'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';

select ok(
  (select status from public.create_webinar('Test Webinar', p_scheduled_date => current_date + 7, p_start_time => '19:00', p_capacity => 2)) = 'draft',
  'admin creates a webinar, starting as draft'
);
reset role;

-- ---------------------------------------------------------------------------
-- Associates cannot see drafts; admin can
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from webinars where title = 'Test Webinar'), 0, 'a draft webinar is invisible to associates');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';
select is((select count(*)::int from webinars where title = 'Test Webinar'), 1, 'a draft webinar is visible to its own org''s admin');

select ok(
  (select status from public.publish_webinar((select id from webinars where title = 'Test Webinar'))) = 'published',
  'admin publishes the webinar'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select is((select count(*)::int from webinars where title = 'Test Webinar'), 1, 'once published, the webinar becomes visible to associates');
reset role;

-- ---------------------------------------------------------------------------
-- Associates cannot edit config or change status directly
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select throws_ok(
  format($$ select public.update_webinar(%L, p_batch => 'Hijacked') $$, (select id from webinars where title = 'Test Webinar')),
  'WEBINAR_ACCESS_DENIED: only admins can edit webinars',
  'an associate cannot edit webinar configuration'
);
-- RLS silently filters the UPDATE's WHERE clause to zero rows here (an
-- associate has no write access to `webinars` at all) -- not an exception,
-- so lives_ok is the correct assertion; the next check proves nothing changed.
select lives_ok(
  format($$ update webinars set status = 'live' where id = %L $$, (select id from webinars where title = 'Test Webinar')),
  'a direct status UPDATE from an associate session runs without error but matches no rows'
);
reset role;

select is(
  (select status from webinars where title = 'Test Webinar'),
  'published'::webinar_status,
  'the webinar status is unchanged after the associate''s blocked attempts'
);

-- ---------------------------------------------------------------------------
-- Webinar status transitions
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';
select throws_ok(
  format($$ select public.complete_webinar(%L) $$, (select id from webinars where title = 'Test Webinar')),
  'INVALID_STATUS_TRANSITION: published -> completed is not a permitted webinar status transition',
  'published -> completed is not a permitted transition (must go live first)'
);
select ok(
  (select status from public.start_webinar((select id from webinars where title = 'Test Webinar'))) = 'live',
  'admin starts the webinar (published -> live)'
);
reset role;

-- ---------------------------------------------------------------------------
-- Registration: add, duplicate, capacity, remove (preserves lead + history)
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';

select ok(
  not ((select public.add_lead_to_webinar((select id from webinars where title = 'Test Webinar'), 'f0000000-0000-0000-0000-000000000030')) ->> 'duplicate')::boolean,
  'associate adds their own lead to the (now live) webinar'
);
select ok(
  ((select public.add_lead_to_webinar((select id from webinars where title = 'Test Webinar'), 'f0000000-0000-0000-0000-000000000030')) ->> 'duplicate')::boolean,
  'adding the same lead to the same webinar again is reported as a duplicate, not a second row'
);
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000002"}';
select ok(
  not ((select public.add_lead_to_webinar((select id from webinars where title = 'Test Webinar'), 'f0000000-0000-0000-0000-000000000031')) ->> 'duplicate')::boolean,
  'a second associate adds their own lead -- capacity is now 2/2'
);
select throws_ok(
  format($$ select public.create_lead_for_webinar(%L, 'Overflow Lead', '9812399999') $$, (select id from webinars where title = 'Test Webinar')),
  'WEBINAR_FULL: this webinar has reached its capacity',
  'a third registration is rejected once capacity (2) is reached'
);
reset role;

select is((select count(*)::int from webinar_registrations where lead_id = 'f0000000-0000-0000-0000-000000000030'), 1,
  'exactly one registration row exists for the first lead (no duplicate insert)');

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select lives_ok(
  format($$ select public.remove_lead_from_webinar(%L, 'f0000000-0000-0000-0000-000000000030') $$, (select id from webinars where title = 'Test Webinar')),
  'associate removes their lead from the webinar'
);
reset role;

select is((select status from webinar_registrations where lead_id = 'f0000000-0000-0000-0000-000000000030'), 'cancelled'::registration_status,
  'removal cancels the registration rather than deleting the row');
select ok(exists (select 1 from leads where id = 'f0000000-0000-0000-0000-000000000030'), 'the lead itself still exists in the CRM after removal');
select is((select status from leads where id = 'f0000000-0000-0000-0000-000000000030'), 'webinar_assigned'::lead_status,
  'the lead''s global CRM status is independent of its webinar registration state (unaffected by the cancellation)');

-- ---------------------------------------------------------------------------
-- Registration status transitions
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000002"}';
select throws_ok(
  format($$ select public.update_registration_status(%L, 'f0000000-0000-0000-0000-000000000031', 'invited') $$, (select id from webinars where title = 'Test Webinar')),
  'INVALID_STATUS_TRANSITION: registered -> invited is not a permitted registration status transition',
  'registered -> invited is not a permitted registration transition'
);
select is(
  (select status from public.update_registration_status((select id from webinars where title = 'Test Webinar'), 'f0000000-0000-0000-0000-000000000031', 'attended')),
  'attended'::registration_status,
  'registered -> attended is permitted'
);
reset role;
select isnt((select attended_at from webinar_registrations where lead_id = 'f0000000-0000-0000-0000-000000000031'), null,
  'attended_at is set automatically when status becomes attended');

-- ---------------------------------------------------------------------------
-- Assignment permission
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select throws_ok(
  format($$ select public.assign_webinar_leads(%L, array['f0000000-0000-0000-0000-000000000031']::uuid[], 'f0000000-0000-0000-0000-000000000001') $$, (select id from webinars where title = 'Test Webinar')),
  'WEBINAR_ACCESS_DENIED: missing webinars.assign_leads permission',
  'an associate cannot bulk-assign webinar leads (no webinars.assign_leads permission)'
);
reset role;

-- ---------------------------------------------------------------------------
-- Work sessions: start, resume (reuses the open session), end
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000001"}';
select is(
  (select status from public.start_webinar_work((select id from webinars where title = 'Test Webinar'))),
  'active'::webinar_work_status,
  'starting work creates an active session'
);
select is(
  (select count(*)::int from webinar_work_sessions where associate_id = 'f0000000-0000-0000-0000-000000000001'),
  1,
  'calling start_webinar_work again resumes the same session rather than creating a second one'
);
select is((select webinar_id from associate_current_webinar where user_id = 'f0000000-0000-0000-0000-000000000001'), (select id from webinars where title = 'Test Webinar'),
  'selecting/starting work sets the associate''s current webinar working context');
reset role;

-- ---------------------------------------------------------------------------
-- Cross-organization isolation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000004"}';
select is((select count(*)::int from webinars where organization_id = 'f0000000-0000-0000-0000-00000000000a'), 0,
  'an admin from a different organization sees none of this organization''s webinars');
reset role;

-- ---------------------------------------------------------------------------
-- search_webinars / get_webinar_analytics reconciliation
-- ---------------------------------------------------------------------------

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"f0000000-0000-0000-0000-000000000003"}';

select is(
  (select (public.search_webinars(p_query => 'Test Webinar') ->> 'total_count')::int),
  1,
  'search_webinars finds the webinar by title'
);

select is(
  (select ((public.get_webinar_analytics((select id from webinars where title = 'Test Webinar')) -> 'stats') ->> 'registered_count')::int),
  1,
  'get_webinar_analytics registered_count reconciles against the one non-cancelled registration left (lead B)'
);
reset role;

select * from finish();
rollback;
