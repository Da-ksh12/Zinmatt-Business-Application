import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { hasPermission } from '@/services/auth/permissions'

/** Route-level guard for /tools/* -- same shape as RequireAdmin/RequireFinance,
 * checking the server-verified `tools.view` permission. */
export function RequireToolsDepartment({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status)
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured) return <>{children}</>
  if (status === 'loading') return null
  if (status === 'unauthenticated') return <Navigate to="/login" replace />
  if (!access || !hasPermission(access.permissions, 'tools.view')) return <Navigate to="/app" replace />

  return <>{children}</>
}
