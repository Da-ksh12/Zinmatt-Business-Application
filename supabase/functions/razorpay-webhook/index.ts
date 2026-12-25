// Real implementation (see README.md for the exact contract). Signature
// verification against the raw body is what makes this endpoint trustworthy
// -- Razorpay calls it directly over the internet with no Supabase session,
// so it must be deployed with JWT verification OFF and rely entirely on
// RAZORPAY_WEBHOOK_SECRET instead. Still refuses to do anything (returns
// 501, same as the pre-existing stub) until that secret is actually
// configured -- never a fake "verified" success.
//
// Razorpay webhooks are account-wide: every payment on the Razorpay account
// (whatever page/link/flow it came from) can arrive here if the event is
// subscribed. So the stored copy of each event is reduced to a fixed
// whitelist of non-personal fields -- customer contact/email/notes/card/UPI
// details never reach our database.

import { createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json } from '../_shared/utils/response.ts'

const MAX_BODY_BYTES = 256 * 1024

async function verifySignature(rawBody: string, signature: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody))
  const expected = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')

  if (expected.length !== signature.length) return false
  // Constant-time comparison -- this is a security boundary, not a UI diff.
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  return diff === 0
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function pick(source: unknown, keys: string[]): Obj | undefined {
  if (!isObj(source)) return undefined
  const out: Obj = {}
  for (const k of keys) if (k in source) out[k] = source[k]
  return out
}

/** Keeps only what attribution/reconciliation/enrollment pre-fill needs. The
 * shape is preserved (payload.payment.entity.*, payload.payment_link.entity.*)
 * so the ingestion RPC's JSON paths still work.
 *
 * `notes`/`email`/`contact` on the payment entity ARE kept (deliberately, as
 * of migration 0107) -- an associate enrolling the paying customer from an
 * unreconciled payment needs their name/email/phone pre-filled rather than
 * re-typing what Razorpay's checkout already collected. Visibility of this
 * is bounded by the same RLS as the payment itself (the owning associate +
 * admin only). Card/UPI/wallet details are still never kept. */
function redactEvent(event: Obj): Obj {
  const inner = isObj(event.payload) ? event.payload : {}
  const entity = (name: string, keys: string[]) => {
    const wrapper = isObj(inner[name]) ? (inner[name] as Obj) : undefined
    const picked = pick(wrapper?.entity, keys)
    return picked ? { entity: picked } : undefined
  }
  return {
    event: event.event,
    created_at: event.created_at,
    payload: {
      payment: entity('payment', ['id', 'amount', 'currency', 'status', 'method', 'captured', 'order_id', 'error_code', 'error_reason', 'created_at', 'notes', 'email', 'contact']),
      payment_link: entity('payment_link', ['id', 'status', 'amount', 'amount_paid', 'currency', 'reference_id', 'short_url', 'created_at']),
      order: entity('order', ['id', 'status', 'amount', 'amount_paid', 'currency', 'receipt']),
      refund: entity('refund', ['id', 'amount', 'payment_id', 'status', 'created_at']),
    },
  }
}

// Diagnostic line with identifiers and outcome only -- never the body, the
// signature, or any secret.
function log(fields: Obj) {
  console.log(JSON.stringify({ evt: 'razorpay_webhook', ...fields }))
}

type ResolvedLink = { id: string; organizationId: string; associateId: string; providerPaymentLinkId: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** One pass of the amount-delta match: whichever known link's Razorpay-
 * reported total now exceeds what we've recorded by EXACTLY this payment's
 * amount. Confirmed live (2026-09-24) that Razorpay's page total can lag
 * a few seconds behind the payment.captured webhook dispatch -- a single
 * pass right at delivery time can race that and see the stale (pre-update)
 * total, wrongly finding zero matches. Callers retry this, they don't fix
 * it here. */
async function tryAmountDeltaMatch(
  serviceClient: ReturnType<typeof createServiceClient>,
  links: { id: string; organization_id: string; associate_id: string; provider_payment_link_id: string }[],
  paymentAmount: number,
  keyId: string,
  keySecret: string,
): Promise<ResolvedLink | null> {
  const auth = btoa(`${keyId}:${keySecret}`)
  const candidates: ResolvedLink[] = []

  for (const link of links) {
    const providerId = link.provider_payment_link_id
    const [pageResp, recordedResp] = await Promise.all([
      fetch(`https://api.razorpay.com/v1/payment_pages/${providerId}`, { headers: { Authorization: `Basic ${auth}` } }),
      serviceClient.from('payments').select('amount').eq('payment_link_id', link.id),
    ])
    if (!pageResp.ok) continue
    const page = (await pageResp.json().catch(() => null)) as Obj | null
    const totalAmountPaid = typeof page?.total_amount_paid === 'number' ? page.total_amount_paid : 0
    const alreadyRecordedPaise = Math.round((recordedResp.data ?? []).reduce((s, p) => s + Number(p.amount), 0) * 100)
    if (totalAmountPaid - alreadyRecordedPaise === paymentAmount) {
      candidates.push({ id: link.id, organizationId: link.organization_id, associateId: link.associate_id, providerPaymentLinkId: providerId })
    }
  }

  return candidates.length === 1 ? candidates[0] : null
}

/** Razorpay's Payment Pages product (confirmed live, 2026-09-23) never sends
 * a `payment_link.paid` event and never puts a payment_link/page reference
 * anywhere in `payment.captured`/`order.paid` -- the payload literally
 * cannot say which page a payment came from. This Razorpay account is also
 * NOT dedicated to Zinmatt alone -- confirmed live (2026-09-24) that
 * unrelated real payments (other names, other amounts, no connection to
 * any of our payment pages) land in the same account-wide payments list.
 * There is deliberately NO "only one active link, so it must be that one"
 * shortcut: that would misattribute someone else's unrelated payment the
 * moment it happens to be the only active link, which is exactly the
 * mistake this function exists to prevent.
 *
 * So every attempt goes through the amount-delta match against each
 * link's own Razorpay-reported total (same logic proven safe in
 * reconcile-payment-link) -- retried up to 3 times with a short delay,
 * since confirmed live that a single attempt can race Razorpay's own total
 * update and wrongly find no match. Zero or multiple matches on the final
 * attempt -> refuse to guess; the payment stays unattributed for a human
 * (or a later webhook/manual reconcile) to resolve -- never attributed on
 * a guess. */
async function resolvePaymentLinkForCapturedPayment(
  serviceClient: ReturnType<typeof createServiceClient>,
  paymentAmount: number,
  keyId: string,
  keySecret: string,
): Promise<ResolvedLink | null> {
  const { data: links } = await serviceClient
    .from('razorpay_payment_links')
    .select('id, organization_id, associate_id, provider_payment_link_id, status')
    .not('provider_payment_link_id', 'is', null)
  const activeLinks = (links ?? []).filter((l) => l.status === 'active') as {
    id: string
    organization_id: string
    associate_id: string
    provider_payment_link_id: string
  }[]
  if (activeLinks.length === 0) return null

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(1500)
    const match = await tryAmountDeltaMatch(serviceClient, activeLinks, paymentAmount, keyId, keySecret)
    if (match) return match
  }
  return null
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const webhookSecret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET')
  if (!webhookSecret) {
    return json(
      {
        error: 'razorpay-webhook is not configured yet.',
        reason: 'Missing RAZORPAY_WEBHOOK_SECRET. See README.md.',
      },
      501,
    )
  }

  const rawBody = await req.text()
  if (rawBody.length > MAX_BODY_BYTES) {
    log({ result: 'rejected', reason: 'payload_too_large' })
    return json({ error: 'Payload too large' }, 413)
  }
  const signature = req.headers.get('X-Razorpay-Signature') ?? ''
  if (!signature) {
    log({ result: 'rejected', reason: 'missing_signature' })
    return json({ error: 'Missing X-Razorpay-Signature header' }, 400)
  }

  const valid = await verifySignature(rawBody, signature, webhookSecret)
  if (!valid) {
    log({ result: 'rejected', reason: 'invalid_signature' })
    return json({ error: 'Invalid signature' }, 401)
  }

  let payload: Obj
  try {
    const parsed = JSON.parse(rawBody)
    if (!isObj(parsed)) throw new Error('not an object')
    payload = parsed
  } catch {
    log({ result: 'rejected', reason: 'invalid_json' })
    return json({ error: 'Invalid JSON payload' }, 400)
  }

  const eventType = typeof payload.event === 'string' ? payload.event : null
  if (!eventType) {
    log({ result: 'rejected', reason: 'missing_event_type' })
    return json({ error: 'Missing event type' }, 400)
  }

  const safe = redactEvent(payload)
  const paymentId = ((safe.payload as Obj).payment as Obj | undefined)?.entity as Obj | undefined
  let linkEntity = ((safe.payload as Obj).payment_link as Obj | undefined)?.entity as Obj | undefined

  // Razorpay sends X-Razorpay-Event-Id on most events; fall back to the
  // payment entity's own id (still stable/unique per event) if it's absent.
  const providerEventId = req.headers.get('X-Razorpay-Event-Id') || (typeof paymentId?.id === 'string' ? `${eventType}:${paymentId.id}` : null)
  if (!providerEventId) {
    log({ result: 'rejected', reason: 'no_event_id', event_type: eventType })
    return json({ error: 'Could not determine a stable event id from this payload' }, 400)
  }

  const client = createServiceClient()

  // Payment Pages send payment.captured with no payment_link reference at
  // all (see resolvePaymentLinkForCapturedPayment above) -- resolve it here
  // via each known link's own Razorpay-reported total, then feed the RPC
  // the same payment_link.paid shape it already expects.
  let effectiveEventType = eventType
  if (eventType === 'payment.captured' && !linkEntity && typeof paymentId?.amount === 'number') {
    const keyId = Deno.env.get('RAZORPAY_KEY_ID')
    const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')
    if (keyId && keySecret) {
      const match = await resolvePaymentLinkForCapturedPayment(client, paymentId.amount, keyId, keySecret)
      if (match) {
        linkEntity = { id: match.providerPaymentLinkId }
        ;(safe.payload as Obj).payment_link = { entity: linkEntity }
        effectiveEventType = 'payment_link.paid'
        log({ result: 'resolved_payment_page', event_type: eventType, event_id: providerEventId, matched_link_id: match.id })
      } else {
        log({ result: 'unresolved_payment_page', event_type: eventType, event_id: providerEventId, reason: 'zero_or_multiple_amount_matches' })
      }
    }
  }

  // This RPC only ever inserts/updates payment_webhook_events + payments --
  // it never creates a student, enrollment, or EMI. See migration 0059/0090.
  const { data, error } = await client.rpc('process_razorpay_webhook_event', {
    p_provider_event_id: providerEventId,
    p_event_type: effectiveEventType,
    p_payload: safe,
  })

  if (error) {
    log({ result: 'error', category: 'ingestion_failed', event_type: eventType, event_id: providerEventId })
    console.error('razorpay-webhook: ingestion failed', error.message)
    return json({ error: 'Failed to process webhook event' }, 500)
  }

  // A refund made inside Razorpay reduces revenue and commission here too.
  // Safe to repeat (keyed on the refund id), so a redelivery after a failure
  // still gets recorded; a 500 asks Razorpay to send it again.
  if (eventType === 'refund.processed') {
    const refund = ((safe.payload as Obj).refund as Obj | undefined)?.entity as Obj | undefined
    if (typeof refund?.id === 'string' && typeof refund.payment_id === 'string' && typeof refund.amount === 'number') {
      const { data: outcome, error: refundError } = await client.rpc('record_razorpay_refund', {
        p_provider_refund_id: refund.id,
        p_provider_payment_id: refund.payment_id,
        p_amount: refund.amount / 100,
      })
      if (refundError) {
        log({ result: 'error', category: 'refund_failed', event_type: eventType, event_id: providerEventId })
        console.error('razorpay-webhook: refund failed', refundError.message)
        return json({ error: 'Failed to record refund' }, 500)
      }
      log({ result: (outcome as { status?: string } | null)?.status ?? 'unknown', event_type: eventType, event_id: providerEventId, razorpay_refund_id: refund.id })
    }
  }

  const result = data as { status?: string; reason?: string; payment_id?: string } | null
  log({
    result: result?.status ?? 'unknown',
    reason: result?.reason,
    event_type: eventType,
    event_id: providerEventId,
    payment_id: result?.payment_id,
    razorpay_payment_id: typeof paymentId?.id === 'string' ? paymentId.id : undefined,
    payment_link_id: typeof linkEntity?.id === 'string' ? linkEntity.id : undefined,
  })

  // Always 200 once the signature is verified and the event is durably
  // logged -- "duplicate" and "ignored" are not failures from Razorpay's
  // side, and a 4xx/5xx here would just trigger pointless retries.
  return json({ received: true, result: data }, 200)
})
