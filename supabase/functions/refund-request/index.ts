// POST /refund-request -> the public side of the refund link: look it up, or send
// the request with bank details. No login; the long random token is the key,
// and the database functions do all the checking. Deploy with --no-verify-jwt.
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { HttpError, json, withErrorHandling } from '../_shared/utils/response.ts'
import { createServiceClient } from '../_shared/utils/supabaseClient.ts'

const plain = (message: string) => {
  const text = message.replace(/^[A-Z][A-Z0-9_]{3,}:\s*/, '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

Deno.serve(
  withErrorHandling(async (req) => {
    const preflight = handleCorsPreflight(req)
    if (preflight) return preflight
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    const fields = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const token = String(fields.token ?? '')
    if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(404, 'This link is not valid. Ask for a new one.')
    // deno-lint-ignore no-explicit-any
    const db = createServiceClient() as any

    if (fields.action === 'submit') {
      const text = (key: string) => String(fields[key] ?? '').slice(0, 500)
      const amount = Number(fields.amount)
      if (!Number.isFinite(amount)) throw new HttpError(400, 'Enter the amount.')
      const { error } = await db.rpc('refund_link_submit', {
        p_token: token, p_student_course_id: text('courseId'), p_amount: amount, p_reason: text('reason'),
        p_name: text('name'), p_phone: text('phone'), p_holder: text('holder'), p_account: text('account'),
        p_ifsc: text('ifsc'), p_bank: text('bank'), p_upi: text('upi') || null,
      })
      if (error) throw new HttpError(400, plain(error.message))
    }

    const { data, error } = await db.rpc('refund_link_lookup', { p_token: token })
    if (error) throw new HttpError(404, plain(error.message))
    return json(data)
  }),
)
