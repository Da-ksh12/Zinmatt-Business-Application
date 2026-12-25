-- ---------------------------------------------------------------------------
-- Real bug found via live testing: list_tools_status (SECURITY INVOKER)
-- joins student_courses/students directly, so Finance's own RLS on
-- student_tools_status (migration 0114) wasn't enough -- the underlying
-- student_courses table's SELECT policy has no finance branch at all,
-- silently returning zero rows for Finance regardless of that table's own
-- policy. Same precise, narrow extension pattern as migration 0111/0115
-- (can_access_student_course, students_select): Finance gets read visibility
-- only, nothing else changes.
-- ---------------------------------------------------------------------------

drop policy student_courses_select on student_courses;
create policy student_courses_select on student_courses for select using (
  app.owns_student(student_id)
  or exists (select 1 from students s where s.id = student_courses.student_id and app.can_access_org_unit(s.org_unit_id, s.organization_id))
  or exists (select 1 from students s where s.id = student_courses.student_id and s.organization_id = app.current_organization_id() and app.has_permission('finance.payments.view'))
);
