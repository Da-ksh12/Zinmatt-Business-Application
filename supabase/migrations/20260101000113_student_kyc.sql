-- ---------------------------------------------------------------------------
-- KYC documents, one row per (student, document_type) so new document types
-- (beyond the brief's minimum Aadhaar/PAN) never need a schema change --
-- just a new document_type value. The raw document_number is never exposed
-- through ordinary RLS-permitted select: the table's own SELECT policy is
-- admin-only, and every other authorized viewer (the enrolling associate)
-- goes exclusively through list_student_kyc() below, which returns a masked
-- number -- this is a stronger guarantee than "mask it in the UI", since the
-- raw value can never reach the network for a non-admin caller regardless
-- of what the frontend queries.
-- ---------------------------------------------------------------------------

create table student_kyc_documents (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  student_id      uuid not null references students(id) on delete cascade,
  document_type   text not null, -- 'aadhaar' | 'pan' | future types, no schema change needed
  document_number text,
  file_path       text, -- path within the private kyc-documents storage bucket
  uploaded_by     uuid references profiles(id),
  verified_at     timestamptz,
  verified_by     uuid references profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (student_id, document_type)
);

create index student_kyc_documents_student_id_idx on student_kyc_documents(student_id);
create index student_kyc_documents_organization_id_idx on student_kyc_documents(organization_id);

alter table student_kyc_documents enable row level security;

-- Deliberately admin-only at the RLS layer (not "owning associate too") --
-- see the file header. The associate's own access path is list_student_kyc()
-- (masked) and save_student_kyc() (write), both SECURITY DEFINER below.
create policy student_kyc_documents_select on student_kyc_documents for select using (
  app.is_admin_or_above() and organization_id = app.current_organization_id()
);

create function public.save_student_kyc(
  p_student_id      uuid,
  p_document_type   text,
  p_document_number text default null,
  p_file_path       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student students;
  v_actor uuid := auth.uid();
  v_row student_kyc_documents;
begin
  if v_actor is null then
    raise exception 'AUTH_REQUIRED: authentication required';
  end if;
  if p_document_type is null or length(trim(p_document_type)) = 0 then
    raise exception 'INVALID_DOCUMENT_TYPE: document_type is required';
  end if;

  select * into v_student from students where id = p_student_id;
  if v_student.id is null then
    raise exception 'STUDENT_NOT_FOUND: student not found';
  end if;
  if not (v_student.associate_id = v_actor or app.is_admin_or_above() or app.can_access_org_unit(v_student.org_unit_id, v_student.organization_id)) then
    raise exception 'UNAUTHORIZED: not authorized to record KYC for this student';
  end if;

  insert into student_kyc_documents (organization_id, student_id, document_type, document_number, file_path, uploaded_by)
  values (v_student.organization_id, p_student_id, trim(lower(p_document_type)), nullif(trim(coalesce(p_document_number, '')), ''), p_file_path, v_actor)
  on conflict (student_id, document_type) do update
    set document_number = coalesce(excluded.document_number, student_kyc_documents.document_number),
        file_path = coalesce(excluded.file_path, student_kyc_documents.file_path),
        uploaded_by = excluded.uploaded_by,
        updated_at = now()
  returning * into v_row;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_student.organization_id, v_actor, 'kyc_document_saved', 'student_kyc_documents', v_row.id,
    jsonb_build_object('student_id', p_student_id, 'document_type', v_row.document_type, 'has_file', v_row.file_path is not null));

  return jsonb_build_object('id', v_row.id, 'document_type', v_row.document_type, 'has_file', v_row.file_path is not null);
end;
$$;

revoke all on function public.save_student_kyc from public, anon;
grant execute on function public.save_student_kyc to authenticated;

-- Masks per document_type: Aadhaar shows only the last 4 digits (spec
-- example "XXXX XXXX 1234"); PAN shows the last 4 characters before its
-- fixed trailing letter (spec example "XXXXX1234X"). Any future document
-- type not explicitly handled falls back to "last 4 characters visible".
create function app.mask_kyc_number(p_document_type text, p_number text)
returns text
language plpgsql
immutable
as $$
declare
  v_digits text;
begin
  if p_number is null or length(p_number) = 0 then
    return null;
  end if;
  if p_document_type = 'aadhaar' then
    v_digits := regexp_replace(p_number, '\D', '', 'g');
    if length(v_digits) < 4 then return 'XXXX XXXX XXXX'; end if;
    return 'XXXX XXXX ' || right(v_digits, 4);
  elsif p_document_type = 'pan' then
    if length(p_number) < 5 then return 'XXXXXXXXXX'; end if;
    return 'XXXXX' || substring(p_number from length(p_number) - 3 for 4) || right(p_number, 1);
  else
    if length(p_number) <= 4 then return repeat('X', length(p_number)); end if;
    return repeat('X', length(p_number) - 4) || right(p_number, 4);
  end if;
end;
$$;

create function public.list_student_kyc(p_student_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_student students;
begin
  select * into v_student from students where id = p_student_id;
  if v_student.id is null then
    raise exception 'STUDENT_NOT_FOUND: student not found';
  end if;
  if not (v_student.associate_id = auth.uid() or app.is_admin_or_above() or app.can_access_org_unit(v_student.org_unit_id, v_student.organization_id)) then
    raise exception 'UNAUTHORIZED: not authorized to view this student''s KYC';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', k.id,
      'document_type', k.document_type,
      'masked_number', app.mask_kyc_number(k.document_type, k.document_number),
      'has_file', k.file_path is not null,
      'file_path', case when app.is_admin_or_above() then k.file_path else null end,
      'verified_at', k.verified_at,
      'created_at', k.created_at
    ) order by k.document_type)
    from student_kyc_documents k where k.student_id = p_student_id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.list_student_kyc from public, anon;
grant execute on function public.list_student_kyc to authenticated;

-- Admin-only, explicit "reveal" action -- never returned by the masked list
-- above, so a full number only ever reaches the network when someone
-- deliberately calls this.
create function public.reveal_student_kyc_number(p_kyc_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_row student_kyc_documents;
begin
  if auth.uid() is null or not app.is_admin_or_above() then
    raise exception 'UNAUTHORIZED: only an admin can reveal a full KYC number';
  end if;
  select * into v_row from student_kyc_documents where id = p_kyc_id and organization_id = app.current_organization_id();
  if v_row.id is null then
    raise exception 'NOT_FOUND: KYC document not found';
  end if;

  insert into audit_logs (organization_id, actor_id, action, table_name, record_id, new_values)
  values (v_row.organization_id, auth.uid(), 'kyc_number_revealed', 'student_kyc_documents', v_row.id, jsonb_build_object('document_type', v_row.document_type));

  return v_row.document_number;
end;
$$;

revoke all on function public.reveal_student_kyc_number from public, anon;
grant execute on function public.reveal_student_kyc_number to authenticated;

-- ---------------------------------------------------------------------------
-- Private storage bucket. Upload path convention: {student_id}/{document_type}-{random}.{ext}
-- so folder-level policies can key off the student id. Never public.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 10485760, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy kyc_documents_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kyc-documents'
    and (
      app.is_admin_or_above()
      or exists (select 1 from students s where s.id::text = (storage.foldername(name))[1] and s.associate_id = auth.uid())
    )
  );

create policy kyc_documents_select on storage.objects for select to authenticated
  using (
    bucket_id = 'kyc-documents'
    and (
      app.is_admin_or_above()
      or exists (select 1 from students s where s.id::text = (storage.foldername(name))[1] and s.associate_id = auth.uid())
    )
  );

create policy kyc_documents_delete on storage.objects for delete to authenticated
  using (bucket_id = 'kyc-documents' and app.is_admin_or_above());
