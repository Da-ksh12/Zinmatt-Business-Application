// POST /connect-associate-payment-link -> called once, right after
// create-associate succeeds, by the Create Associate modal's single submit
// action (brief section 3: "Admin must not need to visit another page").
//
// Does the whole verify -> assign -> activate sequence server-side in one
// request, reusing the existing admin-only RPCs exactly as the standalone
// /admin/payment-links page does (assign_payment_link, mark_payment_link_verified,
// set_payment_link_status) -- no second payment-link system. Verification is
// re-done here, for real, against the central Razorpay account; the
// "verified" preview the admin saw earlier in the modal (verify-payment-link,
// url mode) is advisory only and is never trusted as proof by this function.
//
// The associate account itself is already created and committed by the time
// this runs. If anything here fails -- link invalid, already connected to
// another associate, a transient error -- the associate is NOT rolled back:
// the admin keeps their credentials and can retry the connection from
// /admin/payment-links, which already has Verify/Activate actions for
// exactly this row. That page is the recovery path; this function never
// leaves an active, unverified mapping.

import { z } from 'npm:zod@3.23.8'
import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission } from '../_shared/services/associates/credentials.ts'
import { resolvePaymentLinkUrl } from '../_shared/services/razorpay/resolvePaymentLink.ts'

const schema = z.object({
  associate_id: z.string().uuid(),
  payment_link_url: z.string().trim().min(1).max(2048),
})

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const keyId = Deno.env.get('RAZORPAY_KEY_ID')
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')
  if (!keyId || !keySecret) {
    return json({ connected: false, verified: false, error: 'Payment link verification is not configured yet (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET). The associate was created; connect the link later from Payment Links.' }, 200)
  }

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
  const { associate_id, payment_link_url } = parsed.data

  const userClient = createUserClient(req)
  // Same gate as create-associate itself -- this call only ever happens as
  // part of that same admin action.
  await requireCallerPermission(userClient, ['associates.create', 'finance.payments.create'])

  const resolved = await resolvePaymentLinkUrl(payment_link_url, keyId, keySecret)
  if (!resolved) {
    return json({
      connected: false,
      verified: false,
      error: `Could not find this page on the central Razorpay account. The associate was created; connect a link later from Payment Links.`,
    })
  }
  // Payment Pages (confirmed live -- see resolvePaymentLink.ts) are
  // attributed by their Razorpay-reported running total; a page that
  // resolves but doesn't expose one can never be attributed, so it is
  // rejected here rather than connected and silently broken.
  if (resolved.source.startsWith('payment_pages') && !resolved.attributable) {
    return json({
      connected: false,
      verified: false,
      provider_payment_link_id: resolved.id,
      error: 'This page was found on the central Razorpay account, but Razorpay did not return a readable running total for it, so payments through it cannot be attributed automatically. The associate was created; connect a different page from Payment Links.',
    })
  }

  // Pre-check for a clear, friendly duplicate message -- the unique index on
  // razorpay_payment_links.provider_payment_link_id is still the actual,
  // authoritative guard (race-proof); this just avoids a raw constraint
  // error in the common case.
  const { data: existing } = await userClient
    .from('razorpay_payment_links')
    .select('id, status, associate_id, profiles!razorpay_payment_links_associate_id_fkey ( full_name )')
    .eq('provider_payment_link_id', resolved.id)
    .neq('status', 'inactive')
    .maybeSingle()
  if (existing && existing.associate_id !== associate_id) {
    const name = (existing as { profiles?: { full_name?: string } }).profiles?.full_name ?? 'another associate'
    return json({
      connected: false,
      verified: true,
      provider_payment_link_id: resolved.id,
      error: `This payment link is already connected to ${name}. The associate was created; assign a different link from Payment Links.`,
    })
  }
  // Already connected for THIS associate (a retried/duplicate submission,
  // e.g. a double-click) -- nothing new to do, and inserting again would
  // just hit the same unique index as a (correct, but confusingly worded)
  // error. Report the existing connection as success instead.
  if (existing && existing.associate_id === associate_id) {
    return json({
      connected: true,
      verified: true,
      link_id: existing.id,
      provider_payment_link_id: resolved.id,
      status: existing.status,
      razorpay_status: resolved.status,
      total_amount_paid: resolved.totalAmountPaid,
      url: payment_link_url,
    })
  }

  const { data: link, error: assignError } = await userClient.rpc('assign_payment_link', {
    p_associate_id: associate_id,
    p_payment_link_url: payment_link_url,
    p_provider_payment_link_id: resolved.id,
    p_activate: false,
  })
  if (assignError || !link) {
    return json({
      connected: false,
      verified: true,
      provider_payment_link_id: resolved.id,
      error: `${assignError?.message ?? 'Could not save the payment link mapping'}. The associate was created; retry connecting the link from Payment Links.`,
    })
  }
  const linkRow = link as { id: string }

  const { error: verifyError } = await userClient.rpc('mark_payment_link_verified', {
    p_link_id: linkRow.id,
    p_verified: true,
    p_provider_payment_link_id: resolved.id,
    p_note: `Resolved via ${resolved.source} during associate creation. Razorpay status: ${resolved.status ?? 'unknown'}.`,
  })
  if (verifyError) {
    return json({
      connected: false,
      verified: false,
      link_id: linkRow.id,
      provider_payment_link_id: resolved.id,
      error: `${verifyError.message}. The associate and a pending link mapping were created; finish verifying from Payment Links.`,
    })
  }

  const { error: activateError } = await userClient.rpc('set_payment_link_status', { p_link_id: linkRow.id, p_status: 'active' })
  if (activateError) {
    return json({
      connected: false,
      verified: true,
      link_id: linkRow.id,
      provider_payment_link_id: resolved.id,
      error: `${activateError.message}. The associate was created and the link is verified but not yet active; activate it from Payment Links.`,
    })
  }

  return json({
    connected: true,
    verified: true,
    link_id: linkRow.id,
    provider_payment_link_id: resolved.id,
    status: 'active',
    razorpay_status: resolved.status,
    total_amount_paid: resolved.totalAmountPaid,
    url: payment_link_url,
  })
}))
