-- ---------------------------------------------------------------------------
-- Associate KYC tab redesign: the page now defaults to a "students needing
-- KYC" list instead of requiring a search first. That list is entirely a
-- frontend re-slice of the existing list_kyc_status() output (status <>
-- 'verified') -- no schema change needed for that part.
--
-- What WAS missing: save_student_kyc never broadcast anything, so a second
-- open tab (or the shared Students/StudentProfile pages) would only see a
-- freshly-completed KYC after a manual reload. Reuses the exact same
-- app.emit_payment_event broadcaster every other realtime feature this app
-- has (payments/refunds/tools) already relies on -- same channels
-- (organization:{id} / user:{associate_id}), just a new event name.
-- ---------------------------------------------------------------------------

create or replace function public.save_student_kyc(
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

  perform app.emit_payment_event('kyc.updated', v_student.organization_id, v_student.associate_id, jsonb_build_object('student_id', p_student_id, 'document_type', v_row.document_type));

  return jsonb_build_object('id', v_row.id, 'document_type', v_row.document_type, 'has_file', v_row.file_path is not null);
end;
$$;
