-- ---------------------------------------------------------------------------
-- Storage buckets. Every bucket is private (public = false) -- nothing in
-- this schema is served anonymously. Objects are expected to be uploaded at
-- the path convention "<organization_id>/<entity_id>/<filename>" so a single
-- simple policy (organization isolation) covers every bucket; the `attachments`
-- table (0011) carries the fine-grained entity ownership metadata used by the
-- application to decide what to *show*, same as any other row-level data.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('avatars',            'avatars',            false, 5242880),   -- 5MB
  ('lead-attachments',    'lead-attachments',    false, 26214400), -- 25MB
  ('student-attachments', 'student-attachments', false, 26214400),
  ('webinar-covers',      'webinar-covers',      false, 10485760), -- 10MB
  ('bills',               'bills',               false, 10485760)
on conflict (id) do nothing;

create function app.storage_path_org_id(p_object_name text)
returns uuid
language sql
immutable
as $$
  select nullif((storage.foldername(p_object_name))[1], '')::uuid;
$$;

create policy storage_org_isolation_select on storage.objects for select using (
  bucket_id in ('avatars', 'lead-attachments', 'student-attachments', 'webinar-covers', 'bills')
  and (app.is_super_admin() or app.storage_path_org_id(name) = app.current_organization_id())
);

create policy storage_org_isolation_insert on storage.objects for insert with check (
  bucket_id in ('avatars', 'lead-attachments', 'student-attachments', 'webinar-covers', 'bills')
  and app.storage_path_org_id(name) = app.current_organization_id()
);

create policy storage_org_isolation_update on storage.objects for update using (
  bucket_id in ('avatars', 'lead-attachments', 'student-attachments', 'webinar-covers', 'bills')
  and (app.is_super_admin() or app.storage_path_org_id(name) = app.current_organization_id())
);

create policy storage_org_isolation_delete on storage.objects for delete using (
  bucket_id in ('avatars', 'lead-attachments', 'student-attachments', 'webinar-covers', 'bills')
  and (app.is_super_admin() or owner = auth.uid() or app.is_admin_or_above())
);
