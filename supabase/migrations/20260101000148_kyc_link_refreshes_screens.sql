-- A student's upload through a KYC link now refreshes the associate's open
-- screens, the same as a KYC saved by staff does.
create or replace function public.kyc_link_submit(p_token text, p_document_type text, p_number text default null, p_file_path text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_link kyc_links := app.kyc_link(p_token);
  v_student students;
  v_number text := nullif(upper(regexp_replace(coalesce(p_number, ''), '\s', '', 'g')), '');
begin
  if v_link.id is null then
    raise exception 'LINK_INVALID: this link has expired or is not valid. Ask for a new one.';
  end if;
  if p_document_type not in ('aadhaar', 'pan') then
    raise exception 'INVALID_DOCUMENT: unknown document';
  end if;
  if v_number is null and p_file_path is null then
    raise exception 'INVALID_DOCUMENT: enter the number or choose a file';
  end if;
  if p_document_type = 'aadhaar' and v_number is not null and v_number !~ '^[0-9]{12}$' then
    raise exception 'INVALID_DOCUMENT: an Aadhaar number has 12 digits';
  end if;
  if p_document_type = 'pan' and v_number is not null and v_number !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then
    raise exception 'INVALID_DOCUMENT: that PAN looks wrong (example: ABCDE1234F)';
  end if;
  if p_file_path is not null and p_file_path not like v_link.student_id::text || '/%' then
    raise exception 'INVALID_DOCUMENT: bad file';
  end if;
  select * into v_student from students where id = v_link.student_id;
  insert into student_kyc_documents (organization_id, student_id, document_type, document_number, file_path)
  values (v_link.organization_id, v_link.student_id, p_document_type, v_number, p_file_path)
  on conflict (student_id, document_type) do update set
    document_number = coalesce(excluded.document_number, student_kyc_documents.document_number),
    file_path = coalesce(excluded.file_path, student_kyc_documents.file_path),
    verified_at = null, verified_by = null, updated_at = now();
  update kyc_links set submissions = submissions + 1, last_submitted_at = now() where id = v_link.id;
  insert into activity_logs (organization_id, actor_id, action, entity_type, entity_id, entity_name, detail)
  values (v_link.organization_id, null, 'kyc_submitted_by_student', 'student', v_student.id, v_student.name,
    upper(p_document_type) || ' sent by the student through the KYC link.');
  perform app.create_notification(v_link.organization_id, v_student.associate_id, 'kyc.submitted', 'KYC received',
    v_student.name || ' sent their ' || upper(p_document_type) || '.', 'student', v_student.id);
  perform app.emit_payment_event('kyc.updated', v_link.organization_id, v_student.associate_id,
    jsonb_build_object('student_id', v_student.id, 'document_type', p_document_type));
end;
$$;

revoke all on function public.kyc_link_submit(text, text, text, text) from public, anon, authenticated;
grant execute on function public.kyc_link_submit(text, text, text, text) to service_role;
