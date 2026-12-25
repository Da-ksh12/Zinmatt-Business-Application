# razorpay-webhook

Real implementation as of Phase 6 (Student Conversion + Central Razorpay
Payment Foundation) -- but it still refuses to do anything (returns a clear
501) until `RAZORPAY_WEBHOOK_SECRET` is actually configured. Section 20/22 of
the backend architecture brief is explicit: **do not fake payment success**.

## What it does

1. Verifies `X-Razorpay-Signature` against the raw request body using
   `RAZORPAY_WEBHOOK_SECRET` (HMAC-SHA256, per Razorpay's webhook docs). A
   missing/invalid signature is rejected (400/401) before anything else runs.
2. Calls `public.process_razorpay_webhook_event(provider_event_id, event_type,
   payload)` (service-role only RPC, see `supabase/migrations/
   20260101000059_enrollment_and_payment_rpcs.sql`), which:
   - Inserts the raw event into `payment_webhook_events`. The unique
     `(provider, provider_event_id)` constraint IS the idempotency guarantee
     -- a replayed event hits a unique-violation and is reported back as
     `{"status": "duplicate"}` without touching anything else.
   - On `payment.captured`: resolves the associate via
     `razorpay_payment_links.provider_payment_link_id`, and inserts a
     `payments` row with `student_course_id = null` (nothing to attach it to
     yet), `provider = 'razorpay'`. If the payment link doesn't match any
     mapped associate, the event is marked `ignored` and nothing is inserted
     into `payments` at all.
   - Any other event type is just logged to `payment_webhook_events` for now
     (no further action).
3. Always returns `200` once the signature is verified and the event is
   durably logged, whether the result was `processed`, `duplicate`, or
   `ignored` -- none of those are failures from Razorpay's side, and a
   non-2xx response here would just trigger pointless retries.

## What it deliberately never does

Creates a student, converts a lead, creates an enrollment, or creates/marks
an EMI/installment. A captured payment only ever becomes a `payments` row
with no enrollment attached -- the associate's own, explicit "Enroll
Student" or "reconcile this payment" action (`public.enroll_student` /
`public.reconcile_payment`) is the only thing that ever attaches it to a
student, and neither of those is ever called from here.

## Required secrets

- `RAZORPAY_WEBHOOK_SECRET` -- the only one this function itself needs.
  (`RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` are for the separate, not-yet-built
  `verify-payment-link` function, which calls the Razorpay API directly.)

## Deployment requirement: JWT verification must be off

Razorpay calls this endpoint directly over the internet with no Supabase
session -- it cannot send a Supabase JWT. Deploy with:

```
supabase functions deploy razorpay-webhook --no-verify-jwt
```

Without `--no-verify-jwt`, Supabase's gateway rejects the request before this
code ever runs. Security here comes entirely from the HMAC signature check
above, not from Supabase's own JWT gate.

## Why it's real code, not left as a stub

Unlike a stub that always 501s, this function is feature-complete and safe
to deploy immediately: it only takes real action once `RAZORPAY_WEBHOOK_SECRET`
is set. Until then, every request gets the same honest 501 the original stub
returned -- deploying it now costs nothing and means there's nothing left to
build once the secret exists.
