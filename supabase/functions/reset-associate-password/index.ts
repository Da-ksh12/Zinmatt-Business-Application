// POST /reset-associate-password -> an admin sets a new password for one of
// their organization's associates and gets it back once to hand over. There
// is deliberately no "view current password" -- Supabase Auth only stores a
// one-way hash, and we never keep a recoverable copy anywhere.

import { z } from 'npm:zod@3.23.8'
import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission, generatePassword } from '../_shared/services/associates/credentials.ts'

const schema = z.object({
  user_id: z.string().uuid(),
  password: z.string().min(8).max(72).optional(),
})

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
  const input = parsed.data

  const userClient = createUserClient(req)
  const caller = await requireCallerPermission(userClient, 'associates.update')

  const service = createServiceClient()

  // Only associates of the caller's own organization -- never another org's
  // user, and never an admin/franchise account.
  const { data: member } = await service
    .from('organization_members')
    .select('role')
    .eq('user_id', input.user_id)
    .eq('organization_id', caller.organizationId)
    .maybeSingle()
  if (!member) throw new HttpError(404, 'Associate not found in your organization')
  if (member.role !== 'associate') throw new HttpError(403, 'Passwords can only be reset for associate accounts')

  const password = input.password ?? generatePassword()
  const { error: updateError } = await service.auth.admin.updateUserById(input.user_id, { password })
  if (updateError) throw new HttpError(400, updateError.message)

  const { data: profile } = await service.from('profiles').select('email').eq('id', input.user_id).maybeSingle()

  await service.from('audit_logs').insert({
    organization_id: caller.organizationId,
    actor_id: caller.userId,
    action: 'ASSOCIATE_PASSWORD_RESET',
    table_name: 'organization_members',
    record_id: input.user_id,
    new_values: {},
  })

  return json({ ok: true, user_id: input.user_id, email: profile?.email ?? null, password })
}))
