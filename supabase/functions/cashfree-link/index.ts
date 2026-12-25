// POST /cashfree-link -> for a signed-in user.
//   { action: 'create', studentCourseId? | associateId?, name?, phone?, amount }
//   { action: 'check', linkId }
// Who may collect what is decided by gateway_link_prepare and by row security.

import { createServiceClient, createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { HttpError, json, withErrorHandling } from '../_shared/utils/response.ts'
import { cashfree, syncCashfreeLink } from '../_shared/services/cashfree.ts'

const plain = (message: string) => {
  const text = message.replace(/^[A-Z][A-Z0-9_]{3,}:\s*/, '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

Deno.serve(
  withErrorHandling(async (req) => {
    const preflight = handleCorsPreflight(req)
    if (preflight) return preflight
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    const input = (await req.json().catch(() => ({}))) as Record<string, unknown>

    // deno-lint-ignore no-explicit-any
    const user = createUserClient(req) as any
    const { data: auth } = await user.auth.getUser()
    if (!auth?.user) throw new HttpError(401, 'Please sign in again.')
    // deno-lint-ignore no-explicit-any
    const service = createServiceClient() as any

    if (input.action === 'check') {
      const { data: link } = await user.from('gateway_links').select('link_id').eq('link_id', String(input.linkId ?? '')).maybeSingle()
      if (!link) throw new HttpError(404, 'Payment link not found.')
      return json(await syncCashfreeLink(service, link.link_id))
    }

    const amount = Number(input.amount)
    if (!Number.isFinite(amount)) throw new HttpError(400, 'Enter the amount.')
    const { data: link, error } = await user.rpc('gateway_link_prepare', {
      p_student_course_id: input.studentCourseId ? String(input.studentCourseId) : null,
      p_associate_id: input.associateId ? String(input.associateId) : null,
      p_name: input.name ? String(input.name).slice(0, 100) : null,
      p_phone: input.phone ? String(input.phone).slice(0, 20) : null,
      p_amount: amount,
    })
    if (error) throw new HttpError(400, plain(error.message))

    const site = Deno.env.get('SITE_URL') ?? 'https://zinmatt.aflix.co.in'
    const url = `${site}/pay?o=${link.link_id}`
    const made = await cashfree('/orders', {
      order_id: link.link_id,
      order_amount: Number(link.amount),
      order_currency: 'INR',
      customer_details: { customer_id: link.link_id, customer_name: link.payer_name, customer_phone: link.payer_phone },
      order_meta: { notify_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/cashfree-webhook`, return_url: url },
      order_expiry_time: new Date(link.expires_at).toISOString(),
    })
    if (!made.ok || !made.data?.payment_session_id) {
      await service.rpc('gateway_link_state', { p_link_id: link.link_id, p_status: 'failed' })
      throw new HttpError(502, `Cashfree did not make the link: ${made.data?.message ?? 'no answer'}`)
    }
    await service.rpc('gateway_link_state', { p_link_id: link.link_id, p_status: 'active', p_url: url })
    return json({ linkId: link.link_id, url, expiresAt: link.expires_at })
  }),
)
