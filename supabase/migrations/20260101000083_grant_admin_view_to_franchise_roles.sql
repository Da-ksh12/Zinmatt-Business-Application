-- ---------------------------------------------------------------------------
-- A real, pre-existing gap found while building Phase 10's RequireAdmin
-- route guard (the first thing to actually consume `admin.view` --
-- confirmed via grep that RequirePermission/RequireAuth existed since
-- Phase 2 but were never wired into any route before this phase).
--
-- src/pages/marketing/Login.tsx's own PORTAL_BY_ROLE map (with an explicit
-- comment: "franchise/sub_franchise land on the admin one until a
-- dedicated shell exists") has always redirected a real franchise/
-- sub_franchise login to /admin. But migration 0020's role_permissions
-- seed only ever granted 'admin.view' to super_admin/admin (via the
-- blanket "every permission" insert) -- franchise/sub_franchise's explicit
-- permission lists never included it. This was harmless while nothing
-- checked the permission; it would have silently broken a real franchise/
-- sub_franchise login the moment RequireAdmin started enforcing it (they'd
-- sign in, get redirected to /admin by Login.tsx, then immediately get
-- bounced back to /app by the new guard). Fixed here instead of by
-- special-casing role names in the frontend, keeping role_permissions the
-- one place "what can this role do" is answered.
-- ---------------------------------------------------------------------------

insert into role_permissions (role, permission_key) values
  ('franchise', 'admin.view'),
  ('sub_franchise', 'admin.view')
on conflict do nothing;
