-- ---------------------------------------------------------------------------
-- Authentication/authorization events -> audit_logs (the existing compliance
-- table from migration 0011, distinct from activity_logs -- see the comment
-- at the top of that migration). Where possible these ride on a column
-- GoTrue/Postgres already changes for us, so a client session can never
-- fabricate one by calling an RPC:
--
--   USER_LOGIN         auth.users.last_sign_in_at   (GoTrue updates this on every login)
--   PASSWORD_CHANGED   auth.users.encrypted_password
--   ROLE_CHANGED / ORGANIZATION_MEMBERSHIP_* / USER_SUSPENDED / USER_REACTIVATED /
--   USER_DEACTIVATED / PERMISSION_CHANGED   ordinary row changes on tables
--   this schema already writes to for other reasons.
--
-- USER_LOGOUT has no corresponding row change anywhere (session invalidation
-- is client + GoTrue-side), so it's the one event reported explicitly by the
-- client via public.log_auth_event() below -- deliberately the only action
-- that RPC accepts, so it can't be used to forge the others.
-- ---------------------------------------------------------------------------

create function app.audit_auth_login()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.last_sign_in_at is distinct from old.last_sign_in_at then
    update profiles set last_login_at = new.last_sign_in_at where id = new.id;

    insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
    select m.organization_id, new.id, 'USER_LOGIN', 'auth.users', new.id, jsonb_build_object('at', new.last_sign_in_at)
    from organization_members m where m.user_id = new.id and m.is_active
    order by m.created_at asc limit 1;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_login
  after update of last_sign_in_at on auth.users
  for each row execute function app.audit_auth_login();

create function app.audit_auth_password_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    insert into audit_logs (organization_id, actor_id, action, table_name, record_id)
    select m.organization_id, new.id, 'PASSWORD_CHANGED', 'auth.users', new.id
    from organization_members m where m.user_id = new.id and m.is_active
    order by m.created_at asc limit 1;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_password_change
  after update of encrypted_password on auth.users
  for each row execute function app.audit_auth_password_change();

-- ---------------------------------------------------------------------------
-- organization_members: created / role changed / membership changed
-- ---------------------------------------------------------------------------

create function app.audit_membership_created()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (new.organization_id, auth.uid(), 'ORGANIZATION_MEMBERSHIP_CREATED', 'organization_members', new.id, to_jsonb(new));
  return new;
end;
$$;

create trigger organization_members_audit_created
  after insert on organization_members
  for each row execute function app.audit_membership_created();

create function app.audit_membership_changed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.role is distinct from old.role then
    insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
    values (new.organization_id, auth.uid(), 'ROLE_CHANGED', 'organization_members', new.id,
      jsonb_build_object('role', old.role), jsonb_build_object('role', new.role));
  end if;

  if new.is_active is distinct from old.is_active or new.org_unit_id is distinct from old.org_unit_id then
    insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
    values (new.organization_id, auth.uid(), 'ORGANIZATION_MEMBERSHIP_CHANGED', 'organization_members', new.id, to_jsonb(old), to_jsonb(new));
  end if;

  return new;
end;
$$;

create trigger organization_members_audit_changed
  after update on organization_members
  for each row execute function app.audit_membership_changed();

-- ---------------------------------------------------------------------------
-- profiles.status: suspend / reactivate / deactivate. invited -> active is
-- skipped here -- that's the ordinary accept-invitation path, already logged
-- (with richer context) by public.accept_invitation itself.
-- ---------------------------------------------------------------------------

create function app.audit_profile_status_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_action text;
  v_org_id uuid;
begin
  if old.status = 'invited' and new.status = 'active' then
    return new;
  end if;

  v_action := case new.status
    when 'suspended' then 'USER_SUSPENDED'
    when 'deactivated' then 'USER_DEACTIVATED'
    when 'active' then 'USER_REACTIVATED'
    else null
  end;
  if v_action is null then
    return new;
  end if;

  select organization_id into v_org_id from organization_members
  where user_id = new.id and is_active order by created_at asc limit 1;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, auth.uid(), v_action, 'profiles', new.id,
    jsonb_build_object('status', old.status), jsonb_build_object('status', new.status));

  return new;
end;
$$;

create trigger profiles_audit_status_change
  after update of status on profiles
  for each row execute function app.audit_profile_status_change();

-- ---------------------------------------------------------------------------
-- role_permissions: any change to what a role can do is compliance-relevant
-- regardless of which organization is looking (it's platform-wide config).
-- ---------------------------------------------------------------------------

create function app.audit_permission_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into audit_logs (actor_id, action, table_name, old_values, new_values)
  values (
    auth.uid(), 'PERMISSION_CHANGED', 'role_permissions',
    case when tg_op in ('update', 'delete') then to_jsonb(old) else null end,
    case when tg_op in ('update', 'insert') then to_jsonb(new) else null end
  );
  return coalesce(new, old);
end;
$$;

create trigger role_permissions_audit_change
  after insert or update or delete on role_permissions
  for each row execute function app.audit_permission_change();

-- ---------------------------------------------------------------------------
-- public.log_auth_event: the one client-reported auth event (logout has no
-- row change to hang a trigger off). The allow-list is deliberately just
-- this one action so this RPC can never be used to forge USER_LOGIN,
-- PASSWORD_CHANGED, or anything else that's supposed to be trigger-verified.
-- ---------------------------------------------------------------------------

create function public.log_auth_event(p_action text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_action <> 'USER_LOGOUT' then
    raise exception 'log_auth_event does not accept %', p_action;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id)
  values (app.current_organization_id(), auth.uid(), p_action, 'auth.users', auth.uid());
end;
$$;

grant execute on function public.log_auth_event to authenticated;
