import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import { HttpError } from '../../utils/response.ts'

export interface CallerAccess {
  userId: string
  organizationId: string
  orgUnitId: string | null
  role: string
}

/** Verifies the caller's own session AND that get_current_access() (the same
 * server-side source of truth the whole app uses) grants them `permission`.
 * Never trusts anything the client says about its own role. */
export async function requireCallerPermission(
  userClient: SupabaseClient<Database>,
  permission: string | string[],
): Promise<CallerAccess> {
  const { data: auth } = await userClient.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')

  const { data, error } = await userClient.rpc('get_current_access')
  if (error || !data) throw new HttpError(403, 'Could not verify your access')

  const row = data as {
    user_id: string
    status: string | null
    organization_id: string | null
    org_unit_id: string | null
    role: string | null
    permissions: string[] | null
  }
  if (row.status !== 'active' || !row.organization_id || !row.role) {
    throw new HttpError(403, 'Your account has no active workspace membership')
  }
  // any one of the listed permissions is enough
  if (!(Array.isArray(permission) ? permission : [permission]).some((p) => (row.permissions ?? []).includes(p))) {
    throw new HttpError(403, 'Only an admin can do this')
  }
  return { userId: row.user_id, organizationId: row.organization_id, orgUnitId: row.org_unit_id, role: row.role }
}

// No look-alike characters (0/O, 1/l/I) -- these get read out over a phone call.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

export function generatePassword(length = 12): string {
  const limit = 256 - (256 % ALPHABET.length) // rejection sampling: no modulo bias
  let out = ''
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
    for (const b of bytes) {
      if (b < limit && out.length < length) out += ALPHABET[b % ALPHABET.length]
    }
  }
  return out
}
