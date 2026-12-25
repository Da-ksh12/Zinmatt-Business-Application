import { KycUploadPage } from '@/pages/public/KycUpload'
import { RefundRequestPage } from '@/pages/public/RefundRequest'
import { PayPage } from '@/pages/public/Pay'
import { JoinPage } from '@/pages/public/Join'
import { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { LoginPage } from '@/pages/auth/Login'
import { ResetPasswordPage } from '@/pages/auth/ResetPassword'
import { Toaster } from '@/components/ui/Toaster'
import { useNativeShell } from '@/native/useNativeShell'
import { useThemeStore } from '@/store/themeStore'
import { useSessionStore } from '@/store/sessionStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { portalForRole } from '@/lib/portal'
import { RequireAuth } from '@/components/auth/RequireAuth'
import { RequireAdmin } from '@/components/auth/RequireAdmin'
import { RequireFinance } from '@/components/auth/RequireFinance'
import { RequireToolsDepartment } from '@/components/auth/RequireToolsDepartment'

const AssociatePortalRoutes = lazy(() => import('@/routes/AssociatePortalRoutes'))
const AdminPortalRoutes = lazy(() => import('@/routes/AdminPortalRoutes'))
const FinancePortalRoutes = lazy(() => import('@/routes/FinancePortalRoutes'))
const ToolsDepartmentPortalRoutes = lazy(() => import('@/routes/ToolsDepartmentPortalRoutes'))

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
      <Toaster />
    </BrowserRouter>
  )
}

function PortalFallback() {
  return <div className="min-h-screen bg-bg" />
}

/** Where a signed-in user belongs (their own dashboard), or null. */
function useHomePortal(): { loading: boolean; portal: '/app' | '/admin' | '/finance' | '/tools' | null } {
  const status = useSessionStore((s) => s.status)
  const access = useSessionStore((s) => s.access)
  if (!isSupabaseConfigured) return { loading: false, portal: null }
  if (status === 'loading') return { loading: true, portal: null }
  if (status === 'authenticated' && access?.role && access.status === 'active') return { loading: false, portal: portalForRole(access.role) }
  return { loading: false, portal: null }
}

/** "/" and any unknown URL: straight to the sign-in page, or to the
 * dashboard if already signed in. There is no public website. */
function EntryRedirect() {
  const { loading, portal } = useHomePortal()
  if (loading) return <PortalFallback />
  return <Navigate to={portal ?? '/login'} replace />
}

function LoginGate() {
  const { loading, portal } = useHomePortal()
  if (loading) return <PortalFallback />
  if (portal) return <Navigate to={portal} replace />
  return <LoginPage />
}

function AppRoutes() {
  const theme = useThemeStore((s) => s.theme)
  useNativeShell(theme)

  // A no-op whenever Supabase isn't configured (see src/lib/supabaseClient.ts)
  // -- starts the real session listener once, up front, so RequireAuth and
  // the login page's real-auth path have a resolved session by the time
  // either one needs it.
  const initSession = useSessionStore((s) => s.init)
  useEffect(() => initSession(), [initSession])

  // authStore.role / currentAssociateId are synced from the real,
  // server-verified session inside sessionStore (synchronously, before it
  // ever reports "authenticated") -- not here, and never via setRole(),
  // which would reset currentAssociateId to a fake demo id.

  return (
    <Routes>
      <Route path="/" element={<EntryRedirect />} />
      <Route path="/login" element={<LoginGate />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      {/* For students, who have no account: the link's token is the key. */}
      <Route path="/kyc-upload" element={<KycUploadPage />} />
      <Route path="/refund-request" element={<RefundRequestPage />} />
      <Route path="/pay" element={<PayPage />} />
      <Route path="/join" element={<JoinPage />} />

      <Route
        path="/app/*"
        element={
          <RequireAuth>
            <Suspense fallback={<PortalFallback />}>
              <AssociatePortalRoutes />
            </Suspense>
          </RequireAuth>
        }
      />

      <Route
        path="/admin/*"
        element={
          <RequireAuth>
            <RequireAdmin>
              <Suspense fallback={<PortalFallback />}>
                <AdminPortalRoutes />
              </Suspense>
            </RequireAdmin>
          </RequireAuth>
        }
      />

      <Route
        path="/finance/*"
        element={
          <RequireAuth>
            <RequireFinance>
              <Suspense fallback={<PortalFallback />}>
                <FinancePortalRoutes />
              </Suspense>
            </RequireFinance>
          </RequireAuth>
        }
      />

      <Route
        path="/tools/*"
        element={
          <RequireAuth>
            <RequireToolsDepartment>
              <Suspense fallback={<PortalFallback />}>
                <ToolsDepartmentPortalRoutes />
              </Suspense>
            </RequireToolsDepartment>
          </RequireAuth>
        }
      />

      <Route path="*" element={<EntryRedirect />} />
    </Routes>
  )
}
