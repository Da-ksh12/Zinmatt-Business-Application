// Safety-net for a webhook that didn't fire (disabled, misconfigured, or a
// delivery that failed silently): lets an admin manually pull an
// associate's real Razorpay payments for their assigned link and ingest any
// that are missing, through the SAME ingestion path the webhook uses
// (app.process_razorpay_webhook_event) -- same idempotency, same
// never-auto-enroll guarantee.
//
// Razorpay's Payment Pages product does NOT stamp any page/link reference
// back onto the resulting payment or order (confirmed live -- notes,
// order.notes, and every payments/orders field were checked; nothing ties a
// payment to the page that created it). An earlier version of this
// function matched by "captured payments inside [page.created_at,
// page.updated_at]" -- that is NOT safe: verified in production that it
// pulled in three unrelated customers' payments (a combined real amount)
// that merely happened to land inside that same broad window, and
// mis-attributed them to this associate. Those were manually deleted.
//
// The only genuinely reliable signal Razorpay's API exposes is
// total_amount_paid on the page itself, which Razorpay computes
// server-side and IS scoped to just this one page. So: compute the exact
// paise delta between that authoritative total and what we've already
// recorded for this link, then require an EXACT amount match among
// candidate captured payments no older than our last recorded one. Zero
// matches -> nothing new yet. Exactly one -> ingest it. More than one ->
// refuse and report the candidates rather than guess.

import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'

interface ReconcileInput {
  payment_link_id: string
}

type Obj = Record<string, unknown>

async function razorpayGet(path: string, keyId: string, keySecret: string): Promise<{ status: number; body: Obj | null }> {
  const auth = btoa(`${keyId}:${keySecret}`)
  const resp = await fetch(`https://api.razorpay.com/v1/${path}`, { headers: { Authorization: `Basic ${auth}` } })
  let body: Obj | null = null
  try {
    body = await resp.json()
  } catch {
    body = null
  }
  return { status: resp.status, body }
}

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const keyId = Deno.env.get('RAZORPAY_KEY_ID')
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')
  if (!keyId || !keySecret) return json({ error: 'Missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET.' }, 501)

  const body = (await req.json().catch(() => null)) as ReconcileInput | null
  if (!body?.payment_link_id) throw new HttpError(400, 'payment_link_id is required')

  const userClient = createUserClient(req)
  const { data: auth } = await userClient.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')

  const { data: access } = await userClient.rpc('get_current_access')
  const role = (access as { role?: string } | null)?.role
  if (role !== 'admin' && role !== 'super_admin') throw new HttpError(403, 'Only an admin can reconcile a payment link')

  // RLS-scoped select -- same guarantee as verify-payment-link.
  const { data: link, error: linkError } = await userClient
    .from('razorpay_payment_links')
    .select('id, provider_payment_link_id')
    .eq('id', body.payment_link_id)
    .maybeSingle()
  if (linkError) throw new HttpError(400, linkError.message)
  if (!link) throw new HttpError(404, 'Payment link not found')
  if (!link.provider_payment_link_id) throw new HttpError(400, 'This link has not been verified yet -- verify it first so its real Razorpay id is known')

  const { data: existing, error: existingError } = await userClient
    .from('payments')
    .select('amount, occurred_at')
    .eq('payment_link_id', body.payment_link_id)
    .order('occurred_at', { ascending: false })
  if (existingError) throw new HttpError(400, existingError.message)
  const alreadyRecordedPaise = Math.round((existing ?? []).reduce((s, p) => s + Number(p.amount), 0) * 100)
  const lastRecordedAt = existing?.[0]?.occurred_at ? new Date(existing[0].occurred_at).getTime() / 1000 : 0

  const { status: pageStatus, body: page } = await razorpayGet(`payment_pages/${link.provider_payment_link_id}`, keyId, keySecret)
  if (pageStatus < 200 || pageStatus >= 300 || !page) {
    throw new HttpError(502, `Could not fetch this payment page from Razorpay (status ${pageStatus})`)
  }
  const totalAmountPaid = typeof page.total_amount_paid === 'number' ? page.total_amount_paid : 0
  const expectedNewPaise = totalAmountPaid - alreadyRecordedPaise

  if (expectedNewPaise <= 0) {
    return json({ status: 'up_to_date', razorpay_total_amount_paid: totalAmountPaid, already_recorded: alreadyRecordedPaise })
  }

  const { status, body: listBody } = await razorpayGet('payments?count=100', keyId, keySecret)
  if (status < 200 || status >= 300 || !listBody) {
    throw new HttpError(502, `Razorpay payments list request failed (status ${status})`)
  }
  const items = Array.isArray(listBody.items) ? (listBody.items as Obj[]) : []
  const candidates = items.filter((p) => {
    const createdAt = typeof p.created_at === 'number' ? p.created_at : -1
    return p.status === 'captured' && p.amount === expectedNewPaise && createdAt > lastRecordedAt
  })

  if (candidates.length === 0) {
    return json({
      status: 'no_match',
      razorpay_total_amount_paid: totalAmountPaid,
      already_recorded: alreadyRecordedPaise,
      expected_new_amount: expectedNewPaise,
      note: 'Razorpay shows more money for this page than we have recorded, but no captured payment in the last 100 account-wide payments matches that exact new amount yet. It may not have synced on Razorpay\'s side yet, or is further back than the last 100 payments.',
    })
  }
  if (candidates.length > 1) {
    return json({
      status: 'ambiguous',
      razorpay_total_amount_paid: totalAmountPaid,
      already_recorded: alreadyRecordedPaise,
      expected_new_amount: expectedNewPaise,
      note: 'More than one recent captured payment matches the expected new amount exactly -- refusing to guess. Reconcile using the specific payment id instead.',
      candidates: candidates.map((p) => ({ id: p.id, amount: p.amount, created_at: p.created_at, notes: p.notes })),
    })
  }

  const payment = candidates[0]
  const providerEventId = `manual_reconcile:${payment.id}`
  // process_razorpay_webhook_event is service_role only (migration 0059) --
  // the admin check above already happened through the RLS-scoped
  // userClient; this privileged ingestion call itself uses the same
  // service-role path the real webhook uses.
  const serviceClient = createServiceClient()
  const { data, error } = await serviceClient.rpc('process_razorpay_webhook_event', {
    p_provider_event_id: providerEventId,
    p_event_type: 'payment_link.paid',
    p_payload: {
      event: 'payment_link.paid',
      payload: {
        payment: { entity: payment },
        payment_link: { entity: { id: link.provider_payment_link_id } },
      },
    },
  })

  return json({
    status: 'ingested',
    razorpay_total_amount_paid: totalAmountPaid,
    result: error ? { payment_id: payment.id, status: 'error', error: error.message } : { payment_id: payment.id, ...(data as Obj) },
  })
}))
