-- ---------------------------------------------------------------------------
-- SECURITY. Several write policies checked the admin role for reading and
-- updating rows but only checked the organization for INSERTING them. Any
-- signed-in member could therefore add rows directly through the API:
--   * an invitation for their own email with role 'admin', then accept it
--     and become administrator;
--   * a personal commission rule at any rate;
--   * courses with any fee.
-- Independent of the other pending migrations and safe to apply on its own.
-- No existing row is changed.
-- ---------------------------------------------------------------------------

alter policy invitations_write on invitations
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy commission_rules_write on commission_rules
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy courses_write on courses
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy system_settings_write on system_settings
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy webinars_write on webinars
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy tags_write on tags
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy org_units_update on org_units
  with check (app.is_admin_or_above() and organization_id = app.current_organization_id());

alter policy lead_imports_write on lead_imports
  with check (organization_id = app.current_organization_id() and (uploaded_by = auth.uid() or app.is_admin_or_above()));

-- Enrollment goes through enroll_student(); a direct insert may only add a
-- student to yourself.
alter policy students_insert on students
  with check (organization_id = app.current_organization_id() and (associate_id = auth.uid() or app.is_admin_or_above()));

-- A percentage above 100 is never a real commission.
alter table commission_rules
  add constraint commission_rules_percentage_range
  check (basis <> 'percentage' or (rate >= 0 and rate <= 100));

-- People edit their own profile (bio, location, ...) but must not move
-- themselves into another franchise: that moves their revenue with them.
-- Admins and franchise owners move associates through their own function.
create function app.trg_block_self_org_move()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.user_id = auth.uid()
     and not app.is_admin_or_above()
     and new.org_unit_id is distinct from (case when tg_op = 'UPDATE' then old.org_unit_id end) then
    raise exception 'UNAUTHORIZED: you cannot change your own franchise';
  end if;
  return new;
end;
$$;

create trigger associate_profiles_block_self_org_move
  before insert or update of org_unit_id on associate_profiles
  for each row
  execute function app.trg_block_self_org_move();
