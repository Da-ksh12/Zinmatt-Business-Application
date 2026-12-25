// Shared body for create-franchise-owner / create-sub-franchise-owner: an
// admin creates a real login for whoever runs a Main Franchise or Sub
// Franchise -- same posture as create-associate (admin-set password, no
// email invite, no recoverable copy kept anywhere).

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import { createServiceClient } from '../../utils/supabaseClient.ts'
import { HttpError } from '../../utils/response.ts'
import { requireCallerPermission, generatePassword } from '../associates/credentials.ts'

export interface CreateOwnerInput {
  full_name: string
  email: string
  phone?: string
  password?: string
  org_unit_id: string
}

export async function createOrgUnitOwner(
  userClient: SupabaseClient<Database>,
  input: CreateOwnerInput,
  targetRole: 'franchise' | 'sub_franchise',
) {
  const caller = await requireCallerPermission(userClient, 'org_units.manage')
  const service = createServiceClient()

  const { data: unit, error: unitError } = await service
    .from('org_units')
    .select('id, node_type, organization_id')
    .eq('id', input.org_unit_id)
    .eq('organization_id', caller.organizationId)
    .maybeSingle()
  if (unitError || !unit) throw new HttpError(404, 'Org unit not found in your organization')
  if (unit.node_type !== targetRole) {
    throw new HttpError(400, `That org unit is a ${unit.node_type}, not a ${targetRole === 'franchise' ? 'Main Franchise' : 'Sub Franchise'}`)
  }

  const { data: existingOwner } = await service
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', caller.organizationId)
    .eq('org_unit_id', input.org_unit_id)
    .eq('role', targetRole)
    .eq('is_active', true)
    .maybeSingle()
  if (existingOwner) throw new HttpError(409, 'This unit already has an active owner login')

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
    org_unit_id: input.org_unit_id,
    role: targetRole,
    is_active: true,
  })

  const profileTable = targetRole === 'franchise' ? 'franchise_profiles' : 'sub_franchise_profiles'
  const { error: ownerError } = await service.from(profileTable).update({ owner_user_id: newUserId }).eq('org_unit_id', input.org_unit_id)

  if (profileError || memberError || ownerError) {
    await service.auth.admin.deleteUser(newUserId).catch(() => {})
    console.error('createOrgUnitOwner: rolled back', profileError?.message, memberError?.message, ownerError?.message)
    throw new HttpError(500, 'Could not finish creating the owner account; nothing was saved')
  }

  await service.from('audit_logs').insert({
    organization_id: caller.organizationId,
    actor_id: caller.userId,
    action: targetRole === 'franchise' ? 'MAIN_FRANCHISE_OWNER_CREATED' : 'SUB_FRANCHISE_OWNER_CREATED',
    table_name: 'organization_members',
    record_id: newUserId,
    new_values: { email, role: targetRole, org_unit_id: input.org_unit_id },
  })

  return { ok: true, user_id: newUserId, email, password }
}
