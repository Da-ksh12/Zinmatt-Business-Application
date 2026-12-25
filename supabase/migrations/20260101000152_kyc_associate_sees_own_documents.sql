-- The student's own associate may open the KYC documents, not only an admin.
-- The storage policy (kyc_documents_select, migration 145) already allows
-- both to read the files; this function just never told the associate where
-- they are. Franchise logins still get no file path. Full numbers remain
-- admin-only (reveal_student_kyc_number).

create or replace function public.list_student_kyc(p_student_id uuid)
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
      'file_path', case when app.is_admin_or_above() or v_student.associate_id = auth.uid() then k.file_path else null end,
      'verified_at', k.verified_at,
      'created_at', k.created_at
    ) order by k.document_type)
    from student_kyc_documents k where k.student_id = p_student_id
  ), '[]'::jsonb);
end;
$$;
