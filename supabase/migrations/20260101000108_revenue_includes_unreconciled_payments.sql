-- ---------------------------------------------------------------------------
-- Every "revenue collected" aggregate in the app (dashboard, analytics,
-- associate roster, franchise hierarchy cards) was deliberately built to
-- only count a payment once it's reconciled to a student enrollment
-- (student_course_id is not null) -- see migration 0084's own comment,
-- citing "don't treat a webhook event as a confirmed student enrollment".
--
-- That rule is still correct for enrollment/conversion metrics (students
-- converted today, lead funnel, etc.) -- untouched here. But it was also
-- being applied to REVENUE, which conflates two different questions: "has
-- this money been assigned to a specific course yet" (reconciliation) vs
-- "did the business actually receive this money" (revenue). A real,
-- captured Razorpay payment is real money regardless of whether an
-- associate has clicked "Enroll Student" on it yet -- confirmed as a
-- product decision after a live payment correctly appeared in the Payments
-- ledger but was invisible in every revenue total on the dashboard.
--
-- This migration removes the student_course_id is not null restriction
-- from every revenue SUM (never from student/enrollment counts, which
-- correctly still require a real student_courses row). get_revenue_analytics
-- additionally needs its join changed from inner to left, since it was
-- literally impossible for an unreconciled row to survive an inner join on
-- student_courses.
-- ---------------------------------------------------------------------------

create or replace function public.get_admin_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'leads_today', (
      select count(*) from leads l
      where l.organization_id = app.current_organization_id()
        and l.created_at >= app.ist_day_start(now()) and l.created_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'calls_today', (
      select count(*) from calls c
      where c.organization_id = app.current_organization_id()
        and c.started_at >= app.ist_day_start(now()) and c.started_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'followups_due_today', (
      select count(*) from followups f
      where f.organization_id = app.current_organization_id()
        and f.status in ('pending', 'in_progress')
        and app.followup_due_at(f) >= app.ist_day_start(now()) and app.followup_due_at(f) < app.ist_day_start(now()) + interval '1 day'
    ),
    'students_converted_today', (
      -- "Converted" = an explicit enrollment (student_courses row) created
      -- today, never inferred from a Razorpay payment alone -- unchanged.
      select count(*) from student_courses sc
      where sc.organization_id = app.current_organization_id()
        and sc.created_at >= app.ist_day_start(now()) and sc.created_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'payments_collected_today', (
      -- Real money received today, reconciled or not (migration 0108).
      select coalesce(sum(p.amount), 0) from payments p
      where p.organization_id = app.current_organization_id()
        and p.status = 'paid'
        and p.occurred_at >= app.ist_day_start(now()) and p.occurred_at < app.ist_day_start(now()) + interval '1 day'
    ),
    'outstanding_collections', (
      select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc
      where sc.organization_id = app.current_organization_id() and sc.status = 'active'
    ),
    'active_associates', (
      select count(*) from organization_members om
      where om.organization_id = app.current_organization_id() and om.role = 'associate' and om.is_active
    ),
    'upcoming_webinars_count', (
      select count(*) from webinars w
      where w.organization_id = app.current_organization_id()
        and w.status in ('upcoming', 'live')
        and w.scheduled_date >= (app.ist_day_start(now()))::date
    )
  );
$$;

create or replace function public.get_revenue_analytics(
  p_date_from    date default null,
  p_date_to      date default null,
  p_associate_id uuid[] default null,
  p_course_id    uuid[] default null,
  p_batch_id     uuid[] default null,
  p_webinar_id   uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with scoped as (
    select p.*, sc.course_id, sc.batch_id, l.webinar_id
    from payments p
    left join student_courses sc on sc.id = p.student_course_id
    left join students st on st.id = sc.student_id
    left join leads l on l.id = st.source_lead_id
    where p.organization_id = app.current_organization_id()
      and p.status = 'paid'
      and (p_date_from is null or (p.occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (p.occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
      and (p_associate_id is null or p.associate_id = any (p_associate_id))
      and (p_course_id is null or sc.course_id = any (p_course_id))
      and (p_batch_id is null or sc.batch_id = any (p_batch_id))
      and (p_webinar_id is null or l.webinar_id = any (p_webinar_id))
  )
  select jsonb_build_object(
    'total_collected', (select coalesce(sum(amount), 0) from scoped),
    'manual_collected', (select coalesce(sum(amount), 0) from scoped where provider = 'manual'),
    'razorpay_collected', (select coalesce(sum(amount), 0) from scoped where provider = 'razorpay'),
    'by_course', coalesce((
      select jsonb_agg(jsonb_build_object('course_id', c.id, 'course_name', c.name, 'amount', x.amt) order by x.amt desc)
      from (select course_id, sum(amount) as amt from scoped group by course_id) x
      join courses c on c.id = x.course_id
    ), '[]'::jsonb),
    'by_associate', coalesce((
      select jsonb_agg(jsonb_build_object('associate_id', pr.id, 'associate_name', pr.full_name, 'amount', x.amt) order by pr.full_name)
      from (select associate_id, sum(amount) as amt from scoped group by associate_id) x
      join profiles pr on pr.id = x.associate_id
    ), '[]'::jsonb),
    'outstanding', (
      select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc
      where sc.organization_id = app.current_organization_id() and sc.status = 'active'
        and (p_course_id is null or sc.course_id = any (p_course_id))
        and (p_batch_id is null or sc.batch_id = any (p_batch_id))
        and (p_associate_id is null or sc.associate_id = any (p_associate_id))
    ),
    'overdue', (
      select coalesce(sum(pe.expected_amount), 0) from payment_expectations pe
      where pe.organization_id = app.current_organization_id()
        and pe.status in ('pending', 'in_progress') and pe.expected_date < (app.ist_day_start(now()))::date
        and (p_associate_id is null or pe.associate_id = any (p_associate_id))
    )
  );
$$;

create or replace function public.get_revenue_trend(
  p_date_from date default null,
  p_date_to   date default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', d, 'amount', amt) order by d), '[]'::jsonb)
  from (
    select (occurred_at at time zone 'Asia/Kolkata')::date as d, sum(amount) as amt
    from payments
    where organization_id = app.current_organization_id() and status = 'paid'
      and (p_date_from is null or (occurred_at at time zone 'Asia/Kolkata')::date >= p_date_from)
      and (p_date_to is null or (occurred_at at time zone 'Asia/Kolkata')::date <= p_date_to)
    group by 1
  ) x;
$$;

create or replace function public.get_associate_roster()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', om.user_id,
    'name', pr.full_name,
    'email', pr.email,
    'phone', pr.phone,
    'avatar_url', pr.avatar_url,
    'status', pr.status,
    'joined_at', om.created_at,
    'leads_count', (select count(*) from leads l where l.assigned_to = om.user_id and l.organization_id = om.organization_id),
    'calls_count', (select count(*) from calls c where c.associate_id = om.user_id and c.organization_id = om.organization_id),
    'followups_count', (select count(*) from followups f where f.associate_id = om.user_id and f.organization_id = om.organization_id and f.status in ('pending', 'in_progress')),
    'students_count', (select count(*) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.associate_id = om.user_id and p.organization_id = om.organization_id and p.status = 'paid'),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id and sc.status = 'active'),
    'last_activity_at', (select max(created_at) from activity_logs a where a.actor_id = om.user_id and a.organization_id = om.organization_id),
    'current_webinar_id', (select webinar_id from associate_current_webinar acw where acw.user_id = om.user_id)
  ) order by pr.full_name), '[]'::jsonb)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate';
$$;

create or replace function public.get_associate_roster(p_org_unit_id uuid default null)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'associate_id', om.user_id,
    'name', pr.full_name,
    'email', pr.email,
    'phone', pr.phone,
    'avatar_url', pr.avatar_url,
    'status', pr.status,
    'joined_at', om.created_at,
    'org_unit_id', om.org_unit_id,
    'leads_count', (select count(*) from leads l where l.assigned_to = om.user_id and l.organization_id = om.organization_id),
    'calls_count', (select count(*) from calls c where c.associate_id = om.user_id and c.organization_id = om.organization_id),
    'followups_count', (select count(*) from followups f where f.associate_id = om.user_id and f.organization_id = om.organization_id and f.status in ('pending', 'in_progress')),
    'students_count', (select count(*) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id),
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.associate_id = om.user_id and p.organization_id = om.organization_id and p.status = 'paid'),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc where sc.associate_id = om.user_id and sc.organization_id = om.organization_id and sc.status = 'active'),
    'last_activity_at', (select max(created_at) from activity_logs a where a.actor_id = om.user_id and a.organization_id = om.organization_id),
    'current_webinar_id', (select webinar_id from associate_current_webinar acw where acw.user_id = om.user_id)
  ) order by pr.full_name), '[]'::jsonb)
  from organization_members om
  join profiles pr on pr.id = om.user_id
  where om.organization_id = app.current_organization_id() and om.role = 'associate'
    and (p_org_unit_id is null or (app.can_access_org_unit(p_org_unit_id, om.organization_id) and app.org_unit_is_within(p_org_unit_id, om.org_unit_id)));
$$;

create or replace function public.list_main_franchises()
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
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'franchise' and app.is_admin_or_above();
$$;

create or replace function public.get_main_franchise_detail(p_org_unit_id uuid)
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
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  left join franchise_profiles fp on fp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'franchise' and u.organization_id = app.current_organization_id();
$$;

create or replace function public.list_sub_franchises(p_main_franchise_org_unit_id uuid default null)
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
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) order by u.name), '[]'::jsonb)
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.organization_id = app.current_organization_id() and u.node_type = 'sub_franchise'
    and (
      (p_main_franchise_org_unit_id is not null and u.parent_id = p_main_franchise_org_unit_id and app.can_access_org_unit(p_main_franchise_org_unit_id, u.organization_id))
      or (p_main_franchise_org_unit_id is null and app.can_access_org_unit(u.id, u.organization_id))
    );
$$;

create or replace function public.get_sub_franchise_detail(p_org_unit_id uuid)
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
    'revenue_collected', (select coalesce(sum(p.amount), 0) from payments p where p.organization_id = u.organization_id and p.status = 'paid' and app.org_unit_is_within(u.id, app.member_org_unit_id(p.associate_id, p.organization_id))),
    'outstanding_collections', (select coalesce(sum(sc.course_fee - sc.amount_paid), 0) from student_courses sc join students st2 on st2.id = sc.student_id where sc.organization_id = u.organization_id and sc.status = 'active' and app.org_unit_is_within(u.id, st2.org_unit_id))
  ) end
  from org_units u
  join org_units parent on parent.id = u.parent_id
  left join sub_franchise_profiles sp on sp.org_unit_id = u.id
  where u.id = p_org_unit_id and u.node_type = 'sub_franchise' and u.organization_id = app.current_organization_id();
$$;
