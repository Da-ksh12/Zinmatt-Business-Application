-- reveal_student_kyc_number records who saw a full number in audit_logs, but it
-- was declared STABLE, and a stable function may not insert: every call failed
-- with "INSERT is not allowed in a non-volatile function".

alter function public.reveal_student_kyc_number(uuid) volatile;
