// Shared by verify-payment-link and connect-associate-payment-link: given a
// Razorpay Payment Link / Payment Page URL (or, when already known, its own
// provider id), resolves it against the CENTRAL Zinmatt Razorpay account's
// own API -- never trusting the pasted URL/ID or a shortened rzp.io slug as
// the API id itself. Razorpay's "Payment Pages" (rzp.io/rzp/<slug>) and
// classic "Payment Links" (rzp.io/i or /l/<slug>) are different products
// with different list/get shapes, and the URL slug is not always the API
// `id`. Rather than guess, this tries, in order: payment_links direct GET,
// payment_pages direct GET, then a paged search of each list endpoint for a
// short_url ending in the slug -- and uses whichever succeeds first.

type Obj = Record<string, unknown>

export function slugFromUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

async function razorpayRequest(path: string, keyId: string, keySecret: string): Promise<{ status: number; body: Obj | null }> {
  const auth = btoa(`${keyId}:${keySecret}`)
  const resp = await fetch(`https://api.razorpay.com/v1/${path}`, {
    headers: { Authorization: `Basic ${auth}` },
  })
  let body: Obj | null = null
  try {
    body = await resp.json()
  } catch {
    body = null
  }
  return { status: resp.status, body }
}

export interface ResolvedLink {
  id: string
  status?: string
  amount?: number
  currency?: string
  shortUrl?: string
  source: string
  raw?: Obj
  /** True once this id has been confirmed, via a fresh API call, to be a
   * Razorpay Payment Page with a readable running total -- the one signal
   * razorpay-webhook/reconcile-payment-link's amount-delta matcher actually
   * depends on (GET /payment_pages/{id} -> total_amount_paid). A page that
   * doesn't have this can never be auto-attributed; see
   * confirmAmountDeltaAttributable below. */
  attributable?: boolean
  totalAmountPaid?: number
}

function extractFromEntity(entity: Obj, source: string): ResolvedLink | null {
  if (typeof entity.id !== 'string') return null
  return {
    id: entity.id,
    status: typeof entity.status === 'string' ? entity.status : undefined,
    amount: typeof entity.amount === 'number' ? entity.amount / 100 : undefined,
    currency: typeof entity.currency === 'string' ? entity.currency : undefined,
    shortUrl: typeof entity.short_url === 'string' ? entity.short_url : undefined,
    source,
    raw: entity,
  }
}

/** Tries a direct GET by id/slug against one resource type. */
async function tryDirectGet(resource: 'payment_links' | 'payment_pages', slug: string, keyId: string, keySecret: string): Promise<ResolvedLink | null> {
  const { status, body } = await razorpayRequest(`${resource}/${slug}`, keyId, keySecret)
  if (status >= 200 && status < 300 && body) return extractFromEntity(body, `${resource}:get`)
  return null
}

/** Falls back to listing a resource and matching by short_url ending in the
 * slug -- the slug in the assigned URL is not always the API's own id.
 * Razorpay's list endpoints cap a single page at 100 items and use `skip`
 * for paging; a central account can easily have more than 100 payment
 * links/pages over its lifetime, so a single-page fetch would silently miss
 * (and misreport as "not found") anything older than the most recent 100.
 * Pages through up to 1,000 items (10 requests) before giving up. */
async function trySearchList(resource: 'payment_links' | 'payment_pages', slug: string, keyId: string, keySecret: string): Promise<ResolvedLink | null> {
  const pageSize = 100
  const maxPages = 10
  for (let page = 0; page < maxPages; page++) {
    const skip = page * pageSize
    const { status, body } = await razorpayRequest(`${resource}?count=${pageSize}&skip=${skip}`, keyId, keySecret)
    if (status < 200 || status >= 300 || !body) return null
    const items = Array.isArray(body.items) ? (body.items as Obj[]) : []
    const match = items.find((item) => typeof item.short_url === 'string' && (item.short_url as string).endsWith(`/${slug}`))
    if (match) return extractFromEntity(match, `${resource}:list`)
    if (items.length < pageSize) return null // last page reached, nothing matched
  }
  return null
}

/** Associates' links are Razorpay-hosted Payment Pages, not classic Payment
 * Links (confirmed live: rzp.io/rzp/<slug> 302s to
 * https://pages.razorpay.com/<id>/view) -- the id is sitting right there in
 * Razorpay's own redirect, with no API call, no pagination, and no slug/id
 * guessing involved. Far more reliable than list-searching for it, so this
 * is tried first; the API-based strategies remain as a fallback for a URL
 * shape that doesn't redirect this way (e.g. one that's already the direct
 * pages.razorpay.com id, or a genuine classic Payment Link). */
async function tryFollowRedirect(url: string): Promise<{ id: string } | null> {
  try {
    const resp = await fetch(url, { method: 'GET', redirect: 'follow' })
    await resp.body?.cancel()
    const match = resp.url.match(/pages\.razorpay\.com\/(pl_[A-Za-z0-9]+)/)
    return match ? { id: match[1] } : null
  } catch {
    return null
  }
}

/** Confirms, via a fresh GET against the central account, that a resolved
 * Payment Page id actually has a readable running total. This is the exact
 * signal razorpay-webhook's resolvePaymentLinkForCapturedPayment and
 * reconcile-payment-link depend on to attribute a payment to this page at
 * all -- a page that doesn't expose it can never be auto-attributed, no
 * matter how real the id is, so verification must not pass it as
 * successful. Classic Payment Links (resolved via payment_links:get/list)
 * don't carry this field at all -- they're attributed by Razorpay's own
 * payment_link.paid webhook event instead, so this check doesn't apply to
 * them. */
export async function confirmAmountDeltaAttributable(id: string, keyId: string, keySecret: string): Promise<{ attributable: boolean; totalAmountPaid?: number }> {
  const { status, body } = await razorpayRequest(`payment_pages/${id}`, keyId, keySecret)
  if (status < 200 || status >= 300 || !body) return { attributable: false }
  const total = body.total_amount_paid
  return typeof total === 'number' ? { attributable: true, totalAmountPaid: total / 100 } : { attributable: false }
}

/** Resolves a pasted URL (and the slug derived from it) against the central
 * Razorpay account. Returns null if nothing matches any strategy. For a
 * Payment Page match, also confirms (via confirmAmountDeltaAttributable)
 * that the amount-delta mechanism the webhook relies on will actually work
 * for it -- never trusts the pasted URL/ID or a resolved id alone as proof
 * that payments through it can be attributed. */
export async function resolvePaymentLinkUrl(url: string, keyId: string, keySecret: string): Promise<ResolvedLink | null> {
  const slug = slugFromUrl(url)
  const viaRedirect = await tryFollowRedirect(url)

  for (const attempt of [
    ...(viaRedirect ? [() => tryDirectGet('payment_pages', viaRedirect.id, keyId, keySecret)] : []),
    () => tryDirectGet('payment_links', slug, keyId, keySecret),
    () => tryDirectGet('payment_pages', slug, keyId, keySecret),
    () => trySearchList('payment_links', slug, keyId, keySecret),
    () => trySearchList('payment_pages', slug, keyId, keySecret),
  ]) {
    const resolved = await attempt()
    if (!resolved) continue
    if (!resolved.source.startsWith('payment_pages')) return resolved // classic Payment Link -- attributed via webhook event, not amount-delta
    const check = await confirmAmountDeltaAttributable(resolved.id, keyId, keySecret)
    return { ...resolved, attributable: check.attributable, totalAmountPaid: check.totalAmountPaid }
  }
  return null
}
