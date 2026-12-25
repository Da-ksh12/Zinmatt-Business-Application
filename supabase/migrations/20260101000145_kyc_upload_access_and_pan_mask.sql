-- ---------------------------------------------------------------------------
-- 1. No associate or franchise could upload or open a KYC document. In the
--    two storage rules from 0113, the unqualified `name` inside
--    `from students s` resolved to students.name instead of the file's path,
--    so the folder never matched a student. Only admins got through.
--    The path is now named explicitly, and access follows the same rule as
--    list_student_kyc: the student's associate, or anyone whose unit (or
--    organisation, for an admin) covers the student.
-- 2. The masked PAN showed the wrong characters ("XXXXX234FF" for
--    ABCDE1234F, instead of "XXXXX1234F").
-- ---------------------------------------------------------------------------

drop policy kyc_documents_insert on storage.objects;
create policy kyc_documents_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kyc-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(objects.name))[1]
        and (s.associate_id = auth.uid() or app.can_access_org_unit(s.org_unit_id, s.organization_id))
    )
  );

drop policy kyc_documents_select on storage.objects;
create policy kyc_documents_select on storage.objects for select to authenticated
  using (
    bucket_id = 'kyc-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(objects.name))[1]
        and (s.associate_id = auth.uid() or app.can_access_org_unit(s.org_unit_id, s.organization_id))
    )
  );

create or replace function app.mask_kyc_number(p_document_type text, p_number text)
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
    return 'XXXXX' || substring(p_number from length(p_number) - 4 for 4) || right(p_number, 1);
  else
    if length(p_number) <= 4 then return repeat('X', length(p_number)); end if;
    return repeat('X', length(p_number) - 4) || right(p_number, 4);
  end if;
end;
$$;
