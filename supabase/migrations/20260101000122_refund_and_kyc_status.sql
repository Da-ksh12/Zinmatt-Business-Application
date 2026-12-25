-- ---------------------------------------------------------------------------
-- Refund status (REFUNDED / PARTIALLY_REFUNDED) and KYC status (VERIFIED),
-- both computed from the existing authoritative ledgers -- never a stored
-- flag that could drift from the real refunds/student_kyc_documents rows.
-- Bulk RPCs (accept an array, or org-wide when null) so list views don't
-- need N+1 calls, same shape as list_tools_status.
-- ---------------------------------------------------------------------------

create function public.list_refund_status(p_student_course_ids uuid[] default null)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with paid as (
    select student_course_id, sum(amount) as total_paid
    from payments
    where status = 'paid' and student_course_id is not null
      and (p_student_course_ids is null or student_course_id = any (p_student_course_ids))
    group by student_course_id
  ),
  refunded as (
    select p.student_course_id, sum(r.amount) as total_refunded
    from refunds r join payments p on p.id = r.payment_id
    where r.status = 'paid' and p.student_course_id is not null
      and (p_student_course_ids is null or p.student_course_id = any (p_student_course_ids))
    group by p.student_course_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'student_course_id', paid.student_course_id,
    'total_paid', paid.total_paid,
    'total_refunded', coalesce(refunded.total_refunded, 0),
    'status', case
      when coalesce(refunded.total_refunded, 0) <= 0 then 'none'
      when refunded.total_refunded >= paid.total_paid then 'refunded'
      else 'partially_refunded'
    end
  )), '[]'::jsonb)
  from paid
  left join refunded on refunded.student_course_id = paid.student_course_id
  where app.can_access_student_course(paid.student_course_id)
    and coalesce(refunded.total_refunded, 0) > 0;
$$;

revoke all on function public.list_refund_status from public, anon;
grant execute on function public.list_refund_status to authenticated;

-- SECURITY DEFINER (not invoker like list_refund_status/list_tools_status):
-- student_kyc_documents' own RLS is deliberately admin-only (migration 0113,
-- to keep the raw document_number un-fetchable by anyone else). This
-- function never returns that number or the file path -- only a computed
-- boolean/status -- so bypassing that table's RLS here is safe, as long as
-- the explicit authorization check below (same ownership rule as
-- can_access_student_course) stays the real gate.
create function public.list_kyc_status(p_student_ids uuid[] default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'student_id', x.student_id,
    'has_aadhaar', x.has_aadhaar,
    'has_pan', x.has_pan,
    'status', case when x.has_aadhaar and x.has_pan then 'verified' when x.has_aadhaar or x.has_pan then 'incomplete' else 'pending' end
  )), '[]'::jsonb)
  from (
    select s.id as student_id,
      bool_or(k.document_type = 'aadhaar' and (k.document_number is not null or k.file_path is not null)) as has_aadhaar,
      bool_or(k.document_type = 'pan' and (k.document_number is not null or k.file_path is not null)) as has_pan
    from students s
    left join student_kyc_documents k on k.student_id = s.id
    where (p_student_ids is null or s.id = any (p_student_ids))
      and (s.associate_id = auth.uid() or app.can_access_org_unit(s.org_unit_id, s.organization_id) or app.has_permission('finance.payments.view'))
    group by s.id
  ) x
  where x.has_aadhaar or x.has_pan;
$$;

revoke all on function public.list_kyc_status from public, anon;
grant execute on function public.list_kyc_status to authenticated;
