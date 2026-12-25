-- ---------------------------------------------------------------------------
-- 14 December 2026: payment proof uploads, and gaps found by auditing how
-- records stay in step with each other.
-- ---------------------------------------------------------------------------

-- 1. Payment proof (screenshot of a UPI / QR / bank / card payment) ----------

create function app.can_see_payment(p_payment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from payments p
    where p.id = p_payment_id
      and p.organization_id = app.current_organization_id()
      and (p.associate_id = app.current_user_id()
           or app.is_admin_or_above()
           or app.has_permission('finance.payments.view')
           or app.can_access_org_unit(app.member_org_unit_id(p.associate_id, p.organization_id), p.organization_id))
  )
$$;
grant execute on function app.can_see_payment(uuid) to authenticated, service_role;

create table payment_proofs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  payment_id      uuid not null references payments(id) on delete cascade,
  file_path       text not null unique,
  file_name       text not null,
  uploaded_by     uuid not null references profiles(id),
  created_at      timestamptz not null default now()
);
create index payment_proofs_payment_idx on payment_proofs(payment_id);
alter table payment_proofs enable row level security;
create policy payment_proofs_select on payment_proofs for select using (app.can_see_payment(payment_id));
-- Write-once: rows are added by add_payment_proof() and never changed.
revoke insert, update, delete, truncate on payment_proofs from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

-- Files live under <payment id>/... . No update or delete policy exists, so a
-- proof cannot be swapped or removed from the app.
create policy payment_proof_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'payment-proofs'
  and case when (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
           then app.can_see_payment(((storage.foldername(name))[1])::uuid) else false end
);
create policy payment_proof_files_select on storage.objects for select to authenticated using (
  bucket_id = 'payment-proofs'
  and case when (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
           then app.can_see_payment(((storage.foldername(name))[1])::uuid) else false end
);

create function public.add_payment_proof(p_payment_id uuid, p_file_path text, p_file_name text)
returns payment_proofs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row payment_proofs;
begin
  if auth.uid() is null or not app.can_see_payment(p_payment_id) then
    raise exception 'UNAUTHORIZED: not authorized for this payment';
  end if;
  if p_file_path is null or p_file_path not like p_payment_id::text || '/%' then
    raise exception 'INVALID_PROOF: wrong file location';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'payment-proofs' and name = p_file_path) then
    raise exception 'NOT_UPLOADED: the file did not arrive, please try again';
  end if;
  insert into payment_proofs (organization_id, payment_id, file_path, file_name, uploaded_by)
  values (app.current_organization_id(), p_payment_id, p_file_path, left(coalesce(nullif(trim(p_file_name), ''), 'proof'), 200), auth.uid())
  returning * into v_row;
  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_row.organization_id, auth.uid(), 'payment_proof_added', 'payment_proofs', v_row.id, jsonb_build_object('payment_id', p_payment_id));
  return v_row;
end;
$$;
revoke all on function public.add_payment_proof(uuid, text, text) from public, anon;
grant execute on function public.add_payment_proof(uuid, text, text) to authenticated;

-- 2. Students and leads are filed under their associate's franchise ------------
-- Revenue screens already follow the associate's current franchise; students
-- and leads kept the old one after a move, so franchise screens disagreed.

create function app.trg_student_follows_unit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_unit uuid;
begin
  select org_unit_id into v_unit from organization_members where user_id = new.associate_id and organization_id = new.organization_id;
  if v_unit is not null then
    new.org_unit_id := v_unit;
  end if;
  return new;
end;
$$;

create trigger students_follow_associate_unit
  before insert or update of associate_id, org_unit_id on students
  for each row execute function app.trg_student_follows_unit();

create function app.trg_lead_follows_unit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_unit uuid;
begin
  select org_unit_id into v_unit from organization_members where user_id = new.assigned_to and organization_id = new.organization_id;
  if v_unit is not null then
    new.org_unit_id := v_unit;
  end if;
  return new;
end;
$$;

create trigger leads_follow_owner_unit
  before insert or update of assigned_to, org_unit_id on leads
  for each row execute function app.trg_lead_follows_unit();

create function app.trg_member_unit_moved()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.org_unit_id is not null and new.org_unit_id is distinct from old.org_unit_id then
    update students set org_unit_id = new.org_unit_id where associate_id = new.user_id and organization_id = new.organization_id;
    update leads set org_unit_id = new.org_unit_id where assigned_to = new.user_id and organization_id = new.organization_id;
  end if;
  return null;
end;
$$;

create trigger organization_members_move_records
  after update of org_unit_id on organization_members
  for each row execute function app.trg_member_unit_moved();

update students s set org_unit_id = m.org_unit_id from organization_members m
  where m.user_id = s.associate_id and m.organization_id = s.organization_id
    and m.org_unit_id is not null and s.org_unit_id is distinct from m.org_unit_id;
update leads l set org_unit_id = m.org_unit_id from organization_members m
  where m.user_id = l.assigned_to and m.organization_id = l.organization_id
    and m.org_unit_id is not null and l.org_unit_id is distinct from m.org_unit_id;

-- 3. EMI due and overdue tell the associate ------------------------------------
-- The sweep only queued events for a dispatcher that is not scheduled.

create or replace function app.sweep_installment_due_dates()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in
    update installments i set status = 'due'
    from payment_plans pp, student_courses sc, students s
    where i.status = 'upcoming' and i.due_date <= v_today
      and pp.id = i.payment_plan_id and sc.id = pp.student_course_id and s.id = sc.student_id
    returning i.amount, s.id as student_id, s.name, s.associate_id, s.organization_id
  loop
    if r.associate_id is not null then
      perform app.create_notification(r.organization_id, r.associate_id, 'emi.due', 'Instalment due today',
        'Rs ' || r.amount || ' due from ' || r.name || '.', 'student', r.student_id);
    end if;
  end loop;

  for r in
    update installments i set status = 'overdue'
    from payment_plans pp, student_courses sc, students s
    where i.status = 'due' and i.due_date < v_today
      and pp.id = i.payment_plan_id and sc.id = pp.student_course_id and s.id = sc.student_id
    returning i.amount, s.id as student_id, s.name, s.associate_id, s.organization_id
  loop
    if r.associate_id is not null then
      perform app.create_notification(r.organization_id, r.associate_id, 'emi.overdue', 'Instalment overdue',
        'Rs ' || r.amount || ' from ' || r.name || ' is overdue.', 'student', r.student_id, 'high');
    end if;
  end loop;
end;
$$;

-- 4. Live-update messages carry no money details --------------------------------
-- Screens only need to know that something changed; they re-read through the
-- access rules. Any member can listen on the organisation channel.

create or replace function app.emit_payment_event(p_event text, p_organization_id uuid, p_associate_id uuid, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform realtime.send('{}'::jsonb, p_event, 'organization:' || p_organization_id::text, true);
    if p_associate_id is not null then
      perform realtime.send('{}'::jsonb, p_event, 'user:' || p_associate_id::text, true);
    end if;
  exception when others then
    raise warning 'realtime.send failed for event % (org %): %', p_event, p_organization_id, sqlerrm;
  end;
end;
$$;

-- 5. Refunds made inside Razorpay ------------------------------------------------

alter table refunds add column provider_refund_id text unique;

create function public.record_razorpay_refund(p_provider_refund_id text, p_provider_payment_id text, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
  v_amount numeric;
  v_existing uuid;
  v_refund_id uuid;
  v_admin uuid;
begin
  if p_provider_refund_id is null or p_amount is null or p_amount <= 0 then
    return jsonb_build_object('status', 'ignored', 'reason', 'malformed');
  end if;
  select * into v_payment from payments where provider = 'razorpay' and provider_payment_id = p_provider_payment_id for update;
  if v_payment.id is null then
    return jsonb_build_object('status', 'ignored', 'reason', 'payment_not_in_app');
  end if;
  if exists (select 1 from refunds where provider_refund_id = p_provider_refund_id) then
    return jsonb_build_object('status', 'duplicate');
  end if;

  -- Finance already entered this one by hand: tie the two together.
  select id into v_existing from refunds
    where payment_id = v_payment.id and provider_refund_id is null and amount = p_amount and status <> 'failed'
    order by created_at desc limit 1;
  if v_existing is not null then
    update refunds set provider_refund_id = p_provider_refund_id where id = v_existing;
    return jsonb_build_object('status', 'matched');
  end if;

  v_amount := least(p_amount, v_payment.amount - v_payment.refunded_amount);
  if v_amount <= 0 then
    return jsonb_build_object('status', 'ignored', 'reason', 'already_fully_refunded');
  end if;

  -- No 7-day check: the money has already gone back.
  insert into refunds (payment_id, amount, reason, status, refunded_at, provider_refund_id)
  values (v_payment.id, v_amount, 'Refunded in Razorpay', 'paid', now(), p_provider_refund_id)
  returning id into v_refund_id;
  if v_payment.student_course_id is not null then
    update student_courses set amount_paid = amount_paid - v_amount, updated_at = now() where id = v_payment.student_course_id;
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_payment.organization_id, null, 'razorpay_refund_recorded', 'refunds', v_refund_id,
    jsonb_build_object('payment_id', v_payment.id, 'amount', v_amount, 'razorpay_refund_id', p_provider_refund_id));

  for v_admin in
    select user_id from organization_members
    where organization_id = v_payment.organization_id and is_active and (role in ('admin', 'super_admin') or user_id = v_payment.associate_id)
  loop
    perform app.create_notification(v_payment.organization_id, v_admin, 'refund.processed', 'Refund made in Razorpay',
      'Rs ' || v_amount || ' was refunded in Razorpay and has been recorded.', 'payment', v_payment.id, 'high');
  end loop;
  perform app.emit_payment_event('refund.processed', v_payment.organization_id, v_payment.associate_id, '{}'::jsonb);

  return jsonb_build_object('status', 'recorded', 'amount', v_amount);
end;
$$;
revoke all on function public.record_razorpay_refund(text, text, numeric) from public, anon, authenticated;
grant execute on function public.record_razorpay_refund(text, text, numeric) to service_role;

-- 6. Find a Razorpay payment that never reached the app --------------------------
-- The Razorpay account is shared, so most unrecorded events belong to others.
-- Search only: nothing is listed without a phone, name, email or payment id.

create function public.find_unrecorded_razorpay(p_search text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := trim(coalesce(p_search, ''));
  v_digits text := regexp_replace(coalesce(p_search, ''), '\D', '', 'g');
  v_is_number boolean := v_q ~ '^[+\d\s-]+$';
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.has_permission('finance.payments.create')) then
    raise exception 'UNAUTHORIZED: only admin or finance can search Razorpay payments';
  end if;
  if (v_is_number and length(v_digits) < 6) or (not v_is_number and length(v_q) < 4) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.paid_at desc) from (
      select * from (
        select distinct on (e.payload #>> '{payload,payment,entity,id}')
          e.payload #>> '{payload,payment,entity,id}' as payment_id,
          round((e.payload #>> '{payload,payment,entity,amount}')::numeric / 100.0, 2) as amount,
          to_timestamp((e.payload #>> '{payload,payment,entity,created_at}')::double precision) as paid_at,
          coalesce(e.payload #>> '{payload,payment,entity,notes,name}', '') as name,
          coalesce(e.payload #>> '{payload,payment,entity,notes,phone}', e.payload #>> '{payload,payment,entity,contact}', '') as phone,
          coalesce(e.payload #>> '{payload,payment,entity,notes,email}', e.payload #>> '{payload,payment,entity,email}', '') as email
        from payment_webhook_events e
        where e.provider = 'razorpay' and e.payload #>> '{payload,payment,entity,status}' = 'captured'
        order by 1, e.received_at
      ) c
      where not exists (select 1 from payments p where p.provider_payment_id = c.payment_id)
        and (
          (v_is_number and regexp_replace(c.phone, '\D', '', 'g') like '%' || right(v_digits, 10) || '%')
          or lower(c.payment_id) = lower(v_q)
          or (not v_is_number and (c.name ilike '%' || v_q || '%' or c.email ilike '%' || v_q || '%'))
        )
      order by c.paid_at desc limit 25
    ) x
  ), '[]'::jsonb);
end;
$$;

create function public.record_unrecorded_razorpay(p_payment_id text, p_associate_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := app.current_organization_id();
  v_entity jsonb;
  v_amount numeric;
  v_at timestamptz;
  v_id uuid;
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.has_permission('finance.payments.create')) then
    raise exception 'UNAUTHORIZED: only admin or finance can record this';
  end if;
  if not exists (select 1 from organization_members where user_id = p_associate_id and organization_id = v_org and role = 'associate') then
    raise exception 'ASSOCIATE_NOT_FOUND: choose an associate';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('razorpay:' || p_payment_id, 0));
  if exists (select 1 from payments where provider_payment_id = p_payment_id) then
    raise exception 'ALREADY_RECORDED: this payment is already in the app';
  end if;
  select e.payload #> '{payload,payment,entity}' into v_entity from payment_webhook_events e
    where e.provider = 'razorpay' and e.payload #>> '{payload,payment,entity,id}' = p_payment_id
      and e.payload #>> '{payload,payment,entity,status}' = 'captured'
    order by e.received_at limit 1;
  if v_entity is null then
    raise exception 'PAYMENT_NOT_FOUND: Razorpay has not reported this payment as received';
  end if;
  v_amount := round((v_entity ->> 'amount')::numeric / 100.0, 2);
  v_at := coalesce(to_timestamp((v_entity ->> 'created_at')::double precision), now());

  insert into payments (student_course_id, amount, method, status, reference, occurred_at, organization_id, associate_id,
                        provider, provider_payment_id, currency, recorded_by, payer_name, payer_email, payer_phone)
  values (null, v_amount, 'razorpay', 'paid', p_payment_id, v_at, v_org, p_associate_id, 'razorpay', p_payment_id, 'INR', auth.uid(),
    nullif(trim(coalesce(v_entity #>> '{notes,name}', '')), ''),
    nullif(trim(coalesce(v_entity #>> '{notes,email}', v_entity ->> 'email', '')), ''),
    nullif(trim(coalesce(v_entity #>> '{notes,phone}', v_entity ->> 'contact', '')), ''))
  returning id into v_id;

  update payment_webhook_events set organization_id = v_org, payment_id = v_id
    where provider = 'razorpay' and payload #>> '{payload,payment,entity,id}' = p_payment_id;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_org, auth.uid(), 'razorpay_payment_recorded_by_hand', 'payments', v_id,
    jsonb_build_object('razorpay_payment_id', p_payment_id, 'associate_id', p_associate_id, 'amount', v_amount));
  perform app.create_notification(v_org, p_associate_id, 'payment.received', 'Payment added',
    'Rs ' || v_amount || ' from Razorpay was added to your account.', 'payment', v_id, 'high');
  perform app.emit_payment_event('payment.received', v_org, p_associate_id, '{}'::jsonb);
  return v_id;
end;
$$;
revoke all on function public.find_unrecorded_razorpay(text) from public, anon;
grant execute on function public.find_unrecorded_razorpay(text) to authenticated;
revoke all on function public.record_unrecorded_razorpay(text, uuid) from public, anon;
grant execute on function public.record_unrecorded_razorpay(text, uuid) to authenticated;

-- 7. Tighten access ---------------------------------------------------------------

do $$
declare
  r record;
begin
  for r in select p.oid::regprocedure as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('record_pending_payment', 'assign_payment_link')
  loop
    execute 'revoke execute on function ' || r.f || ' from public, anon';
    execute 'grant execute on function ' || r.f || ' to authenticated, service_role';
  end loop;
end;
$$;

alter function app.phone_key(text) set search_path = public, pg_temp;
alter function app.net_of_refunds(numeric, numeric, numeric) set search_path = public, pg_temp;

-- Any member could edit or delete anyone's call list.
drop policy call_lists_write on call_lists;
create policy call_lists_write on call_lists for all
  using (organization_id = app.current_organization_id() and (created_by = auth.uid() or app.is_admin_or_above()))
  with check (organization_id = app.current_organization_id() and (created_by = auth.uid() or app.is_admin_or_above()));

alter publication supabase_realtime add table payment_proofs;
