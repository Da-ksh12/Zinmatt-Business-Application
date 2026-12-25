// POST /create-finance-user -> admin creates a Finance operator login. Same
// posture as create-associate/create-franchise-owner: admin-set (or
// generated) password, no email invite, returned exactly once. Finance is
// NOT org-unit-scoped (unlike franchise/sub_franchise) -- it's a flat
// operational role with organization-wide financial reach via its own
// finance.* permission grants (migration 0110), so org_unit_id is left null.

import { z } from 'npm:zod@3.23.8'
import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission, generatePassword } from '../_shared/services/associates/credentials.ts'

const schema = z.object({
  full_name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional(),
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
  // Admin-only, same gate create-franchise-owner/create-sub-franchise-owner
  // use for creating any org-structure login.
  const caller = await requireCallerPermission(userClient, 'org_units.manage')

  const service = createServiceClient()
  const email = input.email.toLowerCase()
  const password = input.password ?? generatePassword()

  const { data: created, error: createError } = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: input.full_name, phone: input.phone ?? null },
  })
  if (createError || !created?.user) {
    const msg = createError?.message ?? 'Failed to create the account'
    if (/already|registered|exists/i.test(msg)) throw new HttpError(409, 'An account with this email already exists')
    throw new HttpError(400, msg)
  }
  const newUserId = created.user.id

  const { error: profileError } = await service
    .from('profiles')
    .update({ status: 'active', phone: input.phone ?? null, full_name: input.full_name })
    .eq('id', newUserId)

  const { error: memberError } = await service.from('organization_members').insert({
    user_id: newUserId,
    organization_id: caller.organizationId,
    org_unit_id: null,
    role: 'finance',
    is_active: true,
  })

  if (profileError || memberError) {
    await service.auth.admin.deleteUser(newUserId).catch(() => {})
    console.error('create-finance-user: rolled back', profileError?.message, memberError?.message)
    throw new HttpError(500, 'Could not finish creating the finance account; nothing was saved')
  }

  await service.from('audit_logs').insert({
    organization_id: caller.organizationId,
    actor_id: caller.userId,
    action: 'FINANCE_USER_CREATED',
    table_name: 'organization_members',
    record_id: newUserId,
    new_values: { email, role: 'finance' },
  })

  return json({ ok: true, user_id: newUserId, email, password }, 201)
}))
