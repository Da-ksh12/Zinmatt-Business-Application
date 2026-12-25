// POST /invite-user -> creates an `invitations` row (scoped to the caller's
// org/org_unit, same authorization rules as public.create_invitation) and a
// real Supabase Auth user via auth.admin.inviteUserByEmail. Requires the
// caller to be admin+, or franchise/sub_franchise inviting within their own
// subtree -- enforced inside the RPC, not just here.

import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { inviteUserSchema } from '../_shared/validators/invitations.ts'
import { inviteUser } from '../_shared/services/invitations/inviteUser.ts'

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const body = await req.json().catch(() => null)
  const parsed = inviteUserSchema.safeParse(body)
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))

  const userClient = createUserClient(req)
  const { data: auth } = await userClient.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')

  const result = await inviteUser(userClient, createServiceClient(), parsed.data)
  return json({ ok: true, ...result }, 201)
}))
