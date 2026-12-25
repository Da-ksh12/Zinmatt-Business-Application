import { publicOrigin } from '@/lib/publicOrigin'
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { useSeo } from '@/hooks/useSeo'
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient'
import { requestPasswordReset, updatePassword } from '@/services/auth/sessionService'
import { useUiStore } from '@/store/uiStore'
import { Logo } from '@/components/ui/Logo'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { errorMessage } from '@/lib/errors'

/**
 * Two stages in one page, distinguished by Supabase's own auth event rather
 * than a route param: 'request' (enter your email, get a link) is the
 * default; Supabase fires PASSWORD_RECOVERY the moment it detects a valid
 * recovery link in the URL (supabase-js parses that automatically on load),
 * which flips this into 'set-new'.
 */
const isLocalSupabase = /^https?:\/\/(127\.0\.0\.1|localhost)/.test(import.meta.env.VITE_SUPABASE_URL ?? '')

export function ResetPasswordPage() {
  useSeo({ title: 'Reset password', description: 'Reset your Zinmatt Business account password.', path: '/reset-password' })
  const addToast = useUiStore((s) => s.addToast)

  const [mode, setMode] = useState<'request' | 'set-new'>('request')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setMode('set-new')
    })
    return () => data.subscription.unsubscribe()
  }, [])

  async function handleRequest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSubmitting(true)
    try {
      await requestPasswordReset(email, `${publicOrigin()}/reset-password`)
      setSent(true)
    } catch (err) {
      addToast({ title: 'Could not send reset link', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSetNew(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (password.length < 8) {
      addToast({ title: 'Password too short', description: 'Use at least 8 characters.', variant: 'danger' })
      return
    }
    if (password !== confirmPassword) {
      addToast({ title: 'Passwords do not match', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      await updatePassword(password)
      setDone(true)
    } catch (err) {
      addToast({ title: 'Could not update password', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-6 py-24">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <Logo size={28} />
          <span className="text-lg font-bold tracking-tight text-fg">ZINMATT</span>
        </div>

        {!isSupabaseConfigured && (
          <p className="mb-6 rounded-xl border border-border bg-surface-muted p-4 text-sm text-fg-muted">
            No Supabase project is configured for this environment yet, so password reset can&apos;t run here — see docs/authentication.md.
          </p>
        )}

        {mode === 'request' && !sent && (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-fg">Reset your password</h1>
            <p className="mt-2 text-sm text-fg-muted">Enter the email on your account and we&apos;ll send a reset link.</p>
            <form onSubmit={handleRequest} className="mt-8 space-y-4">
              <Input
                label="Email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@zinmatt.com"
                disabled={!isSupabaseConfigured}
              />
              <Button type="submit" className="w-full" loading={submitting} disabled={!isSupabaseConfigured}>
                Send reset link
              </Button>
            </form>
          </>
        )}

        {mode === 'request' && sent && (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-fg">Check your email</h1>
            <p className="mt-2 text-sm text-fg-muted">
              If an account exists for {email}, a reset link is on its way.
              {isLocalSupabase && ' Locally, check Inbucket at http://127.0.0.1:54324.'}
            </p>
          </>
        )}

        {mode === 'set-new' && !done && (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-fg">Choose a new password</h1>
            <form onSubmit={handleSetNew} className="mt-8 space-y-4">
              <Input
                label="New password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              <Input
                label="Confirm password"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
              />
              <Button type="submit" className="w-full" loading={submitting}>
                Update password
              </Button>
            </form>
          </>
        )}

        {mode === 'set-new' && done && (
          <>
            <h1 className="text-2xl font-bold tracking-tight text-fg">Password updated</h1>
            <p className="mt-2 text-sm text-fg-muted">You can now sign in with your new password.</p>
            <Link to="/login" className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              Back to login <ArrowUpRight className="size-4" />
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
