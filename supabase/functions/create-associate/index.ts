// POST /create-associate -> an admin creates an associate account directly:
// a real Supabase Auth user with an admin-chosen (or generated) password, the
// ASSOCIATE membership, and an audit row. No email is sent, so no SMTP is
// needed -- the admin hands the credentials to the associate themselves.
// The password is returned exactly once in this response and is never stored
// anywhere in our own tables (Supabase Auth only keeps a bcrypt hash).

import { z } from 'npm:zod@3.23.8'
import { createUserClient, createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { requireCallerPermission, generatePassword } from '../_shared/services/associates/credentials.ts'

const schema = z.object({
  full_name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).refine((v) => v.replace(/\D/g, '').length >= 10, 'Enter a mobile number of at least 10 digits'),
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Enter a valid PAN card number (example: ABCDE1234F)'),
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
  const caller = await requireCallerPermission(userClient, 'associates.create')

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

  // The auth.users insert already fired app.handle_new_auth_user() -> profiles row.
  const { error: profileError } = await service
    .from('profiles')
    .update({ status: 'active', phone: input.phone ?? null, full_name: input.full_name })
    .eq('id', newUserId)

  const { error: memberError } = await service.from('organization_members').insert({
    user_id: newUserId,
    organization_id: caller.organizationId,
    org_unit_id: caller.orgUnitId,
    role: 'associate',
    is_active: true,
  })

  // the PAN decides the TDS rate, so it is kept from the first day
  const { error: panError } = memberError
    ? { error: null }
    : // deno-lint-ignore no-explicit-any
      await (service as any).from('associate_bank_accounts').upsert({ user_id: newUserId, organization_id: caller.organizationId, pan: input.pan, updated_by: caller.userId })

  if (profileError || memberError || panError) {
    // Never leave a half-created account (auth user without a membership).
    await service.auth.admin.deleteUser(newUserId).catch(() => {})
    console.error('create-associate: rolled back', profileError?.message, memberError?.message, panError?.message)
    throw new HttpError(500, 'Could not finish creating the associate; nothing was saved')
  }

  await service.from('audit_logs').insert({
    organization_id: caller.organizationId,
    actor_id: caller.userId,
    action: 'ASSOCIATE_CREATED',
    table_name: 'organization_members',
    record_id: newUserId,
    new_values: { email, role: 'associate' },
  })

  return json({ ok: true, user_id: newUserId, email, password }, 201)
}))
