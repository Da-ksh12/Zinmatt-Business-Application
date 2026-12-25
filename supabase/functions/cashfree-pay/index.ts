// POST /cashfree-pay -> the public side of a payment link: what is to be paid,
// the checkout session, and whether it has arrived. No login; the long random
// id is the key. Deploy with --no-verify-jwt.

import { createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { HttpError, json, withErrorHandling } from '../_shared/utils/response.ts'
import { cashfree, syncCashfreeLink } from '../_shared/services/cashfree.ts'

Deno.serve(
  withErrorHandling(async (req) => {
    const preflight = handleCorsPreflight(req)
    if (preflight) return preflight
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    const { token } = (await req.json().catch(() => ({}))) as { token?: string }
    const id = String(token ?? '')
    if (!/^zm_[0-9a-f]{32}$/.test(id)) throw new HttpError(404, 'This payment link is not valid.')
    // deno-lint-ignore no-explicit-any
    const db = createServiceClient() as any
    const find = async () => (await db.from('gateway_links').select('status, amount, payer_name, expires_at').eq('link_id', id).maybeSingle()).data
    let link = await find()
    if (!link) throw new HttpError(404, 'This payment link is not valid.')

    // Coming back from checkout: record the money now, without waiting for the notice.
    if (link.status === 'active') {
      await syncCashfreeLink(db, id).catch((e) => console.error('cashfree-pay sync', e.message))
      link = await find()
    }
    const answer = { name: String(link.payer_name).split(' ')[0], amount: Number(link.amount), status: link.status as string, session: null as string | null }
    if (link.status === 'active') {
      const order = await cashfree(`/orders/${id}`)
      if (!order.ok || !order.data?.payment_session_id) throw new HttpError(502, 'Cashfree could not be reached. Try again in a moment.')
      answer.session = order.data.payment_session_id
    }
    return json(answer)
  }),
)
