import { useSessionStore } from '@/store/sessionStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import type { OrgRole } from '@/services/auth/sessionService'

export interface OrgScope {
  /** The real role from the server (never the collapsed associate/admin shell role). */
  role: OrgRole
  orgUnitId: string | null
  isAdmin: boolean
  isMainFranchise: boolean
  isSubFranchise: boolean
  /** What to show in the header/scope indicator. */
  scopeLabel: string
}

const DEMO_SCOPE: OrgScope = {
  role: 'admin',
  orgUnitId: null,
  isAdmin: true,
  isMainFranchise: false,
  isSubFranchise: false,
  scopeLabel: 'Global Organization',
}

/** The signed-in user's real position in the Admin -> Main Franchise -> Sub
 * Franchise -> Associate hierarchy. Reads session state directly (never
 * authStore.role, which is deliberately collapsed to just associate/admin
 * for portal-shell selection -- see src/store/authStore.ts) so nav gating
 * and the scope indicator reflect who the user actually is. */
export function useOrgScope(): OrgScope {
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured || !access?.role) return DEMO_SCOPE

  const role = access.role
  const isAdmin = role === 'admin' || role === 'super_admin'
  const isMainFranchise = role === 'franchise'
  const isSubFranchise = role === 'sub_franchise'

  return {
    role,
    orgUnitId: access.orgUnitId,
    isAdmin,
    isMainFranchise,
    isSubFranchise,
    scopeLabel: isAdmin ? 'Global Organization' : isMainFranchise ? 'Main Franchise' : isSubFranchise ? 'Sub-Franchise' : 'My Workspace',
  }
}
