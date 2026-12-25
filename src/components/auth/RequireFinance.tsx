import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { hasPermission } from '@/services/auth/permissions'

/** Route-level guard for the whole /finance/* tree -- same shape as
 * RequireAdmin, checking the server-verified `finance.view` permission
 * (admin/super_admin also have it via migration 0110's blanket grant, so an
 * admin can still open the Finance panel; a plain associate/franchise/
 * sub_franchise cannot). */
export function RequireFinance({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status)
  const access = useSessionStore((s) => s.access)

  if (!isSupabaseConfigured) return <>{children}</>
  if (status === 'loading') return null
  if (status === 'unauthenticated') return <Navigate to="/login" replace />
  if (!access || !hasPermission(access.permissions, 'finance.view')) return <Navigate to="/app" replace />

  return <>{children}</>
}
