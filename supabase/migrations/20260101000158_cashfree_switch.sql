-- Cashfree links stay off until Cashfree has approved the website (their checkout
-- refuses an unapproved domain, so a student would get a broken page).

alter table organization_billing_settings add column if not exists cashfree_enabled boolean not null default false;

create or replace function public.cashfree_ready()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select cashfree_enabled from organization_billing_settings where organization_id = app.current_organization_id()), false)
$$;
revoke all on function public.cashfree_ready() from public, anon;
grant execute on function public.cashfree_ready() to authenticated;

create or replace function public.gateway_link_prepare(
  p_student_course_id uuid, p_associate_id uuid, p_name text, p_phone text, p_amount numeric)
returns gateway_links language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := app.current_organization_id();
  v_role text := app.current_role()::text;
  v_sc student_courses;
  v_student students;
  v_associate uuid;
  v_name text;
  v_phone text;
  v_link gateway_links;
begin
  if auth.uid() is null or v_org is null or v_role = 'tools_department' then
    raise exception 'UNAUTHORIZED: not authorized to make a payment link';
  end if;
  if not public.cashfree_ready() then
    raise exception 'CASHFREE_OFF: Cashfree is not switched on yet. An admin turns it on in Settings.';
  end if;
  if p_amount is null or p_amount < 1 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT: enter an amount of at least 1';
  end if;

  if p_student_course_id is not null then
    select * into v_sc from student_courses where id = p_student_course_id and organization_id = v_org;
    select * into v_student from students where id = v_sc.student_id;
    if v_sc.id is null or not (v_student.associate_id = auth.uid() or app.is_admin_or_above() or v_role = 'finance'
        or app.can_access_org_unit(v_student.org_unit_id, v_org)) then
      raise exception 'UNAUTHORIZED: student not found';
    end if;
    if p_amount > v_sc.course_fee - v_sc.amount_paid then
      raise exception 'INVALID_AMOUNT: only % is due', v_sc.course_fee - v_sc.amount_paid;
    end if;
    v_associate := v_student.associate_id;
    v_name := v_student.name;
    v_phone := v_student.phone;
  else
    v_associate := case when v_role = 'associate' then auth.uid() else p_associate_id end;
    v_name := nullif(btrim(coalesce(p_name, '')), '');
    v_phone := nullif(btrim(coalesce(p_phone, '')), '');
  end if;

  if v_associate is null or not exists (select 1 from organization_members where user_id = v_associate and organization_id = v_org and is_active) then
    raise exception 'ASSOCIATE_NOT_FOUND: choose the associate';
  end if;
  if v_role in ('franchise', 'sub_franchise') and v_associate <> auth.uid()
     and not app.can_access_org_unit(app.member_org_unit_id(v_associate, v_org), v_org) then
    raise exception 'UNAUTHORIZED: that associate is not in your franchise';
  end if;
  if v_name is null then
    raise exception 'INVALID_STUDENT: enter the student name';
  end if;
  if length(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g')) < 10 then
    raise exception 'INVALID_STUDENT: enter a mobile number of at least 10 digits';
  end if;

  insert into gateway_links (organization_id, provider, link_id, amount, student_course_id, associate_id, payer_name, payer_phone, created_by, expires_at)
  values (v_org, 'cashfree', 'zm_' || replace(gen_random_uuid()::text, '-', ''), p_amount, p_student_course_id, v_associate, v_name,
    right(regexp_replace(v_phone, '\D', '', 'g'), 10), auth.uid(), now() + interval '7 days')
  returning * into v_link;
  return v_link;
end;
$$;
