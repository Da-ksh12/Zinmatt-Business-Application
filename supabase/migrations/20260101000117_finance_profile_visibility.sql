-- ---------------------------------------------------------------------------
-- Another real bug found via live testing: Finance's dashboards need to
-- show associate NAMES (Commission, Tools Entitlement, Manual Payment), but
-- profiles_select_scoped has no finance branch, so every associate_name
-- join silently came back null ("Unassigned") even though associate_id
-- itself was correct. Same narrow, read-only extension pattern as the
-- other finance visibility fixes (migrations 0111/0115/0116).
-- ---------------------------------------------------------------------------

drop policy profiles_select_scoped on profiles;
create policy profiles_select_scoped on profiles for select using (
  exists (
    select 1 from organization_members m
    where m.user_id = profiles.id
      and (
        app.is_super_admin()
        or app.can_access_org_unit(m.org_unit_id, m.organization_id)
        or (m.organization_id = app.current_organization_id() and app.has_permission('finance.payments.view'))
      )
  )
);
