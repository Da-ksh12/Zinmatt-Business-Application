import { BankDetailsCard } from '@/components/domain/BankDetailsCard'
import { useEffect, useState } from 'react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Switch } from '@/components/ui/Switch'
import { AvatarUploader } from '@/components/domain/AvatarUploader'
import { useCurrentUser } from '@/store/authStore'
import { useThemeStore } from '@/store/themeStore'
import { useUiStore } from '@/store/uiStore'
import { cn } from '@/lib/utils'
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient'
import { useSessionStore } from '@/store/sessionStore'
import { useAsync } from '@/hooks/useAsync'
import { getNotificationPreferences, setNotificationPreference } from '@/services/notifications/notificationService'
import { disablePushNotifications, enablePushNotifications, getPushPermission, isPushConfigured, isPushSupported } from '@/services/notifications/pushService'
import type { NotificationCategory } from '@/data/types'
import { errorMessage } from '@/lib/errors'

const CATEGORY_ITEMS: { key: Exclude<NotificationCategory, 'admin' | 'other'>; label: string; hint: string }[] = [
  { key: 'followups', label: 'Follow-up reminders', hint: 'Due-soon and overdue follow-up/callback alerts' },
  { key: 'payments', label: 'Payment notifications', hint: 'Payments recorded, collections due/overdue' },
  { key: 'webinars', label: 'Webinar reminders', hint: 'Starting-soon alerts for webinars you work' },
  { key: 'calls', label: 'Calling session updates', hint: 'A calling session you worked completing' },
  { key: 'students', label: 'Student updates', hint: 'Enrollments and student-related activity' },
  { key: 'leads', label: 'Lead activity', hint: 'New leads assigned to you, import summaries' },
]

const THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const

export function SettingsPage() {
  const user = useCurrentUser()
  const theme = useThemeStore((s) => s.theme)
  const setTheme = useThemeStore((s) => s.setTheme)
  const addToast = useUiStore((s) => s.addToast)
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [phone, setPhone] = useState(user.phone)
  const [savingProfile, setSavingProfile] = useState(false)
  const [notifications, setNotifications] = useState({ email: true, sms: true, push: false })

  async function handleSaveProfile() {
    if (!isSupabaseConfigured || !supabase) {
      addToast({ title: 'Demo workspace', description: 'Profile changes are not saved in demo mode.', variant: 'default' })
      return
    }
    if (!name.trim()) {
      addToast({ title: 'Name is required', variant: 'danger' })
      return
    }
    setSavingProfile(true)
    try {
      const { error } = await supabase.from('profiles').update({ full_name: name.trim(), phone: phone.trim() || null }).eq('id', user.id)
      if (error) throw error
      await useSessionStore.getState().resolveNow()
      addToast({ title: 'Profile updated', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not save profile', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSavingProfile(false)
    }
  }
  const [prefRefreshKey, setPrefRefreshKey] = useState(0)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushPermission, setPushPermission] = useState(getPushPermission())
  const { data: preferences } = useAsync(
    () => (isSupabaseConfigured ? getNotificationPreferences() : Promise.resolve(null)),
    [prefRefreshKey],
  )

  async function togglePreference(category: Exclude<NotificationCategory, 'admin' | 'other'>, current: boolean) {
    await setNotificationPreference(category, !current)
    setPrefRefreshKey((k) => k + 1)
  }

  async function handleEnablePush() {
    setPushBusy(true)
    try {
      const result = await enablePushNotifications()
      setPushPermission(getPushPermission())
      addToast(
        result.ok
          ? { title: 'Push notifications enabled', variant: 'success' }
          : { title: 'Could not enable push notifications', description: result.reason, variant: 'danger' },
      )
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setPushBusy(false)
    }
  }

  async function handleDisablePush() {
    setPushBusy(true)
    try {
      await disablePushNotifications()
      setPushPermission(getPushPermission())
      addToast({ title: 'Push notifications disabled', variant: 'default' })
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setPushBusy(false)
    }
  }

  // The current identity can change right after mount (the layout syncs the
  // demo role a tick after first render) — keep the form in step with it.
  useEffect(() => {
    setName(user.name)
    setEmail(user.email)
    setPhone(user.phone)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id])

  return (
    <>
      <Header title="Settings" />
      <PageContainer className="max-w-2xl space-y-5">
        <Card>
          <CardHeader title="Profile" subtitle="Your associate details" />
          <CardContent className="space-y-4">
            <AvatarUploader />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} />
              <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Input label="Email (login)" value={email} disabled={isSupabaseConfigured} onChange={(e) => setEmail(e.target.value)} wrapperClassName="sm:col-span-2" />
            </div>
            <div className="flex justify-end">
              <Button onClick={handleSaveProfile} loading={savingProfile}>Save Changes</Button>
            </div>
          </CardContent>
        </Card>

        {isSupabaseConfigured && user.id && <BankDetailsCard userId={user.id} />}

        <Card>
          <CardHeader title="Appearance" subtitle="Choose how Zinmatt looks on this device" />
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

        <Card>
          <CardHeader title="Notifications" subtitle={isSupabaseConfigured ? 'Non-critical categories only -- admin messages always reach you' : undefined} />
          <CardContent className="divide-y divide-border">
            {isSupabaseConfigured
              ? CATEGORY_ITEMS.map((item) => {
                  const enabled = preferences?.[item.key] ?? true
                  return (
                    <div key={item.key} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                      <div>
                        <p className="text-sm font-medium text-fg">{item.label}</p>
                        <p className="text-xs text-fg-muted">{item.hint}</p>
                      </div>
                      <Switch checked={enabled} onChange={() => togglePreference(item.key, enabled)} />
                    </div>
                  )
                })
              : (
                  [
                    { key: 'email', label: 'Email notifications', hint: 'Follow-up reminders and payment receipts' },
                    { key: 'sms', label: 'SMS alerts', hint: 'Hot lead and overdue EMI alerts' },
                    { key: 'push', label: 'Push notifications', hint: 'Real-time updates in the app' },
                  ] as const
                ).map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div>
                      <p className="text-sm font-medium text-fg">{item.label}</p>
                      <p className="text-xs text-fg-muted">{item.hint}</p>
                    </div>
                    <Switch checked={notifications[item.key]} onChange={() => setNotifications((n) => ({ ...n, [item.key]: !n[item.key] }))} />
                  </div>
                ))}
          </CardContent>
        </Card>

        {isSupabaseConfigured && (
          <Card>
            <CardHeader title="Browser Push" subtitle="Get notified even when Zinmatt isn't open in a tab" />
            <CardContent className="space-y-3">
              {!isPushSupported() ? (
                <p className="text-sm text-fg-muted">This browser does not support push notifications.</p>
              ) : !isPushConfigured() ? (
                <p className="text-sm text-fg-muted">Push notifications are not configured for this environment yet.</p>
              ) : pushPermission === 'granted' ? (
                <div className="flex items-center justify-between">
                  <p className="text-sm text-fg">Push notifications are enabled on this device.</p>
                  <Button variant="secondary" size="sm" onClick={handleDisablePush} loading={pushBusy}>Disable</Button>
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <p className="text-sm text-fg-muted">Not enabled on this device yet.</p>
                  <Button size="sm" onClick={handleEnablePush} loading={pushBusy}>Enable notifications</Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </PageContainer>
    </>
  )
}
