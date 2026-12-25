-- ---------------------------------------------------------------------------
-- Course catalog. Enrollment (student_courses) snapshots course_fee at the
-- time of enrollment so a later price change never rewrites history.
-- ---------------------------------------------------------------------------

create table courses (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name            text not null,
  tier            text, -- e.g. 'Basic' | 'Pro' | 'Premium' -- free text: tiers are a business label, not a hard rule
  default_fee     numeric(12,2) not null default 0,
  duration_weeks  integer not null default 12,
  mode            webinar_mode not null default 'online',
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table course_curriculum_modules (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references courses(id) on delete cascade,
  position     integer not null,
  title        text not null,
  sessions_total integer not null default 1,
  unique (course_id, position)
);

create table batches (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references courses(id) on delete cascade,
  name         text not null, -- e.g. "Batch 14"
  start_date   date,
  end_date     date,
  mentor_user_id uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

create index batches_course_id_idx on batches(course_id);

-- ---------------------------------------------------------------------------
-- Students
-- ---------------------------------------------------------------------------

create table students (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  org_unit_id     uuid references org_units(id) on delete set null,
  associate_id    uuid references profiles(id) on delete set null, -- owning associate
  source_lead_id  uuid references leads(id) on delete set null,
  name            text not null,
  phone           text not null,
  email           text,
  status          student_status not null default 'active',
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index students_organization_id_idx on students(organization_id);
create index students_associate_id_idx on students(associate_id);
create index students_status_idx on students(status);

alter table leads
  add constraint leads_converted_student_id_fkey foreign key (converted_student_id) references students(id) on delete set null;

create table student_courses (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references students(id) on delete cascade,
  course_id        uuid not null references courses(id) on delete restrict,
  batch_id         uuid references batches(id) on delete set null,
  course_fee       numeric(12,2) not null, -- snapshot of courses.default_fee (or a negotiated override) at enrollment time
  enrolled_at      timestamptz not null default now(),
  progress_percent numeric(5,2) not null default 0,
  status           student_status not null default 'active',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index student_courses_student_id_idx on student_courses(student_id);
create index student_courses_batch_id_idx on student_courses(batch_id);

create table student_progress (
  id                uuid primary key default gen_random_uuid(),
  student_course_id uuid not null references student_courses(id) on delete cascade,
  module_id         uuid not null references course_curriculum_modules(id) on delete cascade,
  sessions_attended integer not null default 0,
  completed_at      timestamptz,
  updated_at        timestamptz not null default now(),
  unique (student_course_id, module_id)
);

create index student_progress_student_course_id_idx on student_progress(student_course_id);

-- Keeps student_courses.progress_percent denormalized for fast list/dashboard
-- queries; recomputed from student_progress vs. the course's module sessions.
create function app.recalc_student_course_progress(p_student_course_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_course_id uuid;
  v_total_sessions integer;
  v_done_sessions integer;
begin
  select course_id into v_course_id from student_courses where id = p_student_course_id;

  select coalesce(sum(sessions_total), 0) into v_total_sessions
    from course_curriculum_modules where course_id = v_course_id;

  select coalesce(sum(least(sp.sessions_attended, m.sessions_total)), 0) into v_done_sessions
    from student_progress sp
    join course_curriculum_modules m on m.id = sp.module_id
    where sp.student_course_id = p_student_course_id;

  update student_courses
    set progress_percent = case when v_total_sessions = 0 then 0
                                 else round((v_done_sessions::numeric / v_total_sessions) * 100, 2) end,
        updated_at = now()
    where id = p_student_course_id;
end;
$$;

create function app.student_progress_touch()
returns trigger
language plpgsql
as $$
begin
  perform app.recalc_student_course_progress(coalesce(new.student_course_id, old.student_course_id));
  return coalesce(new, old);
end;
$$;

create trigger student_progress_recalc
  after insert or update or delete on student_progress
  for each row execute function app.student_progress_touch();
