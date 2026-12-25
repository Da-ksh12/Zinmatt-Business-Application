import { useEffect, useState } from 'react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { AvatarUploader } from '@/components/domain/AvatarUploader'
import { BusinessSettings } from '@/components/domain/BusinessSettings'
import { HomeSettings } from '@/components/domain/home/HomeSettings'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useCurrentUser } from '@/store/authStore'
import { useThemeStore } from '@/store/themeStore'
import { useUiStore } from '@/store/uiStore'
import { cn } from '@/lib/utils'
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { errorMessage } from '@/lib/errors'

const THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const

export function AdminSettings() {
  const user = useCurrentUser()
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const addToast = useUiStore((s) => s.addToast)
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [commissionRate, setCommissionRate] = useState('6')
  const [autoDeactivateDays, setAutoDeactivateDays] = useState('21')
  const [saving, setSaving] = useState(false)
  const orgRole = useOrgRole()

  async function handleSaveProfile() {
    if (!isSupabaseConfigured || !supabase) {
      addToast({ title: 'Demo workspace', description: 'Profile changes are not saved in demo mode.', variant: 'default' })
      return
    }
    if (!name.trim()) {
      addToast({ title: 'Name is required', variant: 'danger' })
      return
    }
    setSaving(true)
    try {
      const { error } = await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', user.id)
      if (error) throw error
      await useSessionStore.getState().resolveNow()
      addToast({ title: 'Profile updated', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not save profile', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  // The admin identity can change right after mount (AdminLayout syncs the
  // demo role a tick after first render) — keep the form in step with it.
  useEffect(() => {
    setName(user.name)
    setEmail(user.email)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id])

  return (
    <>
      <Header title="Settings" subtitle="Workspace configuration" />
      <PageContainer className="max-w-2xl space-y-5">
        <Card>
          <CardHeader title="Admin Profile" />
          <CardContent className="space-y-4">
            <AvatarUploader />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Input label="Email (login)" value={email} disabled={isSupabaseConfigured} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="flex justify-end">
              <Button onClick={handleSaveProfile} loading={saving}>Save Changes</Button>
            </div>
          </CardContent>
        </Card>

        {isSupabaseConfigured && (orgRole === 'admin' || orgRole === 'super_admin') && <HomeSettings />}

        {isSupabaseConfigured && (orgRole === 'admin' || orgRole === 'super_admin') && <BusinessSettings />}

        {!isSupabaseConfigured && (
        <Card>
          <CardHeader title="Workspace Defaults" subtitle="Applied across all associates" />
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Default Commission Rate (%)"
                type="number"
                value={commissionRate}
                onChange={(e) => setCommissionRate(e.target.value)}
              />
              <Input
                label="Auto-flag Inactive After (days)"
                type="number"
                value={autoDeactivateDays}
                onChange={(e) => setAutoDeactivateDays(e.target.value)}
              />
            </div>
            <div className="flex justify-end">
              <Button onClick={() => addToast({ title: 'Workspace settings saved', variant: 'success' })}>Save Changes</Button>
            </div>
          </CardContent>
        </Card>
        )}

        <Card>
          <CardHeader title="Appearance" />
          <CardContent>
            <div className="flex gap-3">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setTheme(opt.value)}
                  className={cn(
                    'flex-1 rounded-xl border px-4 py-3 text-sm font-medium transition-colors',
                    theme === opt.value ? 'border-primary bg-primary-tint text-primary' : 'border-border text-fg-muted hover:bg-surface-muted',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
