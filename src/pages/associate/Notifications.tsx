import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CheckCheck } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { Badge } from '@/components/ui/Badge'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { formatDate } from '@/lib/utils'
import { useBasePath } from '@/hooks/useBasePath'
import { listNotifications, markNotificationRead, markAllNotificationsRead, notificationDestination } from '@/services/notifications/notificationService'
import { useNotificationStore } from '@/store/notificationStore'
import { NOTIFICATION_ICON, NOTIFICATION_CATEGORY_LABEL } from '@/components/domain/notificationMeta'
import type { AppNotification, NotificationCategory } from '@/data/types'

type Tab = 'all' | 'unread' | NotificationCategory

const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'followups', label: 'Follow-ups' },
  { value: 'payments', label: 'Payments' },
  { value: 'webinars', label: 'Webinars' },
  { value: 'calls', label: 'Calls' },
  { value: 'students', label: 'Students' },
]

const PRIORITY_TEXT: Record<AppNotification['priority'], string> = { low: '', normal: '', high: 'HIGH', urgent: 'URGENT' }

/** The Notification Center (brief section 3) -- shared across both portals,
 * same reuse pattern as Collections.tsx: an associate sees only their own
 * (RLS), an admin sees only their own too (notifications are always
 * personal -- an admin's org-level notifications land in their own feed
 * the same way, never a separate "browse everyone's" view). */
export function NotificationsPage() {
  const navigate = useNavigate()
  const basePath = useBasePath()
  const [tab, setTab] = useState<Tab>('all')
  const [refreshKey, setRefreshKey] = useState(0)
  const refreshBadge = useNotificationStore((s) => s.refresh)

  const { data, loading } = useAsync(
    () =>
      isSupabaseConfigured
        ? listNotifications({ category: tab === 'all' || tab === 'unread' ? undefined : tab, unreadOnly: tab === 'unread', pageSize: 50 })
        : Promise.resolve({ notifications: [], totalCount: 0, page: 1, pageSize: 50 }),
    [tab, refreshKey],
  )

  async function handleOpen(n: AppNotification) {
    if (!n.readAt) {
      await markNotificationRead(n.id)
      setRefreshKey((k) => k + 1)
      refreshBadge().catch(() => {})
    }
    const to = notificationDestination(n, basePath)
    if (to) navigate(to)
  }

  async function handleMarkAllRead() {
    await markAllNotificationsRead(tab === 'all' || tab === 'unread' ? undefined : tab)
    setRefreshKey((k) => k + 1)
    refreshBadge().catch(() => {})
  }

  return (
    <>
      <Header
        title="Notifications"
        actions={
          <Button variant="secondary" size="sm" onClick={handleMarkAllRead}>
            <CheckCheck className="size-3.5" /> Mark all read
          </Button>
        }
      />
      <PageContainer className="space-y-4">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Bell} title="Requires Supabase" description="Notifications need a real backend connection." />
        ) : (
          <>
            <div className="overflow-x-auto pb-1">
              <Tabs value={tab} onChange={(v) => setTab(v as Tab)} options={TABS as { value: string; label: string }[]} />
            </div>

            <Card>
              <CardContent className="divide-y divide-border">
                {loading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : (data?.notifications ?? []).length === 0 ? (
                  <EmptyState icon={Bell} title="Nothing here" description="You're all caught up." />
                ) : (
                  data?.notifications.map((n) => {
                    const Icon = NOTIFICATION_ICON[n.category]
                    return (
                      <button
                        key={n.id}
                        onClick={() => handleOpen(n)}
                        className="flex w-full items-start gap-3 py-3.5 text-left first:pt-0 last:pb-0"
                      >
                        <div className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full ${n.readAt ? 'bg-surface-muted text-fg-subtle' : 'bg-primary-tint text-primary'}`}>
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className={`text-sm ${n.readAt ? 'text-fg-muted' : 'font-semibold text-fg'}`}>{n.title}</p>
                            {!n.readAt && <span className="size-1.5 shrink-0 rounded-full bg-primary" />}
                            {PRIORITY_TEXT[n.priority] && (
                              <Badge tone={n.priority === 'urgent' ? 'danger' : 'warning'}>{PRIORITY_TEXT[n.priority]}</Badge>
                            )}
                          </div>
                          {n.body && <p className="mt-0.5 text-sm text-fg-muted">{n.body}</p>}
                          <p className="mt-1 text-xs text-fg-subtle">
                            {NOTIFICATION_CATEGORY_LABEL[n.category]} · {formatDate(n.createdAt, { withTime: true })}
                          </p>
                        </div>
                      </button>
                    )
                  })
                )}
              </CardContent>
            </Card>
          </>
        )}
      </PageContainer>
    </>
  )
}

