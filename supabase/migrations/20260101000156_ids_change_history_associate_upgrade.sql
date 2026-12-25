-- The client's list of 16 December, part 3: an ID on every record, a history of
-- changes, and upgrading an associate to a franchise.

-- ---------------------------------------------------------------------------
-- History. The old trigger compared tg_op with lower case names, so it never
-- kept the previous values. It now does, for more tables.
-- ---------------------------------------------------------------------------
create or replace function app.audit_row_change()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb;
  v_org uuid;
  v_id uuid;
  v_ignore text[] := array['updated_at', 'created_at', 'ref_code', 'last_login_at', 'last_activity_at', 'reminder_generated_at', 'phone_normalized'];
begin
  v_row := coalesce(v_new, v_old);
  -- only a real change is worth a line
  if tg_op = 'UPDATE' and (v_old - v_ignore) = (v_new - v_ignore) then
    return new;
  end if;
  if v_row ? 'account_number' then
    v_old := case when v_old is null then null else v_old || jsonb_build_object('account_number', '····' || right(v_old ->> 'account_number', 4)) end;
    v_new := case when v_new is null then null else v_new || jsonb_build_object('account_number', '····' || right(v_new ->> 'account_number', 4)) end;
  end if;
  v_org := coalesce(
    (v_row ->> 'organization_id')::uuid,
    case
      when tg_table_name = 'batches' then (select organization_id from courses where id = (v_row ->> 'course_id')::uuid)
      when tg_table_name in ('profiles') then (select organization_id from organization_members where user_id = (v_row ->> 'id')::uuid limit 1)
      when tg_table_name in ('associate_profiles') then (select organization_id from organization_members where user_id = (v_row ->> 'user_id')::uuid limit 1)
    end,
    app.current_organization_id());
  if v_org is null then
    return coalesce(new, old);
  end if;
  v_id := coalesce(v_row ->> 'id', v_row ->> 'user_id', v_row ->> 'student_id', v_row ->> 'org_unit_id', v_row ->> 'organization_id')::uuid;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, old_values, new_values)
  values (v_org, (select id from profiles where id = auth.uid()), lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['student_courses', 'courses', 'batches', 'profiles', 'organization_members', 'associate_profiles', 'associate_bank_accounts',
    'commission_rules', 'refund_requests', 'organization_billing_settings', 'org_units', 'razorpay_payment_links', 'student_kyc_reviews']
  loop
    execute format('drop trigger if exists audit_%1$s on %1$I', t);
    execute format('create trigger audit_%1$s after update or delete on %1$I for each row execute function app.audit_row_change()', t);
  end loop;
end;
$$;
create index if not exists audit_logs_history_idx on audit_logs (organization_id, created_at desc) where action in ('update', 'delete');

-- A stored value as a person would read it: names instead of internal ids.
create or replace function app.history_value(p jsonb)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text := p #>> '{}';
  v_name text;
begin
  if p is null or jsonb_typeof(p) = 'null' or v = '' then
    return null;
  end if;
  if v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_name := coalesce(
      (select full_name from profiles where id = v::uuid), (select name from students where id = v::uuid), (select name from courses where id = v::uuid),
      (select name from batches where id = v::uuid), (select name from org_units where id = v::uuid));
    return coalesce(v_name, v);
  end if;
  return v;
end;
$$;

create or replace function public.list_change_history(p_table text default null, p_search text default null, p_from date default null, p_to date default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := app.current_organization_id();
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can see the change history';
  end if;
  return (
    with found as (
      select a.id, a.created_at, a.table_name, a.action, a.old_values, a.new_values, a.record_id, p.full_name as who,
        coalesce(
          coalesce(a.new_values, a.old_values) ->> 'name',
          coalesce(a.new_values, a.old_values) ->> 'full_name',
          (select s.name from student_courses sc join students s on s.id = sc.student_id where sc.id = (coalesce(a.new_values, a.old_values) ->> 'student_course_id')::uuid),
          (select name from students where id = (coalesce(a.new_values, a.old_values) ->> 'student_id')::uuid),
          (select full_name from profiles where id = coalesce((coalesce(a.new_values, a.old_values) ->> 'user_id')::uuid, (coalesce(a.new_values, a.old_values) ->> 'associate_id')::uuid)),
          ''
        ) as label,
        coalesce(a.new_values, a.old_values) ->> 'ref_code' as ref_code
      from audit_logs a
      left join profiles p on p.id = a.actor_id
      where a.organization_id = v_org and a.action in ('update', 'delete') and a.old_values is not null
        and (p_table is null or a.table_name = p_table)
        and (p_from is null or (a.created_at at time zone 'Asia/Kolkata')::date >= p_from)
        and (p_to is null or (a.created_at at time zone 'Asia/Kolkata')::date <= p_to)
    ),
    matched as (
      select * from found f
      where p_search is null or p_search = '' or f.label ilike '%' || p_search || '%' or coalesce(f.who, '') ilike '%' || p_search || '%'
        or coalesce(f.ref_code, '') ilike '%' || p_search || '%'
    )
    select jsonb_build_object(
      'total', (select count(*) from matched),
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id, 'at', m.created_at, 'table', m.table_name, 'action', m.action, 'by', m.who, 'label', m.label, 'ref_code', m.ref_code,
          'changes', coalesce((
            select jsonb_agg(jsonb_build_object('field', k.key, 'from', app.history_value(m.old_values -> k.key), 'to', app.history_value(m.new_values -> k.key)) order by k.key)
            from jsonb_object_keys(m.old_values) as k(key)
            where k.key not in ('id', 'organization_id', 'updated_at', 'created_at', 'last_login_at', 'last_activity_at', 'reminder_generated_at', 'phone_normalized', 'token_hash')
              and (m.action = 'delete' or (m.old_values -> k.key) is distinct from (m.new_values -> k.key))
          ), '[]'::jsonb)
        ) order by m.created_at desc)
        from (select * from matched order by created_at desc limit least(coalesce(p_limit, 50), 500) offset coalesce(p_offset, 0)) m
      ), '[]'::jsonb))
  );
end;
$$;
revoke all on function public.list_change_history(text, text, date, date, int, int) from public, anon;
grant execute on function public.list_change_history(text, text, date, date, int, int) to authenticated;

-- ---------------------------------------------------------------------------
-- A readable ID on every record: STU00001, PAY00001, CRS00001 ...
-- ---------------------------------------------------------------------------
create table if not exists code_counters (
  organization_id uuid not null references organizations(id) on delete cascade,
  prefix          text not null,
  last            integer not null default 0,
  primary key (organization_id, prefix)
);
alter table code_counters enable row level security;

create or replace function app.next_code(p_org uuid, p_prefix text)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v int;
begin
  insert into code_counters as c (organization_id, prefix, last) values (p_org, p_prefix, 1)
  on conflict (organization_id, prefix) do update set last = c.last + 1
  returning c.last into v;
  return p_prefix || lpad(v::text, 5, '0');
end;
$$;

create or replace function app.assign_ref_code()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_org uuid;
begin
  if new.ref_code is not null then
    return new;
  end if;
  if tg_table_name = 'batches' then
    select organization_id into v_org from courses where id = new.course_id;
  else
    v_org := new.organization_id;
  end if;
  if v_org is not null then
    new.ref_code := app.next_code(v_org, tg_argv[0]);
  end if;
  return new;
end;
$$;

do $$
declare
  r record;
begin
  for r in select * from (values
      ('students', 'STU', 'created_at'), ('payments', 'PAY', 'created_at'), ('courses', 'CRS', 'created_at'), ('batches', 'BAT', 'created_at'),
      ('leads', 'LED', 'created_at'), ('refund_requests', 'RFD', 'requested_at'), ('followups', 'FLW', 'created_at'), ('webinars', 'WEB', 'created_at')
    ) as x(t, prefix, ordered)
  loop
    execute format('alter table %I add column if not exists ref_code text', r.t);
    -- number what already exists, oldest first
    if r.t = 'batches' then
      execute format($q$with n as (select b.id, c.organization_id as org, row_number() over (partition by c.organization_id order by b.created_at, b.id) as rn
        from batches b join courses c on c.id = b.course_id where b.ref_code is null)
        update batches b set ref_code = %L || lpad(n.rn::text, 5, '0') from n where n.id = b.id$q$, r.prefix);
      execute format($q$insert into code_counters (organization_id, prefix, last) select c.organization_id, %L, count(*) from batches b join courses c on c.id = b.course_id group by 1
        on conflict (organization_id, prefix) do update set last = greatest(code_counters.last, excluded.last)$q$, r.prefix);
    else
      execute format($q$with n as (select id, row_number() over (partition by organization_id order by %I, id) as rn from %I where ref_code is null)
        update %I t set ref_code = %L || lpad(n.rn::text, 5, '0') from n where n.id = t.id$q$, r.ordered, r.t, r.t, r.prefix);
      execute format($q$insert into code_counters (organization_id, prefix, last) select organization_id, %L, count(*) from %I group by 1
        on conflict (organization_id, prefix) do update set last = greatest(code_counters.last, excluded.last)$q$, r.prefix, r.t);
    end if;
    execute format('drop trigger if exists %I on %I', r.t || '_ref_code', r.t);
    execute format('create trigger %I before insert on %I for each row execute function app.assign_ref_code(%L)', r.t || '_ref_code', r.t, r.prefix);
  end loop;
end;
$$;

-- Associates get their BA number the moment they are created.
create or replace function app.give_associate_code()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_next int;
begin
  if new.role::text <> 'associate' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('associate-codes', 0));
  if exists (select 1 from associate_profiles where user_id = new.user_id and nullif(btrim(coalesce(employee_code, '')), '') is not null) then
    return new;
  end if;
  select coalesce(max(substring(employee_code from '^BA([0-9]+)$')::int), 0) + 1 into v_next from associate_profiles;
  insert into associate_profiles (user_id, org_unit_id, employee_code) values (new.user_id, new.org_unit_id, 'BA' || lpad(v_next::text, 4, '0'))
  on conflict (user_id) do update set employee_code = excluded.employee_code, updated_at = now();
  return new;
end;
$$;
drop trigger if exists organization_members_associate_code on organization_members;
create trigger organization_members_associate_code after insert on organization_members
  for each row execute function app.give_associate_code();

do $$
declare
  r record;
  v_next int;
begin
  for r in select om.organization_id, om.user_id, om.org_unit_id from organization_members om left join associate_profiles ap on ap.user_id = om.user_id
    where om.role = 'associate' and nullif(btrim(coalesce(ap.employee_code, '')), '') is null order by om.organization_id, om.created_at
  loop
    select coalesce(max(substring(employee_code from '^BA([0-9]+)$')::int), 0) + 1 into v_next from associate_profiles;
    insert into associate_profiles (user_id, org_unit_id, employee_code) values (r.user_id, r.org_unit_id, 'BA' || lpad(v_next::text, 4, '0'))
    on conflict (user_id) do update set employee_code = excluded.employee_code;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- An associate becomes the owner of a franchise or sub-franchise, with the
-- same login. Their leads and students move with them.
-- ---------------------------------------------------------------------------
create or replace function public.upgrade_associate(p_associate_id uuid, p_type text, p_name text, p_parent_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := app.current_organization_id();
  v_member organization_members;
  v_parent org_units;
  v_unit org_units;
  v_pending numeric;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can upgrade an associate';
  end if;
  if p_type not in ('franchise', 'sub_franchise') then
    raise exception 'INVALID_TYPE: choose franchise or sub-franchise';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'INVALID_NAME: enter the franchise name';
  end if;
  select * into v_member from organization_members where user_id = p_associate_id and organization_id = v_org and role::text = 'associate' for update;
  if v_member.id is null then
    raise exception 'ASSOCIATE_NOT_FOUND: associate not found';
  end if;
  -- commission is paid to associates, so it has to be settled first
  select coalesce(sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type in ('payout', 'reversal')), 0)), 0)
    into v_pending from commissions c where c.associate_id = p_associate_id and c.organization_id = v_org;
  if v_pending > 0 then
    raise exception 'COMMISSION_PENDING: pay the pending commission of % first, then upgrade', v_pending;
  end if;

  if p_type = 'franchise' then
    select * into v_parent from org_units where organization_id = v_org and node_type = 'organization';
  else
    select * into v_parent from org_units where id = p_parent_id and organization_id = v_org and node_type = 'franchise';
    if v_parent.id is null then
      raise exception 'MAIN_FRANCHISE_NOT_FOUND: choose the main franchise it belongs to';
    end if;
  end if;

  insert into org_units (organization_id, parent_id, node_type, name)
  values (v_org, v_parent.id, p_type::org_node_type, btrim(p_name)) returning * into v_unit;
  if p_type = 'franchise' then
    insert into franchise_profiles (org_unit_id, owner_user_id) values (v_unit.id, p_associate_id);
  else
    insert into sub_franchise_profiles (org_unit_id, owner_user_id) values (v_unit.id, p_associate_id);
  end if;

  update organization_members set role = p_type::app_role, org_unit_id = v_unit.id, updated_at = now() where id = v_member.id;
  update associate_profiles set org_unit_id = v_unit.id, updated_at = now() where user_id = p_associate_id;
  update leads set org_unit_id = v_unit.id where organization_id = v_org and assigned_to = p_associate_id;
  update students set org_unit_id = v_unit.id where organization_id = v_org and associate_id = p_associate_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'associate_upgraded', 'organization_members', p_associate_id, jsonb_build_object('to', p_type, 'unit', v_unit.name));
  perform app.create_notification(v_org, p_associate_id, 'student.created', 'You are now a franchise owner',
    'You now manage ' || v_unit.name || '. Sign in again to see your new screens.', 'student', null, 'high');
  return jsonb_build_object('org_unit_id', v_unit.id, 'name', v_unit.name);
end;
$$;
revoke all on function public.upgrade_associate(uuid, text, text, uuid) from public, anon;
grant execute on function public.upgrade_associate(uuid, text, text, uuid) to authenticated;

-- refund requests show their ID too
CREATE OR REPLACE FUNCTION public.list_refund_requests(p_status text DEFAULT NULL::text, p_student_course_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with rows as (
    select r.id, r.ref_code, r.student_course_id, r.amount, r.reason, r.late,
      case when app.refund_request_expired(r) then 'expired' else r.status end as status,
      r.requested_at, r.requested_by, p1.full_name as requested_by_name,
      r.associate_by, p5.full_name as associate_by_name, r.associate_at, r.associate_note,
      r.admin_by, p2.full_name as admin_by_name, r.admin_at, r.admin_note,
      r.transfer_by, p3.full_name as transfer_by_name, r.transfer_at, r.transfer_note, r.transfer_reference,
      p4.full_name as closed_by_name, r.closed_at, r.close_note,
      s.id as student_id, s.name as student_name, s.phone as student_phone, s.associate_id as student_associate_id,
      c.name as course_name, b.name as batch_name, pa.full_name as associate_name, sc.amount_paid
    from refund_requests r
    join student_courses sc on sc.id = r.student_course_id
    join app.report_students() s on s.id = sc.student_id
    join courses c on c.id = sc.course_id
    left join batches b on b.id = sc.batch_id
    left join profiles pa on pa.id = s.associate_id
    left join profiles p1 on p1.id = r.requested_by
    left join profiles p2 on p2.id = r.admin_by
    left join profiles p3 on p3.id = r.transfer_by
    left join profiles p4 on p4.id = r.closed_by
    left join profiles p5 on p5.id = r.associate_by
    where r.organization_id = app.current_organization_id()
      and (p_student_course_id is null or r.student_course_id = p_student_course_id)
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by x.requested_at desc), '[]'::jsonb)
  from rows x
  where p_status is null or x.status = p_status
     or (p_status = 'pending' and x.status in ('pending_associate', 'pending_admin', 'pending_transfer'))
$function$
;
