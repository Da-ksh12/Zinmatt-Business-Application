import { useAuthStore } from '@/store/authStore'
import { useSessionStore } from '@/store/sessionStore'
import { PORTAL_BY_ROLE } from '@/lib/portal'

/** The portal the signed-in user lives in, so shared list/profile components
 * link to the right place. Uses the real org role when known (finance and
 * franchise roles each have their own correct base), falling back to the
 * legacy admin/associate split only before the session resolves. */
export function useBasePath(): '/app' | '/admin' | '/finance' | '/tools' {
  const orgRole = useSessionStore((s) => s.access?.role)
  const storeRole = useAuthStore((s) => s.role)
  if (orgRole && orgRole in PORTAL_BY_ROLE) return PORTAL_BY_ROLE[orgRole as keyof typeof PORTAL_BY_ROLE]
  return storeRole === 'admin' ? '/admin' : '/app'
}
