// POST /cashfree-webhook -> Cashfree's notice that something happened to a link.
// Deploy with --no-verify-jwt. The signature is checked, and even then only the
// order id is used: what was paid is asked from Cashfree itself.

import { createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { syncCashfreeLink } from '../_shared/services/cashfree.ts'

async function signatureOk(timestamp: string, raw: string, signature: string): Promise<boolean> {
  const secret = Deno.env.get('CASHFREE_SECRET_KEY')
  if (!secret || !timestamp || !signature) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + raw)))
  const expected = btoa(String.fromCharCode(...mac))
  if (expected.length !== signature.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  return diff === 0
}

Deno.serve(
  withErrorHandling(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    const raw = await req.text()
    if (!(await signatureOk(req.headers.get('x-webhook-timestamp') ?? '', raw, req.headers.get('x-webhook-signature') ?? ''))) {
      throw new HttpError(401, 'Bad signature')
    }
    const body = JSON.parse(raw || '{}')
    const linkId = String(body?.data?.order?.order_id ?? '')
    // Other Cashfree events on the account, and links made elsewhere, are not ours.
    if (!linkId.startsWith('zm_')) return json({ ignored: true })
    // deno-lint-ignore no-explicit-any
    const db = createServiceClient() as any
    const { data: link } = await db.from('gateway_links').select('link_id').eq('link_id', linkId).maybeSingle()
    if (!link) return json({ ignored: true })
    return json(await syncCashfreeLink(db, linkId))
  }),
)
