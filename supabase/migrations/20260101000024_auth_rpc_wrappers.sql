-- ---------------------------------------------------------------------------
-- Two more narrow `public` wrappers (see migration 0017 for why this pattern
-- exists): one read (the single round-trip the frontend's session bootstrap
-- calls after login -- profile status + membership + role + permissions in
-- one shot) and one privileged write (admin-authorized account status
-- changes, never a raw UPDATE the frontend could point at any row).
-- ---------------------------------------------------------------------------

create function public.get_current_access()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'user_id', auth.uid(),
    'status', (select status from profiles where id = auth.uid()),
    'organization_id', app.current_organization_id(),
    'org_unit_id', app.current_org_unit_id(),
    'role', app.current_role(),
    'permissions', coalesce(
      (select jsonb_agg(permission_key) from role_permissions where role = app.current_role()),
      '[]'::jsonb
    )
  );
$$;

grant execute on function public.get_current_access to authenticated;

comment on function public.get_current_access is
  'Single round trip for the frontend session bootstrap: who am I, what''s my '
  'account status, which organization/org_unit/role, and what can my role do. '
  'Returns nulls/[] for an authenticated user with no active membership or a '
  'non-active profile status, rather than erroring -- the frontend treats '
  'that as "signed in, but nothing to show yet", not a crash.';

-- ---------------------------------------------------------------------------
-- Admin-authorized account status changes. A caller can never touch their
-- own status through this path, never set 'invited' (that's only entered via
-- the invitation flow), and can never act on a peer or superior in the role
-- hierarchy (checked by level, roles.level: lower = more authority) unless
-- they're super_admin.
-- ---------------------------------------------------------------------------

create function public.set_profile_status(p_user_id uuid, p_status profile_status)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_target organization_members;
  v_caller_level smallint;
  v_target_level smallint;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'Cannot change your own account status through this function';
  end if;
  if p_status = 'invited' then
    raise exception 'invited is only ever set by the invitation flow';
  end if;

  select * into v_target from organization_members
  where user_id = p_user_id
    and (app.is_super_admin() or organization_id = app.current_organization_id())
  order by created_at asc limit 1;

  if v_target.id is null then
    raise exception 'User not found in your organization';
  end if;

  if not (
    app.is_admin_or_above()
    or (app.current_role() in ('franchise', 'sub_franchise') and app.can_access_org_unit(v_target.org_unit_id, v_target.organization_id))
  ) then
    raise exception 'Not authorized to change this user''s status';
  end if;

  select level into v_caller_level from roles where name = app.current_role();
  select level into v_target_level from roles where name = v_target.role;

  if not app.is_super_admin() and v_target_level <= v_caller_level then
    raise exception 'Cannot change the status of a user at or above your own authority level';
  end if;

  update profiles set status = p_status where id = p_user_id;
end;
$$;

grant execute on function public.set_profile_status to authenticated;
