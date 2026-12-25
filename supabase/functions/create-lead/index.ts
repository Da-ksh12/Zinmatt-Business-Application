import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { createLeadSchema } from '../_shared/validators/leads.ts'
import { createLead } from '../_shared/services/leads/createLead.ts'

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const body = await req.json().catch(() => null)
  const parsed = createLeadSchema.safeParse(body)
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))

  const client = createUserClient(req)
  const { data: auth } = await client.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')

  const result = await createLead(client, parsed.data)
  // 409, not 201/400: a duplicate is neither "created" nor a validation
  // error -- the caller (e.g. the import preview flow) needs to tell it
  // apart from both and decide whether to retry with force=true.
  return json(result, result.duplicate ? 409 : 201)
}))
