import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { useOrgScope } from '@/hooks/useOrgScope'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'

/**
 * Route-level guard for the handful of pages that are genuinely
 * organization-wide admin configuration (Main Franchises directory, Course
 * catalog, Payment Links, Message Templates) -- reachable by anyone who
 * passes RequireAdmin (admin.view: admin/super_admin/franchise/
 * sub_franchise), but only actionable by admin/super_admin.
 *
 * Role-based (useOrgScope), not a specific permission key -- these five
 * screens don't share one business capability, they share one audience:
 * exactly admin/super_admin. Already hidden from franchise/sub_franchise in
 * the sidebar (src/config/nav.ts); this is the same rule enforced against
 * someone typing the URL directly -- a clear "not available" page instead
 * of a shell with dead or failing buttons.
 */
export function RequireAdminOnly({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status)
  const scope = useOrgScope()

  if (!isSupabaseConfigured) return <>{children}</>
  if (status === 'loading') return null
  if (status === 'unauthenticated') return <Navigate to="/login" replace />
  if (!scope.isAdmin) {
    return (
      <>
        <Header title="Not available" />
        <PageContainer>
          <EmptyState
            icon={ShieldAlert}
            title="This is an organization-wide admin screen"
            description="Ask your admin if you need something here — franchises and sub-franchises manage their own team from Associates instead."
          />
        </PageContainer>
      </>
    )
  }

  return <>{children}</>
}
