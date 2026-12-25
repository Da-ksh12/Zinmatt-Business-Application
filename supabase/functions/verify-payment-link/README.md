# verify-payment-link

Real, live Razorpay verification against the central Zinmatt account
(`RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`). Confirmed live: every associate's
link is a Razorpay-hosted **Payment Page** (customer types in their own
amount; `rzp.io/rzp/<slug>` redirects to `pages.razorpay.com/<id>/view`),
not a classic fixed-amount Payment Link -- so "verified" means two things,
not one: the page genuinely exists on the central account, AND it exposes
`total_amount_paid`, the running total `razorpay-webhook`'s amount-delta
matcher actually depends on to attribute a payment to it. A page that
resolves but can't be read that way is reported as failed, never silently
marked verified. Resolution logic (redirect-follow first, then direct
GET/paginated list-search against both `payment_links` and `payment_pages`)
lives in `_shared/services/razorpay/resolvePaymentLink.ts`, shared with
`connect-associate-payment-link`.

Refuses every request (501) until `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`
are configured -- never simulates a successful verification.

## Two modes

**1. `{ payment_link_id }`** (an existing `razorpay_payment_links.id`,
already assigned to an associate via `public.assign_payment_link`): used by
the standalone `/admin/payment-links` page's Verify button.

1. Look up the row (RLS-scoped to the calling admin's organization).
2. Resolve `payment_link_url` against the central account.
3. If resolved as a Payment Page, confirm `total_amount_paid` is readable.
4. Call `mark_payment_link_verified` either way -- `verified_at`/
   `verified_by`/`provider_payment_link_id` are set on success; `status`
   (active/inactive) is a separate, untouched dimension. An
   `audit_logs` row (`payment_link_verification_attempted`) is recorded
   regardless of outcome.

**2. `{ payment_link_url }`** (no row yet): a read-only preview used by the
Create Associate modal so the admin sees Verified/Failed -- and whether
this exact page is already connected to a different associate -- before
submitting. Writes nothing. The authoritative verify+connect happens again,
server-side, in `connect-associate-payment-link` once the associate exists;
this preview is advisory only and is never trusted as proof by that
function.

## Required secrets

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`

(Separate from `RAZORPAY_WEBHOOK_SECRET`, which only `razorpay-webhook` needs.)

## Deployment

JWT verification ON (unlike the webhook) -- this is an admin-invoked,
session-authenticated action, not a public callback:

```
supabase functions deploy verify-payment-link
```
