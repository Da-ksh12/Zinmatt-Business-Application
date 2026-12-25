-- ---------------------------------------------------------------------------
-- Phase 10.5 UAT test-data cleanup.
--
-- Removes ONLY the test fixtures created for the Phase 10.5 end-to-end UAT
-- pass (2026-09-20): the two named test accounts (admin-test@zinmatt.local,
-- associate-test-01@zinmatt.local), the leads/webinar/course/batch/students/
-- payments/follow-ups/calls they created or that were created for them, and
-- nothing else.
--
-- Safety design -- this is NOT a pattern-based "delete anything named TEST"
-- script (a real associate could legitimately name a real lead "Test
-- Student" and a fuzzy match would eat production data). Every delete below
-- is scoped by an EXACT, hard-coded id or email that this session itself
-- created and recorded. If a row you expect to see here was created some
-- other way, it will NOT be touched -- that is intentional, not a bug.
--
-- This is NOT a migration -- do not put it in supabase/migrations or run it
-- via `supabase db push`. Run it explicitly and only when you are done with
-- the UAT test accounts:
--   supabase db query --linked --file supabase/scripts/cleanup_uat_test_data.sql
--
-- This NEVER touches the real admin (raushanzinmatt@gmail.com) or any other
-- production row -- it does not reference organization_id alone anywhere
-- (an org-wide filter would be too broad); every WHERE clause below names
-- specific ids created in this UAT pass.
-- ---------------------------------------------------------------------------

begin;

-- The two test users and everything keyed to them.
do $$
declare
  v_admin_id  uuid := 'a0000000-0000-0000-0000-00000000a001'; -- admin-test@zinmatt.local
  v_assoc_id  uuid := 'a0000000-0000-0000-0000-00000000a002'; -- associate-test-01@zinmatt.local
  v_webinar_id uuid := '833f4d9f-3be3-4349-9e7e-32668a412ad4'; -- "Zinmatt Test Webinar"
  v_course_id  uuid := 'a0000000-0000-0000-0000-00000000c001'; -- "UAT Test Course"
  v_batch_id   uuid := 'a0000000-0000-0000-0000-00000000b001'; -- "UAT Test Batch"
  v_lead_ids   uuid[];
  v_student_ids uuid[];
  v_sc_ids     uuid[];
begin
  select array_agg(id) into v_lead_ids from leads where created_by in (v_admin_id, v_assoc_id) or assigned_to in (v_admin_id, v_assoc_id);
  select array_agg(id) into v_student_ids from students where associate_id in (v_admin_id, v_assoc_id);
  select array_agg(id) into v_sc_ids from student_courses where associate_id in (v_admin_id, v_assoc_id);

  -- Payments / receipts / expectations (children of student_courses).
  delete from receipts where payment_id in (select id from payments where student_course_id = any(v_sc_ids));
  delete from payment_expectations where student_course_id = any(v_sc_ids);
  delete from payments where student_course_id = any(v_sc_ids);

  -- Calls / call attempts / call sessions / queue.
  delete from call_attempts where associate_id in (v_admin_id, v_assoc_id);
  delete from call_queue where lead_id = any(v_lead_ids);
  delete from calls where associate_id in (v_admin_id, v_assoc_id);
  delete from call_sessions where associate_id in (v_admin_id, v_assoc_id);

  -- Follow-ups tied to these leads/students.
  delete from followups where lead_id = any(v_lead_ids) or student_id = any(v_student_ids);

  -- Webinar registrations, then the webinar itself.
  delete from webinar_registrations where webinar_id = v_webinar_id;
  delete from webinars where id = v_webinar_id;

  -- Lead import staging rows, then the import records.
  delete from lead_import_rows where import_id in (select id from lead_imports where uploaded_by in (v_admin_id, v_assoc_id));
  delete from lead_imports where uploaded_by in (v_admin_id, v_assoc_id);

  -- Enrollments, then students, then leads.
  delete from student_courses where id = any(v_sc_ids);
  delete from students where id = any(v_student_ids);
  delete from leads where id = any(v_lead_ids);

  -- The test course/batch fixture.
  delete from batches where id = v_batch_id;
  delete from courses where id = v_course_id;

  -- generate_receipt() stamps the org's shared receipt-numbering row with
  -- whoever last issued a receipt -- a real, permanent, org-level settings
  -- row, never a test fixture. Detach the reference rather than deleting it.
  update organization_billing_settings set updated_by = null where updated_by in (v_admin_id, v_assoc_id);

  -- Notifications, activity/audit trail, then org membership, then the auth users themselves.
  delete from notifications where user_id in (v_admin_id, v_assoc_id);
  delete from activity_logs where actor_id in (v_admin_id, v_assoc_id);
  delete from audit_logs where actor_id in (v_admin_id, v_assoc_id);
  delete from organization_members where user_id in (v_admin_id, v_assoc_id);
  delete from profiles where id in (v_admin_id, v_assoc_id);
  delete from auth.users where id in (v_admin_id, v_assoc_id);

  raise notice 'UAT cleanup complete: % leads, % students, % student_courses removed.',
    coalesce(array_length(v_lead_ids, 1), 0), coalesce(array_length(v_student_ids, 1), 0), coalesce(array_length(v_sc_ids, 1), 0);
end $$;

commit;
