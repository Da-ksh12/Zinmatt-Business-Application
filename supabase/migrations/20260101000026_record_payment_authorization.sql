-- ---------------------------------------------------------------------------
-- Security fix found while building Phase 2 authorization: public.record_payment
-- (migration 0017) only ever checked that *some* user was authenticated, not
-- that they were authorized to record a payment against the specific
-- student_course_id they passed in. Because the underlying app.record_payment
-- is SECURITY DEFINER (it has to be -- it writes to `payments`, which has no
-- direct insert policy by design), this meant any authenticated user in any
-- organization could have recorded a payment against any student's course.
--
-- Fixed the same way public.convert_lead_to_student already gates itself:
-- an explicit ownership/org-scope check before delegating to the privileged
-- function, using the now status-gated app.can_access_student_course
-- (migration 0025) so a suspended associate can't use this path either.
-- ---------------------------------------------------------------------------

create or replace function public.record_payment(
  p_student_course_id uuid,
  p_amount            numeric,
  p_method             payment_method,
  p_installment_id     uuid default null,
  p_reference          text default null
)
returns payments
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment payments;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not app.can_access_student_course(p_student_course_id) then
    raise exception 'Not authorized to record a payment for this student';
  end if;
  v_payment := app.record_payment(p_student_course_id, p_amount, p_method, auth.uid(), p_installment_id, p_reference);
  perform app.calculate_commission(p_student_course_id, v_payment.id, 'on_payment');
  perform events.emit('payment.received', jsonb_build_object('payment_id', v_payment.id, 'student_course_id', p_student_course_id, 'amount', p_amount));
  return v_payment;
end;
$$;
