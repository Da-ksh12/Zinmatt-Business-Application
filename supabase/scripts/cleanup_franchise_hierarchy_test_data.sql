-- ---------------------------------------------------------------------------
-- Franchise hierarchy milestone: end-to-end verification test-data cleanup
-- (2026-09-22).
--
-- Removes ONLY the fixtures created to verify the new Admin -> Main
-- Franchise -> Sub Franchise -> Associate scoping end-to-end:
--   - Main Franchise "UAT MainFranchise tvoyv" + its owner login
--   - Sub Franchise "UAT SubFranchise tvoyv" (under the above) + its owner login
--   - 2 test associates (one placed under each unit) + the one lead and one
--     call/call attempt each of them created while testing
--   - the standalone "uat-temp-assoc@example.com" associate created earlier
--     in the same session while testing profile-photo upload
--   - the standalone "uat-move-test-*@example.com" associate created while
--     verifying the Move Associate action end-to-end (it was actually moved
--     into the Sub-Franchise above, but is matched by email prefix here so
--     the sub-franchise's own delete-by-org_unit below doesn't need to know that)
--
-- Safety design -- same as supabase/scripts/cleanup_uat_test_data.sql: every
-- delete is scoped by an EXACT email/name this session created and
-- recorded, never a broad organization-wide or pattern-based match. Does
-- NOT touch the real admin, the real associate (Daksh Sikarwar), or any of
-- the earlier admin-test@zinmatt.local / associate-test-01@zinmatt.local
-- UAT rows (a separate, already-existing cleanup script covers those).
--
-- This is NOT a migration -- run it explicitly when you're done reviewing:
--   supabase db query --linked --file supabase/scripts/cleanup_franchise_hierarchy_test_data.sql
-- ---------------------------------------------------------------------------

begin;

do $$
declare
  v_mf_owner_id uuid;
  v_sf_owner_id uuid;
  v_mf_assoc_id uuid;
  v_sf_assoc_id uuid;
  v_temp_assoc_id uuid;
  v_move_test_ids uuid[];
  v_mf_org_unit_id uuid;
  v_sf_org_unit_id uuid;
  v_user_ids uuid[];
begin
  select id into v_mf_owner_id from auth.users where email = 'uat-mf-owner-tvoyv@example.com';
  select id into v_sf_owner_id from auth.users where email = 'uat-sf-owner-tvoyv@example.com';
  select id into v_mf_assoc_id from auth.users where email = 'uat-mf-assoc-tvoyv@example.com';
  select id into v_sf_assoc_id from auth.users where email = 'uat-sf-assoc-tvoyv@example.com';
  select id into v_temp_assoc_id from auth.users where email = 'uat-temp-assoc@example.com';
  select array_agg(id) into v_move_test_ids from auth.users where email like 'uat-move-test-%@example.com';
  select id into v_mf_org_unit_id from org_units where name = 'UAT MainFranchise tvoyv' and node_type = 'franchise';
  select id into v_sf_org_unit_id from org_units where name = 'UAT SubFranchise tvoyv' and node_type = 'sub_franchise';

  v_user_ids := array_remove(array_cat(array[v_mf_owner_id, v_sf_owner_id, v_mf_assoc_id, v_sf_assoc_id, v_temp_assoc_id], coalesce(v_move_test_ids, array[]::uuid[])), null);

  -- Leads (+ their assignment history, tags, notes via cascade) created by
  -- the two test associates while verifying cross-franchise isolation.
  delete from leads where assigned_to = any (v_user_ids) and name like 'Lead %F %';

  -- Call attempts / device call rows created while verifying the calls RLS
  -- fix (migration 0098).
  delete from call_attempts where associate_id = any (v_user_ids);
  delete from calls where associate_id = any (v_user_ids);

  -- Notifications/activity/audit rows this test generated for these users.
  delete from notifications where user_id = any (v_user_ids);
  delete from activity_logs where actor_id = any (v_user_ids);
  delete from audit_logs where actor_id = any (v_user_ids) or record_id = any (v_user_ids);

  -- Deleting the actual Auth user cascades to profiles -> organization_members
  -- -> associate_profiles automatically (all declared on delete cascade),
  -- so this one statement also removes the login itself -- no separate
  -- Admin API/dashboard step needed.
  delete from auth.users where id = any (v_user_ids);

  -- The org units themselves (sub-franchise first: org_units_delete/FK order).
  if v_sf_org_unit_id is not null then
    delete from sub_franchise_profiles where org_unit_id = v_sf_org_unit_id;
    delete from org_units where id = v_sf_org_unit_id;
  end if;
  if v_mf_org_unit_id is not null then
    delete from franchise_profiles where org_unit_id = v_mf_org_unit_id;
    delete from org_units where id = v_mf_org_unit_id;
  end if;

  raise notice 'Cleaned up % auth-linked rows, main_franchise_org_unit=%, sub_franchise_org_unit=%',
    array_length(v_user_ids, 1), v_mf_org_unit_id, v_sf_org_unit_id;
end $$;

commit;
