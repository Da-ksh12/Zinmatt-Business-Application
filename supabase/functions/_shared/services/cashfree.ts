// Cashfree Payment Links. Keys live only in the function secrets
// CASHFREE_APP_ID, CASHFREE_SECRET_KEY and CASHFREE_ENV.
const base = () => (Deno.env.get('CASHFREE_ENV') === 'sandbox' ? 'https://sandbox.cashfree.com/pg' : 'https://api.cashfree.com/pg')

export async function cashfree(path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const id = Deno.env.get('CASHFREE_APP_ID')
  const secret = Deno.env.get('CASHFREE_SECRET_KEY')
  if (!id || !secret) return { ok: false, status: 0, data: { message: 'Cashfree is not set up yet.' } }
  const res = await fetch(`${base()}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-client-id': id, 'x-client-secret': secret, 'x-api-version': '2023-08-01', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) }
}

const METHOD: Record<string, string> = { upi: 'upi', credit_card: 'card', debit_card: 'card', prepaid_card: 'card', net_banking: 'bank_transfer' }

/** Asks Cashfree what really happened to a link's order and records any money
 * it confirms. The webhook, the pay page and "Check payment" all end here, so
 * nothing is ever taken from a request body on trust. The link id is the
 * Cashfree order id. */
// deno-lint-ignore no-explicit-any
export async function syncCashfreeLink(db: any, linkId: string): Promise<{ status: string; recorded: number }> {
  const order = await cashfree(`/orders/${encodeURIComponent(linkId)}`)
  if (!order.ok) throw new Error(order.data?.message ?? 'Cashfree could not be reached.')

  let recorded = 0
  const payments = await cashfree(`/orders/${encodeURIComponent(linkId)}/payments`)
  for (const p of Array.isArray(payments.data) ? payments.data : []) {
    if (p.payment_status !== 'SUCCESS') continue
    const { data, error } = await db.rpc('gateway_record_payment', {
      p_link_id: linkId,
      p_provider_payment_id: String(p.cf_payment_id),
      p_amount: Number(p.payment_amount),
      p_method: METHOD[String(p.payment_group)] ?? 'upi',
      p_paid_at: p.payment_completion_time ?? p.payment_time ?? null,
      p_reference: p.bank_reference ? String(p.bank_reference) : String(p.cf_payment_id),
    })
    if (error) throw new Error(error.message)
    if (data?.status === 'recorded') recorded += 1
  }

  const state = String(order.data.order_status ?? '')
  if (state === 'EXPIRED' || state === 'TERMINATED') {
    await db.rpc('gateway_link_state', { p_link_id: linkId, p_status: state === 'EXPIRED' ? 'expired' : 'cancelled' })
  }
  return { status: state, recorded }
}
