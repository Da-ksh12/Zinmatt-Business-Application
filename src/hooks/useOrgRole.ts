import { useSessionStore } from '@/store/sessionStore'

/** The signed-in user's real organization role (finance, franchise, tools
 * department, ...). The auth store only models 'admin' | 'associate' for
 * legacy portal logic, so role-based list UI must read it from here. */
export function useOrgRole(): string {
  return useSessionStore((s) => s.access?.role ?? '')
}
