# telephony-webhook (not yet implemented)

Stub, same reasoning as `razorpay-webhook/README.md`: **do not create a fake
calling integration**. The `calls` table (see
`supabase/migrations/20260101000005_calling.sql`) already has the shape a
real provider's call detail records need (`provider`, `provider_call_id`,
`direction`, timestamps, `recording_url`) -- this function is where they'd
land once a provider is chosen.

## What this will do once wired up

1. Verify the request came from the chosen provider (signature or shared
   secret, provider-specific).
2. Upsert a `calls` row keyed on `provider_call_id`.
3. If the call is linked to an active `call_queue` entry (matched by phone
   number + associate), update that queue row's status.
4. Leave `call_attempts` (the outcome an associate logs -- interested / call
   back / not interested / etc.) exactly as it is today: a manual, in-app
   action. Telephony tells us a call *happened*; it doesn't know the
   business outcome.

## Required secrets (do not request until Phase 2)

Depends on the provider chosen (Exotel, Twilio, Knowlarity, etc.) --
typically an API key/secret pair and a webhook signing secret.
