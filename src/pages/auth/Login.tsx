import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, Moon, Sun } from 'lucide-react'
import { useSeo } from '@/hooks/useSeo'
import { useAuthStore } from '@/store/authStore'
import { useThemeStore } from '@/store/themeStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { portalForRole } from '@/lib/portal'
import { signInWithPassword, signOut } from '@/services/auth/sessionService'
import { useSessionStore } from '@/store/sessionStore'
import { Logo } from '@/components/ui/Logo'
import { Button } from '@/components/ui/Button'
import { errorMessage } from '@/lib/errors'

const fieldClass =
  'h-12 w-full rounded-xl border border-border-strong bg-surface px-4 text-[15px] text-fg placeholder:text-fg-subtle transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

/** The only public page: sign in, then straight to the dashboard. */
export function LoginPage() {
  useSeo({ title: 'Sign in', description: 'Sign in to your Zinmatt workspace.', path: '/login' })
  const setRole = useAuthStore((s) => s.setRole)
  const theme = useThemeStore((s) => s.theme)
  const toggleTheme = useThemeStore((s) => s.toggleTheme)
  const navigate = useNavigate()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function enter(role: 'associate' | 'admin') {
    setRole(role)
    navigate(role === 'admin' ? '/admin' : '/app', { replace: true })
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()

    // No Supabase project configured (no .env.local): demo mode only.
    if (!isSupabaseConfigured) {
      enter('associate')
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      await signInWithPassword(email.trim(), password)
      // Resolve the session into the app-wide stores BEFORE navigating, so
      // the guarded routes already see the authenticated user.
      await useSessionStore.getState().resolveNow()
      const access = useSessionStore.getState().access
      if (!access || !access.role) {
        // Never leave a half-valid session behind: sign back out.
        await signOut().catch(() => {})
        setError('This account has no active workspace membership. Contact your admin.')
        return
      }
      if (access.status !== 'active') {
        await signOut().catch(() => {})
        setError(`This account is ${access.status} and cannot access the application.`)
        return
      }
      navigate(portalForRole(access.role), { replace: true })
    } catch (err) {
      setError(errorMessage(err) ?? 'Could not sign in.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-bg lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel: intentionally dark in both themes. */}
      <div className="relative hidden overflow-hidden bg-[#0b0b0d] px-16 py-14 lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -left-32 -top-32 size-[520px] rounded-full bg-[#ea4a0e]/25 blur-[120px]" />
        <div className="pointer-events-none absolute -bottom-40 right-[-120px] size-[460px] rounded-full bg-[#ea4a0e]/10 blur-[120px]" />
        <div className="relative z-10 flex items-center gap-2.5">
          <Logo size={30} />
          <span className="text-xl font-bold tracking-tight text-white">ZINMATT</span>
        </div>
        <div className="relative z-10">
          <h1 className="max-w-md text-[42px] font-bold leading-[1.08] tracking-tight text-white">
            Turn leads into students.
            <span className="block text-white/55">Turn conversations into growth.</span>
          </h1>
          <p className="mt-6 max-w-sm text-[15px] leading-relaxed text-white/60">
            One workspace for your leads, calls, webinars, follow-ups and payments.
          </p>
        </div>
        <p className="relative z-10 text-sm text-white/45">Zinmatt Business Application</p>
      </div>

      <div className="relative flex items-center justify-center px-6 py-16">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="absolute right-5 top-5 flex size-10 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg"
        >
          {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
        </button>

        <div className="w-full max-w-[400px]">
          <div className="mb-10 flex items-center gap-2.5 lg:hidden">
            <Logo size={28} />
            <span className="text-lg font-bold tracking-tight text-fg">ZINMATT</span>
          </div>

          <h2 className="text-3xl font-bold tracking-tight text-fg">Welcome back</h2>
          <p className="mt-2 text-sm text-fg-muted">Sign in to your workspace.</p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="email" className="text-sm font-medium text-fg">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required={isSupabaseConfigured}
                autoComplete="username"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className={fieldClass}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="password" className="text-sm font-medium text-fg">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required={isSupabaseConfigured}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className={`${fieldClass} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-fg-subtle transition-colors hover:bg-surface-muted hover:text-fg"
                >
                  {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-danger/25 bg-danger-tint px-3.5 py-2.5 text-sm text-danger-strong">
                {error}
              </p>
            )}

            <Button type="submit" size="lg" className="w-full" loading={submitting}>
              {submitting ? 'Signing in…' : 'Sign in'}
              {!submitting && <ArrowRight className="size-4" />}
            </Button>
          </form>

          {isSupabaseConfigured && <p className="mt-6 text-center text-sm text-fg-subtle">Forgot your password? Ask your admin to reset it.</p>}

          {/* Demo mode only (no Supabase configured). Never rendered in a real
              deployment -- it would let anyone into either portal. */}
          {!isSupabaseConfigured && (
            <div className="mt-7 space-y-2.5 border-t border-border pt-6">
              <p className="text-center text-xs font-medium text-fg-subtle">Demo workspace — no real credentials required</p>
              <Button type="button" variant="outline" className="w-full" onClick={() => enter('associate')}>
                Continue as Associate
              </Button>
              <Button type="button" variant="outline" className="w-full" onClick={() => enter('admin')}>
                Continue as Admin
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
