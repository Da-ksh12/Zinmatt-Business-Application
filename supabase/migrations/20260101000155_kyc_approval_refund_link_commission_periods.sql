-- The client's list of 16 December, part 2: KYC approval, the student's refund
-- request link, and commission in two periods a month.

-- ---------------------------------------------------------------------------
-- KYC: student submits -> associate verifies -> admin approves.
-- ---------------------------------------------------------------------------
create table student_kyc_reviews (
  student_id      uuid primary key references students(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  status          text not null default 'submitted' check (status in ('submitted', 'associate_verified', 'approved', 'rejected')),
  gst_number      text,
  submitted_at    timestamptz not null default now(),
  associate_by    uuid references profiles(id) on delete set null,
  associate_at    timestamptz,
  admin_by        uuid references profiles(id) on delete set null,
  admin_at        timestamptz,
  note            text,
  updated_at      timestamptz not null default now()
);
alter table student_kyc_reviews enable row level security;  -- read and written only through the functions below

create or replace function app.has_both_kyc_documents(p_student_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(bool_or(document_type = 'aadhaar' and (document_number is not null or file_path is not null)), false)
     and coalesce(bool_or(document_type = 'pan' and (document_number is not null or file_path is not null)), false)
  from student_kyc_documents where student_id = p_student_id
$$;

-- A new or replaced document starts the checking again.
create or replace function app.kyc_resubmitted()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_student students;
begin
  if tg_op = 'UPDATE' and new.document_number is not distinct from old.document_number and new.file_path is not distinct from old.file_path then
    return new;
  end if;
  if not app.has_both_kyc_documents(new.student_id) then
    return new;
  end if;
  select * into v_student from students where id = new.student_id;
  insert into student_kyc_reviews (student_id, organization_id, status, submitted_at)
  values (new.student_id, v_student.organization_id, 'submitted', now())
  on conflict (student_id) do update set status = 'submitted', submitted_at = now(),
    associate_by = null, associate_at = null, admin_by = null, admin_at = null, note = null, updated_at = now();
  if v_student.associate_id is not null and v_student.associate_id is distinct from auth.uid() then
    perform app.create_notification(v_student.organization_id, v_student.associate_id, 'kyc.submitted', 'KYC waiting for you',
      v_student.name || ' has sent both documents. Please check and verify them.', 'student', v_student.id, 'high');
  end if;
  return new;
end;
$$;
create trigger student_kyc_resubmitted after insert or update on student_kyc_documents
  for each row execute function app.kyc_resubmitted();

-- Students who had already sent both wait for their associate.
insert into student_kyc_reviews (student_id, organization_id)
select s.id, s.organization_id from students s where app.has_both_kyc_documents(s.id)
on conflict do nothing;

-- One word for where a student's KYC stands. 'verified' now means the admin approved it.
create or replace function app.kyc_status_for_student(p_student_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when not app.has_both_kyc_documents(p_student_id) then
      case when exists (select 1 from student_kyc_documents k where k.student_id = p_student_id and (k.document_number is not null or k.file_path is not null))
        then 'incomplete' else 'pending' end
    else case coalesce((select r.status from student_kyc_reviews r where r.student_id = p_student_id), 'submitted')
      when 'approved' then 'verified'
      when 'associate_verified' then 'awaiting_admin'
      when 'rejected' then 'rejected'
      else 'submitted' end
  end
$$;

create or replace function public.list_kyc_status(p_student_ids uuid[] default null)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'student_id', x.student_id,
    'has_aadhaar', x.has_aadhaar,
    'has_pan', x.has_pan,
    'status', app.kyc_status_for_student(x.student_id)
  )), '[]'::jsonb)
  from (
    select s.id as student_id,
      bool_or(k.document_type = 'aadhaar' and (k.document_number is not null or k.file_path is not null)) as has_aadhaar,
      bool_or(k.document_type = 'pan' and (k.document_number is not null or k.file_path is not null)) as has_pan
    from students s
    left join student_kyc_documents k on k.student_id = s.id
    where (p_student_ids is null or s.id = any (p_student_ids))
      and (s.associate_id = auth.uid() or app.can_access_org_unit(s.org_unit_id, s.organization_id) or app.has_permission('finance.payments.view'))
    group by s.id
  ) x
  where x.has_aadhaar or x.has_pan;
$$;

create or replace function public.get_kyc_review(p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_student students;
  v jsonb;
begin
  select * into v_student from students where id = p_student_id;
  if v_student.id is null or not (v_student.associate_id = auth.uid() or app.can_access_org_unit(v_student.org_unit_id, v_student.organization_id)
       or (app.is_admin_or_above() and v_student.organization_id = app.current_organization_id())) then
    raise exception 'UNAUTHORIZED: not authorized to view this student''s KYC';
  end if;
  select jsonb_build_object(
    'status', app.kyc_status_for_student(p_student_id),
    'gst_number', r.gst_number,
    'associate_id', v_student.associate_id,
    'associate_active', exists (select 1 from organization_members m where m.user_id = v_student.associate_id and m.is_active and m.role = 'associate'),
    'associate_name', (select full_name from profiles where id = r.associate_by),
    'associate_at', r.associate_at,
    'admin_name', (select full_name from profiles where id = r.admin_by),
    'admin_at', r.admin_at,
    'note', r.note)
  into v from (select 1) x left join student_kyc_reviews r on r.student_id = p_student_id;
  return v;
end;
$$;

create or replace function public.review_student_kyc(p_student_id uuid, p_approve boolean, p_note text default null)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_student students;
  v_review student_kyc_reviews;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_has_associate boolean;
begin
  select * into v_student from students where id = p_student_id;
  if auth.uid() is null or v_student.id is null or v_student.organization_id is distinct from app.current_organization_id() then
    raise exception 'UNAUTHORIZED: student not found';
  end if;
  select * into v_review from student_kyc_reviews where student_id = p_student_id for update;
  if v_review.student_id is null or not app.has_both_kyc_documents(p_student_id) then
    raise exception 'KYC_NOT_READY: both documents have not been sent yet';
  end if;
  if not p_approve and v_note is null then
    raise exception 'INVALID_REASON: say why it is rejected';
  end if;
  v_has_associate := exists (select 1 from organization_members m where m.user_id = v_student.associate_id and m.is_active and m.role = 'associate');

  if v_review.status = 'submitted' then
    -- the associate's step; an admin may only reject here, or act when there is no associate
    if not (v_student.associate_id = auth.uid() or (app.is_admin_or_above() and (not p_approve or not v_has_associate))) then
      raise exception 'UNAUTHORIZED: the student''s associate has to verify first';
    end if;
    update student_kyc_reviews set status = case when p_approve then 'associate_verified' else 'rejected' end,
      associate_by = auth.uid(), associate_at = now(), note = v_note, updated_at = now() where student_id = p_student_id;
    if p_approve then
      perform app.notify_roles(v_student.organization_id, array['admin', 'super_admin']::app_role[], auth.uid(),
        'kyc.submitted', 'KYC waiting for approval', v_student.name || ': verified by the associate.', 'student', v_student.id);
    end if;
  elsif v_review.status = 'associate_verified' then
    if not app.is_admin_or_above() then
      raise exception 'UNAUTHORIZED: only an admin gives the final approval';
    end if;
    update student_kyc_reviews set status = case when p_approve then 'approved' else 'rejected' end,
      admin_by = auth.uid(), admin_at = now(), note = v_note, updated_at = now() where student_id = p_student_id;
    if v_student.associate_id is not null then
      perform app.create_notification(v_student.organization_id, v_student.associate_id, 'kyc.submitted',
        case when p_approve then 'KYC approved' else 'KYC rejected' end,
        v_student.name || case when p_approve then ': approved by the admin.' else ': ' || v_note end, 'student', v_student.id, 'high');
    end if;
  else
    raise exception 'KYC_CLOSED: there is nothing waiting to be checked';
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_student.organization_id, auth.uid(), 'kyc_reviewed', 'student_kyc_reviews', p_student_id,
    jsonb_build_object('approved', p_approve, 'step', v_review.status, 'note', v_note));
  perform app.emit_payment_event('kyc.updated', v_student.organization_id, v_student.associate_id, jsonb_build_object('student_id', v_student.id));
  return app.kyc_status_for_student(p_student_id);
end;
$$;
revoke all on function public.get_kyc_review(uuid) from public, anon;
grant execute on function public.get_kyc_review(uuid) to authenticated;
revoke all on function public.review_student_kyc(uuid, boolean, text) from public, anon;
grant execute on function public.review_student_kyc(uuid, boolean, text) to authenticated;

-- The student's optional GST number, typed on the public KYC page.
create or replace function public.kyc_link_set_gst(p_token text, p_gstin text)
returns void language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_link kyc_links := app.kyc_link(p_token);
  v_gst text := nullif(upper(regexp_replace(coalesce(p_gstin, ''), '\s', '', 'g')), '');
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  if v_gst is not null and v_gst !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' then
    raise exception 'INVALID_GSTIN: that GST number looks wrong (15 characters)';
  end if;
  insert into student_kyc_reviews (student_id, organization_id, gst_number)
  values (v_link.student_id, v_link.organization_id, v_gst)
  on conflict (student_id) do update set gst_number = excluded.gst_number, updated_at = now();
end;
$$;

create or replace function public.kyc_link_lookup(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_link kyc_links := app.kyc_link(p_token);
  v_name text;
  v_review student_kyc_reviews;
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  select split_part(name, ' ', 1) into v_name from students where id = v_link.student_id;
  select * into v_review from student_kyc_reviews where student_id = v_link.student_id;
  return jsonb_build_object('student_id', v_link.student_id, 'first_name', v_name, 'expires_at', v_link.expires_at,
    'has_aadhaar', exists (select 1 from student_kyc_documents where student_id = v_link.student_id and document_type = 'aadhaar'),
    'has_pan', exists (select 1 from student_kyc_documents where student_id = v_link.student_id and document_type = 'pan'),
    'gst_number', v_review.gst_number,
    'status', app.kyc_status_for_student(v_link.student_id),
    'note', case when v_review.status = 'rejected' then v_review.note end);
end;
$$;
revoke all on function public.kyc_link_set_gst(text, text) from public, anon, authenticated;
grant execute on function public.kyc_link_set_gst(text, text) to service_role;
revoke all on function public.kyc_link_lookup(text) from public, anon, authenticated;
grant execute on function public.kyc_link_lookup(text) to service_role;

-- ---------------------------------------------------------------------------
-- A link the associate sends so the student can ask for a refund.
-- ---------------------------------------------------------------------------
create table refund_links (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_id      uuid not null references students(id) on delete cascade,
  token_hash      text not null unique,
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  used_at         timestamptz,
  created_by      uuid references profiles(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index refund_links_student_idx on refund_links (student_id);
alter table refund_links enable row level security;

alter table refund_requests
  add column if not exists source text not null default 'staff' check (source in ('staff', 'student')),
  add column if not exists contact_name text,
  add column if not exists contact_phone text,
  add column if not exists bank_holder text,
  add column if not exists bank_account text,
  add column if not exists bank_ifsc text,
  add column if not exists bank_name text,
  add column if not exists bank_upi text;

create or replace function public.create_refund_link(p_student_id uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_student students;
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_expires timestamptz := now() + interval '7 days';
begin
  select * into v_student from students where id = p_student_id;
  if auth.uid() is null or v_student.id is null
     or not (v_student.associate_id = auth.uid() or app.can_access_org_unit(v_student.org_unit_id, v_student.organization_id)) then
    raise exception 'UNAUTHORIZED: not authorized to make a refund link for this student';
  end if;
  update refund_links set revoked_at = now() where student_id = p_student_id and revoked_at is null;
  insert into refund_links (organization_id, student_id, token_hash, expires_at, created_by)
  values (v_student.organization_id, p_student_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_expires, auth.uid());
  return jsonb_build_object('token', v_token, 'expires_at', v_expires);
end;
$$;
revoke all on function public.create_refund_link(uuid) from public, anon;
grant execute on function public.create_refund_link(uuid) to authenticated;

create or replace function app.refund_link(p_token text)
returns refund_links language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select l.* from refund_links l
  where l.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and l.revoked_at is null and l.expires_at > now()
$$;

create or replace function public.refund_link_lookup(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_link refund_links := app.refund_link(p_token);
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  return jsonb_build_object(
    'first_name', (select split_part(name, ' ', 1) from students where id = v_link.student_id),
    'expires_at', v_link.expires_at,
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sc.id, 'course', c.name,
        'paid', sc.amount_paid,
        'refundable', coalesce((select sum(p.amount - p.refunded_amount) from payments p where p.student_course_id = sc.id and p.status = 'paid'), 0),
        'open_status', (select r.status from refund_requests r where r.student_course_id = sc.id
                        and r.status in ('pending_associate', 'pending_admin', 'pending_transfer') limit 1)
      ) order by sc.created_at)
      from student_courses sc join courses c on c.id = sc.course_id where sc.student_id = v_link.student_id), '[]'::jsonb));
end;
$$;

create or replace function public.refund_link_submit(
  p_token text, p_student_course_id uuid, p_amount numeric, p_reason text,
  p_name text, p_phone text, p_holder text, p_account text, p_ifsc text, p_bank text, p_upi text default null)
returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_link refund_links := app.refund_link(p_token);
  v_sc student_courses;
  v_student students;
  v_total numeric;
  v_window numeric;
  v_late boolean;
  v_status text;
  v_account text := regexp_replace(coalesce(p_account, ''), '\s', '', 'g');
  v_ifsc text := upper(btrim(coalesce(p_ifsc, '')));
  v_id uuid;
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  select * into v_sc from student_courses where id = p_student_course_id and student_id = v_link.student_id for update;
  if v_sc.id is null then
    raise exception 'INVALID_COURSE: choose your course';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'INVALID_NAME: enter your name'; end if;
  if length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) < 10 then raise exception 'INVALID_PHONE: enter your mobile number'; end if;
  if nullif(btrim(coalesce(p_holder, '')), '') is null then raise exception 'INVALID_BANK: enter the account holder name'; end if;
  if v_account !~ '^[0-9]{9,18}$' then raise exception 'INVALID_BANK: the account number must be 9 to 18 digits'; end if;
  if v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then raise exception 'INVALID_BANK: the IFSC code looks wrong (example: HDFC0001234)'; end if;
  if nullif(btrim(coalesce(p_bank, '')), '') is null then raise exception 'INVALID_BANK: enter the bank name'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'INVALID_REASON: say why you want the refund'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'INVALID_AMOUNT: enter the amount'; end if;
  if exists (select 1 from refund_requests where student_course_id = v_sc.id and status in ('pending_associate', 'pending_admin', 'pending_transfer')) then
    raise exception 'REFUND_ALREADY_PENDING: a refund request for this course is already open';
  end if;

  select coalesce(sum(p.amount - p.refunded_amount), 0),
         coalesce(sum(p.amount - p.refunded_amount) filter (where app.in_refund_window(p.occurred_at, p.organization_id)), 0)
    into v_total, v_window
  from payments p where p.student_course_id = v_sc.id and p.status = 'paid';
  if p_amount > v_total then
    raise exception 'INVALID_AMOUNT: you can ask for at most %', v_total;
  end if;
  -- Past the window only an admin may decide, so the associate's step is skipped.
  v_late := p_amount > v_window;

  select * into v_student from students where id = v_sc.student_id;
  v_status := case when not v_late and app.can_give_first_approval(v_student.associate_id, v_sc.organization_id)
    then 'pending_associate' else 'pending_admin' end;

  insert into refund_requests (organization_id, student_course_id, amount, reason, status, late, source,
    contact_name, contact_phone, bank_holder, bank_account, bank_ifsc, bank_name, bank_upi)
  values (v_sc.organization_id, v_sc.id, p_amount, btrim(p_reason), v_status, v_late, 'student',
    btrim(p_name), btrim(p_phone), btrim(p_holder), v_account, v_ifsc, btrim(p_bank), nullif(btrim(coalesce(p_upi, '')), ''))
  returning id into v_id;
  update refund_links set used_at = now() where id = v_link.id;

  if v_status = 'pending_associate' then
    perform app.create_notification(v_sc.organization_id, v_student.associate_id, 'refund.requested', 'Refund waiting for your approval',
      'Rs ' || p_amount || ' asked by ' || v_student.name || '.', 'student', v_student.id, 'high');
  else
    perform app.notify_roles(v_sc.organization_id, array['admin', 'super_admin']::app_role[], null,
      'refund.requested', 'Refund waiting for approval',
      'Rs ' || p_amount || ' asked by ' || v_student.name || case when v_late then ' (after the window).' else '.' end, 'student', v_student.id);
  end if;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_sc.organization_id, null, 'refund_requested_by_student', 'student', v_student.id, v_student.name,
    'Refund of ' || p_amount || ' asked through the refund link.');
  perform app.emit_payment_event('refund.requested', v_sc.organization_id, v_student.associate_id, jsonb_build_object('refund_request_id', v_id, 'student_id', v_student.id));
  return v_status;
end;
$$;
revoke all on function public.refund_link_lookup(text) from public, anon, authenticated;
grant execute on function public.refund_link_lookup(text) to service_role;
revoke all on function public.refund_link_submit(text, uuid, numeric, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.refund_link_submit(text, uuid, numeric, text, text, text, text, text, text, text, text) to service_role;

-- Bank details for finance's file: the full number for admin and finance only.
create or replace function public.refund_bank_details()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not (app.is_admin_or_above() or app.current_role()::text = 'finance') then
    raise exception 'UNAUTHORIZED: only admin and finance can see bank details';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'request_id', r.id, 'source', r.source, 'contact_name', r.contact_name, 'contact_phone', r.contact_phone,
      'holder', r.bank_holder, 'account', r.bank_account, 'ifsc', r.bank_ifsc, 'bank', r.bank_name, 'upi', r.bank_upi))
    from refund_requests r where r.organization_id = app.current_organization_id() and r.source = 'student'), '[]'::jsonb);
end;
$$;
revoke all on function public.refund_bank_details() from public, anon;
grant execute on function public.refund_bank_details() to authenticated;

-- ---------------------------------------------------------------------------
-- Commission for the 1st to 15th and the 16th to the end of a month.
-- ---------------------------------------------------------------------------
create or replace function public.commission_periods(p_month date, p_associate_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := app.current_organization_id();
  v_role text := app.current_role()::text;
  v_from date := date_trunc('month', p_month)::date;
begin
  if auth.uid() is null or v_org is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if not (app.is_admin_or_above() or v_role = 'finance') then
    p_associate_id := auth.uid();
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(y) order by y.name, y.period)
    from (
      select x.associate_id, pr.full_name as name, x.period,
        x.generated, x.transferred, x.generated - x.transferred as pending,
        app.tds_rate(v_org, x.associate_id) as tds_rate,
        round(greatest(x.generated - x.transferred, 0) * app.tds_rate(v_org, x.associate_id) / 100, 2) as tds,
        (x.generated - x.transferred) - round(greatest(x.generated - x.transferred, 0) * app.tds_rate(v_org, x.associate_id) / 100, 2) as net_payable,
        coalesce((select round(sum(t.amount * cp.tds_amount / nullif(cp.gross_amount, 0)), 2)
                  from commission_transactions t join commission_payouts cp on cp.id = t.payout_id
                  join commissions c2 on c2.id = t.commission_id
                  where t.type = 'payout' and c2.associate_id = x.associate_id and c2.organization_id = v_org
                    and (c2.created_at at time zone 'Asia/Kolkata')::date >= v_from
                    and (c2.created_at at time zone 'Asia/Kolkata')::date < (v_from + interval '1 month')::date
                    and case when extract(day from c2.created_at at time zone 'Asia/Kolkata') <= 15 then 1 else 2 end = x.period), 0) as tds_deducted
      from (
        select c.associate_id,
          case when extract(day from c.created_at at time zone 'Asia/Kolkata') <= 15 then 1 else 2 end as period,
          sum(c.amount - coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'reversal'), 0)) as generated,
          sum(coalesce((select sum(t.amount) from commission_transactions t where t.commission_id = c.id and t.type = 'payout'), 0)) as transferred
        from commissions c
        where c.organization_id = v_org
          and (p_associate_id is null or c.associate_id = p_associate_id)
          and (c.created_at at time zone 'Asia/Kolkata')::date >= v_from
          and (c.created_at at time zone 'Asia/Kolkata')::date < (v_from + interval '1 month')::date
        group by 1, 2
      ) x
      join profiles pr on pr.id = x.associate_id
    ) y), '[]'::jsonb);
end;
$$;
revoke all on function public.commission_periods(date, uuid) from public, anon;
grant execute on function public.commission_periods(date, uuid) to authenticated;
