-- ---------------------------------------------------------------------------
-- Phase 10.7 RBAC hardening, found by attempting direct API writes as a real
-- associate (the same grants/RLS PostgREST applies) during final UAT:
--
--  1. profiles: RLS policy profiles_update_self only checks row ownership, and
--     the API roles held UPDATE on every column -- so any signed-in user
--     could PATCH their own `status` / `is_active` back to 'active'. A
--     suspended or deactivated associate could re-enable themselves.
--
--  2. student_courses: an associate could PATCH `amount_paid` / `course_fee`
--     on their own students' enrollments directly, bypassing record_payment()
--     and its audit/notification trail (i.e. mark a student "fully paid", or
--     change the fee, with no payment record).
--
-- Fix: column-level privileges. Every legitimate writer of these columns is
-- a SECURITY DEFINER function owned by postgres (enroll_student,
-- record_payment, reconcile_payment, set_profile_status, ... -- verified),
-- which is unaffected by grants to anon/authenticated. The API roles only
-- keep what the UI genuinely edits directly: a user's own display fields.
-- ---------------------------------------------------------------------------

revoke update on public.profiles from anon, authenticated;
grant update (full_name, phone, avatar_url) on public.profiles to authenticated;

revoke insert, update, delete on public.student_courses from anon, authenticated;
