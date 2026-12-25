-- batches_write (migration 0014) is `for all using (app.is_admin_or_above())`
-- with no WITH CHECK, so an admin could attach a batch to ANOTHER
-- organization's course (the insert is only checked against the role, not
-- against which org owns course_id). Scope writes to the caller's own
-- organization's courses, mirroring batches_select.
drop policy if exists batches_write on public.batches;
create policy batches_write on public.batches for all
  using (
    app.is_admin_or_above()
    and exists (select 1 from public.courses c where c.id = batches.course_id and c.organization_id = app.current_organization_id())
  )
  with check (
    app.is_admin_or_above()
    and exists (select 1 from public.courses c where c.id = batches.course_id and c.organization_id = app.current_organization_id())
  );
