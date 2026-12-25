-- ---------------------------------------------------------------------------
-- Franchise hierarchy milestone, part 3: the directory itself -- creating a
-- Main Franchise / Sub Franchise, listing them, drilling into one, and
-- moving an associate between units. Admin-only creation (confirmed
-- decision): a new 'org_units.manage' permission, auto-granted to
-- super_admin/admin by migration 0020's existing blanket insert, never
-- granted to franchise/sub_franchise.
-- ---------------------------------------------------------------------------

insert into permissions (key, category, label) values
  ('org_units.manage', 'admin', 'Create and manage Main Franchises and Sub Franchises')
on conflict do nothing;

insert into role_permissions (role, permission_key)
  select 'super_admin'::app_role, 'org_units.manage'
  union all
  select 'admin'::app_role, 'org_units.manage'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Create / status
-- ---------------------------------------------------------------------------

create function public.create_main_franchise(
  p_name          text,
  p_code          text default null,
  p_contact_phone text default null,
  p_contact_email text default null,
  p_address       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_root_id uuid;
  v_unit org_units;
begin
  if auth.uid() is null or not app.has_permission('org_units.manage') then
    raise exception 'UNAUTHORIZED: only an admin can create a Main Franchise';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'INVALID_NAME: name is required';
  end if;

  select id into v_root_id from org_units where organization_id = v_org_id and node_type = 'organization';
  if v_root_id is null then
    raise exception 'ORG_ROOT_NOT_FOUND: this organization has no root org_unit';
  end if;

  insert into org_units (organization_id, parent_id, node_type, name, code)
  values (v_org_id, v_root_id, 'franchise', trim(p_name), nullif(trim(coalesce(p_code, '')), ''))
  returning * into v_unit;

  insert into franchise_profiles (org_unit_id, contact_phone, contact_email, address)
  values (v_unit.id, nullif(trim(coalesce(p_contact_phone, '')), ''), nullif(trim(coalesce(p_contact_email, '')), ''), nullif(trim(coalesce(p_address, '')), ''));

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'main_franchise_created', 'org_units', v_unit.id, jsonb_build_object('name', v_unit.name, 'code', v_unit.code));

  return to_jsonb(v_unit);
end;
$$;

revoke all on function public.create_main_franchise from public, anon;
grant execute on function public.create_main_franchise to authenticated;

create function public.create_sub_franchise(
  p_main_franchise_org_unit_id uuid,
  p_name          text,
  p_code          text default null,
  p_contact_phone text default null,
  p_contact_email text default null,
  p_address       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_parent org_units;
  v_unit org_units;
begin
  if auth.uid() is null or not app.has_permission('org_units.manage') then
    raise exception 'UNAUTHORIZED: only an admin can create a Sub Franchise';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'INVALID_NAME: name is required';
  end if;

  select * into v_parent from org_units where id = p_main_franchise_org_unit_id and organization_id = v_org_id;
  if v_parent.id is null or v_parent.node_type <> 'franchise' then
    raise exception 'MAIN_FRANCHISE_NOT_FOUND: parent must be an existing Main Franchise in your organization';
  end if;

  insert into org_units (organization_id, parent_id, node_type, name, code)
  values (v_org_id, v_parent.id, 'sub_franchise', trim(p_name), nullif(trim(coalesce(p_code, '')), ''))
  returning * into v_unit;

  insert into sub_franchise_profiles (org_unit_id, contact_phone, contact_email, address)
  values (v_unit.id, nullif(trim(coalesce(p_contact_phone, '')), ''), nullif(trim(coalesce(p_contact_email, '')), ''), nullif(trim(coalesce(p_address, '')), ''));

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'sub_franchise_created', 'org_units', v_unit.id,
    jsonb_build_object('name', v_unit.name, 'code', v_unit.code, 'main_franchise_org_unit_id', v_parent.id));

  return to_jsonb(v_unit);
end;
$$;

revoke all on function public.create_sub_franchise from public, anon;
grant execute on function public.create_sub_franchise to authenticated;

create function public.set_org_unit_status(p_org_unit_id uuid, p_is_active boolean)
returns org_units
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_unit org_units;
begin
  if auth.uid() is null or not app.has_permission('org_units.manage') then
    raise exception 'UNAUTHORIZED: only an admin can change a franchise''s status';
  end if;

  select * into v_unit from org_units where id = p_org_unit_id and organization_id = v_org_id;
  if v_unit.id is null then
    raise exception 'ORG_UNIT_NOT_FOUND: org unit not found';
  end if;
  if v_unit.node_type = 'organization' then
    raise exception 'INVALID_TARGET: cannot change the organization root''s status';
  end if;

  update org_units set is_active = p_is_active, updated_at = now() where id = p_org_unit_id returning * into v_unit;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org_id, auth.uid(), 'org_unit_status_changed', 'org_units', v_unit.id, jsonb_build_object('is_active', p_is_active));

  return v_unit;
end;
$$;

revoke all on function public.set_org_unit_status from public, anon;
grant execute on function public.set_org_unit_status to authenticated;

-- ---------------------------------------------------------------------------
-- Directory + drill-down. Every rollup is a live count/sum against the real
-- ledger tables (same posture as get_associate_roster/business_analytics),
-- scoped by app.org_unit_is_within so a franchise calling get_*_detail for
-- its own unit, or list_sub_franchises for its own subtree, gets correct,
-- real numbers -- never org-wide ones.
-- ---------------------------------------------------------------------------

create function public.list_main_franchises()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'contact_phone', fp.contact_phone, 'contact_email', fp.contact_email, 'address', fp.address,
    'sub_franchise_count', (select count(*) from org_units c where c.parent_id = u.id and c.node_type = 'sub_franchise'),
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and p.student_course_id is not null and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'franchise' and app.is_admin_or_above();
$$;

revoke all on function public.list_main_franchises from public, anon;
grant execute on function public.list_main_franchises to authenticated;

comment on function public.list_main_franchises is
  'Admin-only directory (the where-clause''s app.is_admin_or_above() returns '
  'zero rows, not an error, for anyone else -- a franchise/sub_franchise '
  'sees its OWN unit via get_main_franchise_detail/get_sub_franchise_detail '
  'instead). student_courses.org_unit_id is the enrollment''s own unit; '
  'payments has no org_unit_id column, so revenue is scoped via the paying '
  'associate''s current unit (app.member_org_unit_id), same technique '
  'migration 0098 uses for calls/call_queue.';

create function public.get_main_franchise_detail(p_org_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when not app.can_access_org_unit(p_org_unit_id, u.organization_id) then null else jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'contact_phone', fp.contact_phone, 'contact_email', fp.contact_email, 'address', fp.address,
    'sub_franchise_count', (select count(*) from org_units c where c.parent_id = u.id and c.node_type = 'sub_franchise'),
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and p.student_course_id is not null and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'franchise' and u.organization_id = app.current_organization_id();
$$;

revoke all on function public.get_main_franchise_detail from public, anon;
grant execute on function public.get_main_franchise_detail to authenticated;

create function public.list_sub_franchises(p_main_franchise_org_unit_id uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'main_franchise_org_unit_id', u.parent_id, 'main_franchise_name', parent.name,
    'contact_phone', sp.contact_phone, 'contact_email', sp.contact_email, 'address', sp.address,
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and p.student_course_id is not null and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'sub_franchise'
    and (
      -- A specific main franchise requested: caller must be able to see it.
      (p_main_franchise_org_unit_id is not null and u.parent_id = p_main_franchise_org_unit_id and app.can_access_org_unit(p_main_franchise_org_unit_id, u.organization_id))
      -- Nothing requested: admin sees every sub-franchise; franchise/sub_franchise
      -- default to their own subtree.
      or (p_main_franchise_org_unit_id is null and app.can_access_org_unit(u.id, u.organization_id))
    );
$$;

revoke all on function public.list_sub_franchises from public, anon;
grant execute on function public.list_sub_franchises to authenticated;

create function public.get_sub_franchise_detail(p_org_unit_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case when not app.can_access_org_unit(p_org_unit_id, u.organization_id) then null else jsonb_build_object(
    'org_unit_id', u.id, 'name', u.name, 'code', u.code, 'is_active', u.is_active, 'created_at', u.created_at,
    'main_franchise_org_unit_id', u.parent_id, 'main_franchise_name', parent.name,
    'contact_phone', sp.contact_phone, 'contact_email', sp.contact_email, 'address', sp.address,
    'associate_count', (select count(*) from organization_members m where m.organization_id = u.organization_id and m.role = 'associate' and m.is_active and app.org_unit_is_within(u.id, m.org_unit_id)),
    'leads_count', (select count(*) from leads l where l.organization_id = u.organization_id and app.org_unit_is_within(u.id, l.org_unit_id)),
    'students_count', (select count(*) from students s where s.organization_id = u.organization_id and app.org_unit_is_within(u.id, s.org_unit_id)),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and p.student_course_id is not null and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'sub_franchise' and u.organization_id = app.current_organization_id();
$$;

revoke all on function public.get_sub_franchise_detail from public, anon;
grant execute on function public.get_sub_franchise_detail to authenticated;

-- ---------------------------------------------------------------------------
-- Move an associate to a different org_unit. Only touches
-- associate_profiles.org_unit_id + organization_members.org_unit_id (the
-- associate's CURRENT ownership) -- never rewrites org_unit_id on any past
-- lead/student/payment row (those keep whatever unit owned them at the
-- time, per the brief's "preserve historical attribution, do not silently
-- change history" rule).
-- ---------------------------------------------------------------------------

create function public.move_associate_org_unit(p_associate_id uuid, p_new_org_unit_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := app.current_organization_id();
  v_member organization_members;
  v_new_unit org_units;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if v_org_id is null then
    raise exception 'AUTH_REQUIRED: no active organization membership';
  end if;

  select * into v_member from organization_members where user_id = p_associate_id and organization_id = v_org_id and role = 'associate';
  if v_member.id is null then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found in your organization';
  end if;

  select * into v_new_unit from org_units where id = p_new_org_unit_id and organization_id = v_org_id;
  if v_new_unit.id is null or v_new_unit.node_type not in ('franchise', 'sub_franchise') then
    raise exception 'INVALID_TARGET: target must be an existing Main Franchise or Sub Franchise';
  end if;

  if not app.is_admin_or_above() and not (
    app.current_role() in ('franchise', 'sub_franchise')
    and (v_member.org_unit_id is null or app.can_access_org_unit(v_member.org_unit_id, v_org_id))
    and app.can_access_org_unit(p_new_org_unit_id, v_org_id)
  ) then
    raise exception 'UNAUTHORIZED: not authorized to move this associate';
  end if;

  update associate_profiles set org_unit_id = p_new_org_unit_id, updated_at = now() where user_id = p_associate_id;
  update organization_members set org_unit_id = p_new_org_unit_id, updated_at = now() where user_id = p_associate_id and organization_id = v_org_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org_id, auth.uid(), 'associate_moved', 'organization_members', p_associate_id,
    jsonb_build_object('org_unit_id', v_member.org_unit_id), jsonb_build_object('org_unit_id', p_new_org_unit_id));

  return jsonb_build_object('associate_id', p_associate_id, 'org_unit_id', p_new_org_unit_id);
end;
$$;

revoke all on function public.move_associate_org_unit from public, anon;
grant execute on function public.move_associate_org_unit to authenticated;

comment on function public.move_associate_org_unit is
  'Moves ONLY the associate''s current org_unit (associate_profiles + '
  'organization_members) -- never touches org_unit_id on any existing lead/ '
  'student/payment row. Those keep whichever unit owned them historically; '
  'only NEW records this associate creates after the move pick up the new '
  'unit (via app.member_org_unit_id, migration 0098/0099).';

-- ---------------------------------------------------------------------------
-- Payment-received notification: was admin/super_admin only. Now also
-- reaches the franchise/sub_franchise owner(s) whose subtree the paying
-- associate sits in.
-- ---------------------------------------------------------------------------

create or replace function app.ingest_razorpay_payment_notify_owners(p_organization_id uuid, p_associate_id uuid, p_amount numeric, p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_recipient_id uuid;
  v_associate_unit uuid := app.member_org_unit_id(p_associate_id, p_organization_id);
  v_associate_name text := coalesce((select full_name from profiles where id = p_associate_id), 'unknown');
begin
  for v_recipient_id in
    select user_id from organization_members
    where organization_id = p_organization_id and is_active
      and (
        role in ('admin', 'super_admin')
        or (role in ('franchise', 'sub_franchise') and v_associate_unit is not null and app.org_unit_is_within(org_unit_id, v_associate_unit))
      )
  loop
    perform app.create_notification(
      p_organization_id, v_recipient_id, 'payment.received', 'Razorpay payment received',
      'Rs ' || p_amount || ' received via Razorpay for associate ' || v_associate_name || '.',
      'payment', p_payment_id, 'normal'
    );
  end loop;
end;
$$;

comment on function app.ingest_razorpay_payment_notify_owners is
  'Reaches admin/super_admin (org-wide, as before) plus any franchise/ '
  'sub_franchise whose subtree contains the paying associate -- previously '
  '(migrations 0089/0090) this loop was admin/super_admin only.';

create or replace function app.process_razorpay_webhook_event(
  p_provider_event_id text,
  p_event_type        text,
  p_payload           jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
  v_link razorpay_payment_links;
  v_payment payments;
  v_provider_payment_id text;
  v_payment_link_provider_id text;
  v_amount numeric;
begin
  begin
    insert into payment_webhook_events (provider, provider_event_id, event_type, payload)
    values ('razorpay', p_provider_event_id, p_event_type, p_payload)
    returning id into v_event_id;
  exception when unique_violation then
    return jsonb_build_object('status', 'duplicate', 'provider_event_id', p_provider_event_id);
  end;

  if p_event_type <> 'payment_link.paid' then
    update payment_webhook_events set processing_status = 'processed', processed_at = now() where id = v_event_id;
    return jsonb_build_object('status', 'logged', 'event_id', v_event_id);
  end if;

  v_provider_payment_id := p_payload #>> '{payload,payment,entity,id}';
  v_payment_link_provider_id := p_payload #>> '{payload,payment_link,entity,id}';
  v_amount := round(coalesce((p_payload #>> '{payload,payment,entity,amount}')::numeric, 0) / 100.0, 2);

  if v_provider_payment_id is null or v_payment_link_provider_id is null then
    update payment_webhook_events
      set processing_status = 'failed', processed_at = now(), processing_error = 'Payload missing payload.payment.entity.id or payload.payment_link.entity.id'
      where id = v_event_id;
    return jsonb_build_object('status', 'failed', 'event_id', v_event_id, 'reason', 'malformed_payload');
  end if;

  select * into v_link from razorpay_payment_links where provider_payment_link_id = v_payment_link_provider_id;

  if v_link.id is null then
    update payment_webhook_events
      set processing_status = 'ignored', processed_at = now(),
          processing_error = 'No mapped razorpay_payment_links row for payment_link ' || v_payment_link_provider_id
      where id = v_event_id;
    return jsonb_build_object('status', 'ignored', 'event_id', v_event_id, 'reason', 'unmapped_payment_link');
  end if;

  select * into v_payment from payments where provider = 'razorpay' and provider_payment_id = v_provider_payment_id;
  if v_payment.id is null then
    insert into payments (
      student_course_id, amount, method, status, reference, occurred_at,
      organization_id, associate_id, provider, provider_payment_id, payment_link_id, currency
    ) values (
      null, v_amount, 'razorpay', 'paid', v_provider_payment_id, now(),
      v_link.organization_id, v_link.associate_id, 'razorpay', v_provider_payment_id, v_link.id, 'INR'
    )
    returning * into v_payment;

    perform events.emit('payment.received', jsonb_build_object(
      'payment_id', v_payment.id, 'associate_id', v_link.associate_id, 'amount', v_amount, 'reconciled', false
    ), v_link.organization_id);
    perform app.emit_payment_event('payment.received', v_link.organization_id, v_link.associate_id, jsonb_build_object(
      'payment_id', v_payment.id, 'amount', v_amount, 'reconciled', false
    ));

    perform app.create_notification(
      v_link.organization_id, v_link.associate_id, 'payment.received', 'Payment received',
      'Rs ' || v_amount || ' received via Razorpay -- not yet linked to a student.',
      'payment', v_payment.id, 'high'
    );
    perform app.ingest_razorpay_payment_notify_owners(v_link.organization_id, v_link.associate_id, v_amount, v_payment.id);
  end if;

  update payment_webhook_events
    set processing_status = 'processed', processed_at = now(), payment_id = v_payment.id, organization_id = v_link.organization_id
    where id = v_event_id;

  return jsonb_build_object('status', 'processed', 'event_id', v_event_id, 'payment_id', v_payment.id);
end;
$$;
