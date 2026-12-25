// POST /update-user-credentials -> admin-only: changes an existing user's
// login email and/or password via the real GoTrue Admin API (never a raw
// SQL update on auth.users, which would desync auth.identities). Same
// posture as create-associate/reset-associate-password: the new password
// is returned exactly once, never stored anywhere recoverable.

import { z } from 'npm:zod@3.23.8'
import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission } from '../_shared/services/associates/credentials.ts'

const schema = z.object({
  user_id: z.string().uuid(),
  email: z.string().trim().email().max(254).optional(),
  password: z.string().min(8).max(72).optional(),
})

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
  const input = parsed.data
  if (!input.email && !input.password) throw new HttpError(400, 'Provide an email and/or a password to update')

  const userClient = createUserClient(req)
  const caller = await requireCallerPermission(userClient, 'org_units.manage')

  const service = createServiceClient()

  const { data: member } = await service
    .from('organization_members')
    .select('user_id')
    .eq('user_id', input.user_id)
    .eq('organization_id', caller.organizationId)
    .maybeSingle()
  if (!member) throw new HttpError(404, 'User not found in your organization')

  const updates: Record<string, unknown> = {}
  if (input.email) {
    updates.email = input.email.toLowerCase()
    updates.email_confirm = true
  }
  if (input.password) updates.password = input.password

  const { error: updateError } = await service.auth.admin.updateUserById(input.user_id, updates)
  if (updateError) {
    const msg = updateError.message ?? 'Failed to update credentials'
    if (/already|registered|exists/i.test(msg)) throw new HttpError(409, 'An account with this email already exists')
    throw new HttpError(400, msg)
  }

  if (input.email) {
    await service.from('profiles').update({ email: input.email.toLowerCase() }).eq('id', input.user_id)
  }

  await service.from('audit_logs').insert({
    organization_id: caller.organizationId,
    actor_id: caller.userId,
    action: 'USER_CREDENTIALS_UPDATED',
    table_name: 'organization_members',
    record_id: input.user_id,
    new_values: { email_changed: Boolean(input.email), password_changed: Boolean(input.password) },
  })

  return json({ ok: true, user_id: input.user_id, email: input.email ?? null, password: input.password ?? null })
}))
