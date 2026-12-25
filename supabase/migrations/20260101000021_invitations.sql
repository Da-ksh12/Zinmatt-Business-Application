-- ---------------------------------------------------------------------------
-- Invitation / onboarding architecture. No production email provider exists
-- yet, so this is the backend half only: an admin (or franchise/sub_franchise
-- managing their own subtree) creates an invitation row and gets back a raw
-- token *once*; the invitee later presents that token to accept it. Nothing
-- here sends an email -- see docs/authentication.md for the exact local-dev
-- substitute (Inbucket, or handing the token over directly) and what changes
-- once a real provider exists.
-- ---------------------------------------------------------------------------

create type invitation_status as enum ('pending', 'accepted', 'expired', 'revoked');

create table invitations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  org_unit_id     uuid references org_units(id) on delete set null,
  email           text not null,
  role            app_role not null references roles(name),
  invited_by      uuid references profiles(id) on delete set null,
  token_hash      text not null, -- sha256 hex of the raw token; the raw token itself is never stored
  status          invitation_status not null default 'pending',
  expires_at      timestamptz not null,
  accepted_at     timestamptz,
  created_at      timestamptz not null default now()
);

-- One live invite per (email, org) at a time; re-inviting after expiry/revoke
-- is fine, re-inviting while one is still pending is not.
create unique index invitations_pending_email_org_idx on invitations(email, organization_id) where status = 'pending';
create index invitations_token_hash_idx on invitations(token_hash);
create index invitations_organization_id_idx on invitations(organization_id);

alter table invitations enable row level security;

-- Direct table access mirrors organization_members_write (migration 0014):
-- admin+ only. Franchise/sub_franchise still get to invite people into their
-- own subtree, but through public.create_invitation()'s own explicit check
-- below (same pattern as public.convert_lead_to_student /
-- public.reassign_lead) -- not by relaxing this table's RLS.
create policy invitations_select on invitations for select using (
  app.is_admin_or_above() and organization_id = app.current_organization_id()
);
create policy invitations_write on invitations for all
  using (app.is_admin_or_above() and organization_id = app.current_organization_id())
  with check (organization_id = app.current_organization_id());

-- ---------------------------------------------------------------------------
-- Create an invitation. Returns the raw token -- the only moment it exists in
-- plaintext anywhere. Caller must be admin+ within the organization, or
-- franchise/sub_franchise inviting into their own subtree.
-- ---------------------------------------------------------------------------

create function public.create_invitation(
  p_email       text,
  p_role        app_role,
  p_org_unit_id uuid default null,
  p_expires_in_days integer default 7
)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_token text;
  v_id uuid;
  v_expires timestamptz := now() + make_interval(days => greatest(p_expires_in_days, 1));
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if v_org_id is null then
    raise exception 'No active organization membership';
  end if;
  if not (
    app.is_admin_or_above()
    or (app.current_role() in ('franchise', 'sub_franchise') and app.can_access_org_unit(p_org_unit_id, v_org_id))
  ) then
    raise exception 'Not authorized to invite users into this scope';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into invitations (organization_id, org_unit_id, email, role, invited_by, token_hash, expires_at)
  values (v_org_id, p_org_unit_id, lower(p_email), p_role, auth.uid(), encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expires)
  returning id into v_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'USER_INVITED', 'invitations', v_id, jsonb_build_object('email', lower(p_email), 'role', p_role));

  return query select v_id, v_token, v_expires;
end;
$$;

grant execute on function public.create_invitation to authenticated;

-- ---------------------------------------------------------------------------
-- Accept an invitation. Must be called by an already-authenticated session
-- (the invitee sets their password via Supabase Auth's own invite/recovery
-- link first -- see docs/authentication.md -- *then* calls this to actually
-- get an organization_members row). Matches on token + email so one user's
-- token can't be redeemed by a different signed-in account.
-- ---------------------------------------------------------------------------

create function public.accept_invitation(p_token text)
returns organization_members
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invitation invitations;
  v_caller_email text;
  v_member organization_members;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select email into v_caller_email from profiles where id = auth.uid();

  select * into v_invitation from invitations
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  for update;

  if v_invitation.id is null then
    raise exception 'Invalid invitation token';
  end if;
  if v_invitation.status <> 'pending' then
    raise exception 'This invitation is % and can no longer be accepted', v_invitation.status;
  end if;
  if v_invitation.expires_at < now() then
    update invitations set status = 'expired' where id = v_invitation.id;
    raise exception 'This invitation has expired';
  end if;
  if lower(coalesce(v_caller_email, '')) <> lower(v_invitation.email) then
    raise exception 'This invitation was issued to a different email address';
  end if;

  insert into organization_members (user_id, organization_id, org_unit_id, role)
  values (auth.uid(), v_invitation.organization_id, v_invitation.org_unit_id, v_invitation.role)
  on conflict (user_id, organization_id) do update
    set org_unit_id = excluded.org_unit_id, role = excluded.role, is_active = true
  returning * into v_member;

  update profiles set status = 'active' where id = auth.uid() and status = 'invited';
  update invitations set status = 'accepted', accepted_at = now() where id = v_invitation.id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_invitation.organization_id, auth.uid(), 'INVITATION_ACCEPTED', 'invitations', v_invitation.id, jsonb_build_object('role', v_invitation.role));

  perform events.emit('user.invitation_accepted', jsonb_build_object('user_id', auth.uid(), 'organization_id', v_invitation.organization_id), v_invitation.organization_id);

  return v_member;
end;
$$;

grant execute on function public.accept_invitation to authenticated;

create function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update invitations set status = 'revoked'
  where id = p_invitation_id
    and status = 'pending'
    and (app.is_admin_or_above() or app.current_role() in ('franchise', 'sub_franchise'))
    and organization_id = app.current_organization_id();

  if not found then
    raise exception 'Invitation not found, already resolved, or not authorized';
  end if;
end;
$$;

grant execute on function public.revoke_invitation to authenticated;
