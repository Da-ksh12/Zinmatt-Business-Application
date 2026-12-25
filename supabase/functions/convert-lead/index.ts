import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { convertLeadSchema } from '../_shared/validators/leads.ts'
import { convertLead } from '../_shared/services/leads/convertLead.ts'

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const body = await req.json().catch(() => null)
  const parsed = convertLeadSchema.safeParse(body)
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))

  const client = createUserClient(req)
  const student = await convertLead(client, parsed.data)
  return json({ student })
}))
