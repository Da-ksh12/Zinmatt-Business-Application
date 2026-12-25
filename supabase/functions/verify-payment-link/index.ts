// Real Razorpay verification, in two modes:
//
// 1. payment_link_id (an existing razorpay_payment_links row, already
//    assigned to an associate via public.assign_payment_link): confirms
//    server-side -- against the central Zinmatt Razorpay account's own API,
//    never trusting the pasted URL/ID -- that the link genuinely exists, and
//    writes the result onto that row via mark_payment_link_verified so the
//    webhook's amount-delta matcher (razorpay-webhook/index.ts) can use it.
//    Used by the standalone /admin/payment-links page.
//
// 2. payment_link_url (no row yet): a read-only preview used by the
//    Create Associate modal so the admin sees Verified/Failed -- and whether
//    this exact page is already connected to a different associate -- before
//    they ever submit the form. Writes nothing; the real, authoritative
//    verify+connect happens server-side again in
//    connect-associate-payment-link once the associate exists.
//
// Confirmed live (see resolvePaymentLink.ts): every associate's link is a
// Razorpay-hosted Payment Page (customers type in their own amount; nothing
// on the page itself identifies which associate it belongs to), not a
// classic Payment Link -- so "verified" here means two things, not one:
// the page genuinely exists on the central account, AND it exposes the
// running total (total_amount_paid) that the webhook's amount-delta
// attribution actually depends on. A page that resolves but can't be read
// that way is reported as failed, never silently marked verified.

import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission } from '../_shared/services/associates/credentials.ts'
import { resolvePaymentLinkUrl, type ResolvedLink } from '../_shared/services/razorpay/resolvePaymentLink.ts'

interface VerifyPaymentLinkInput {
  payment_link_id?: string
  payment_link_url?: string
}

/** A Payment Page resolution that can't be read back isn't a usable
 * verification, no matter how real the id is -- see resolvePaymentLink.ts. */
function attributionFailureReason(resolved: ResolvedLink): string | null {
  if (resolved.source.startsWith('payment_pages') && !resolved.attributable) {
    return 'This page was found on the central Razorpay account, but Razorpay did not return a readable running total for it, so payments made through it cannot be attributed automatically. Check the page is active and try again, or use a different page.'
  }
  return null
}

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const keyId = Deno.env.get('RAZORPAY_KEY_ID')
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')
  if (!keyId || !keySecret) {
    return json(
      { error: 'verify-payment-link is not configured yet.', reason: 'Missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET.', verified: false },
      501,
    )
  }

  const body = (await req.json().catch(() => null)) as VerifyPaymentLinkInput | null
  if (!body?.payment_link_id && !body?.payment_link_url) {
    throw new HttpError(400, 'payment_link_id or payment_link_url is required')
  }

  const userClient = createUserClient(req)
  const { data: auth } = await userClient.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')
  // The Razorpay account is shared: page takings are not for every signed-in user.
  await requireCallerPermission(userClient, ['associates.create', 'finance.payments.create'])

  // ---- Mode 2: preview by raw URL, no DB row yet (Create Associate modal) --
  if (!body.payment_link_id) {
    const url = body.payment_link_url!.trim()
    if (!url) throw new HttpError(400, 'This does not look like a usable payment page URL')

    const resolved = await resolvePaymentLinkUrl(url, keyId, keySecret)
    if (!resolved) {
      return json({ verified: false, error: `Could not find this page on the central Razorpay account (checked the page's own redirect, then payment_links/payment_pages direct + list search).` })
    }
    const failure = attributionFailureReason(resolved)
    if (failure) return json({ verified: false, error: failure })

    // RLS (migration 0058) already scopes this to the admin's own
    // organization -- an admin may see which of their own associates a link
    // is already connected to, nothing from another organization.
    const { data: existing } = await userClient
      .from('razorpay_payment_links')
      .select('associate_id, status, profiles!razorpay_payment_links_associate_id_fkey ( full_name )')
      .eq('provider_payment_link_id', resolved.id)
      .neq('status', 'inactive')
      .maybeSingle()

    return json({
      verified: true,
      provider_payment_link_id: resolved.id,
      razorpay_status: resolved.status,
      amount: resolved.amount,
      currency: resolved.currency,
      short_url: resolved.shortUrl,
      resolved_via: resolved.source,
      total_amount_paid: resolved.totalAmountPaid,
      already_assigned_to: (existing as { profiles?: { full_name?: string } } | null)?.profiles?.full_name ?? null,
    })
  }

  // ---- Mode 1: verify + write an existing row (standalone Payment Links page) --
  const { data: link, error: linkError } = await userClient
    .from('razorpay_payment_links')
    .select('id, payment_link_url, provider_payment_link_id')
    .eq('id', body.payment_link_id)
    .maybeSingle()
  if (linkError) throw new HttpError(400, linkError.message)
  if (!link) throw new HttpError(404, 'Payment link not found')

  const resolved = await resolvePaymentLinkUrl(link.payment_link_url, keyId, keySecret)

  if (!resolved) {
    await userClient.rpc('mark_payment_link_verified', {
      p_link_id: body.payment_link_id,
      p_verified: false,
      p_provider_payment_link_id: null,
      p_note: `No matching payment_links/payment_pages resource found on the central Razorpay account for "${link.payment_link_url}".`,
    })
    return json({ verified: false, error: `Could not find this page on the central Razorpay account (checked the page's own redirect, then payment_links/payment_pages direct + list search).` }, 200)
  }

  const failure = attributionFailureReason(resolved)
  if (failure) {
    await userClient.rpc('mark_payment_link_verified', {
      p_link_id: body.payment_link_id,
      p_verified: false,
      p_provider_payment_link_id: resolved.id,
      p_note: `Resolved via ${resolved.source} but has no readable running total -- cannot be used for amount-delta attribution.`,
    })
    return json({ verified: false, error: failure }, 200)
  }

  const { data: updated, error: rpcError } = await userClient.rpc('mark_payment_link_verified', {
    p_link_id: body.payment_link_id,
    p_verified: true,
    p_provider_payment_link_id: resolved.id,
    p_note: `Resolved via ${resolved.source}. Razorpay status: ${resolved.status ?? 'unknown'}.`,
  })
  if (rpcError) throw new HttpError(400, rpcError.message)

  return json({
    verified: true,
    provider_payment_link_id: resolved.id,
    razorpay_status: resolved.status,
    amount: resolved.amount,
    currency: resolved.currency,
    short_url: resolved.shortUrl,
    resolved_via: resolved.source,
    total_amount_paid: resolved.totalAmountPaid,
    link: updated,
    raw: resolved.raw,
  })
}))
