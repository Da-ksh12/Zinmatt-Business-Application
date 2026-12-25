import { useMemo, useState } from 'react'
import { PlayCircle, TrendingUp, Users, Video, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { Metric } from '@/components/ui/Metric'
import { Tabs } from '@/components/ui/Tabs'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { WebinarCard } from '@/components/domain/WebinarCard'
import { CreateWebinarModal } from '@/components/domain/CreateWebinarModal'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { formatCurrency } from '@/lib/utils'
import type { WebinarStatus } from '@/data/types'

export function WebinarsPage() {
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const [status, setStatus] = useState('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const { data: webinars, loading } = useAsync(
    () => mockApi.listWebinars({ status: status === 'all' ? undefined : (status as WebinarStatus) }),
    [status, refreshKey],
  )

  // Server-side (search_webinars) already applies the status filter when
  // Supabase is configured -- this is a harmless redundant pass for the mock
  // fallback, same pattern Phase 3 used for leads.
  const filtered = useMemo(() => {
    if (!webinars) return []
    if (status === 'all') return webinars
    return webinars.filter((w) => w.status === status)
  }, [webinars, status])

  const totals = useMemo(() => {
    const all = webinars ?? []
    const totalRevenue = all.reduce((sum, w) => sum + w.revenue, 0)
    const totalRegistered = all.reduce((sum, w) => sum + w.registered, 0)
    const totalConverted = all.reduce((sum, w) => sum + w.converted, 0)
    const avgConversion = totalRegistered > 0 ? Math.round((totalConverted / totalRegistered) * 1000) / 10 : 0
    return { totalRevenue, totalRegistered, totalConverted, avgConversion, count: all.length }
  }, [webinars])

  const statusTabs = [
    { value: 'all', label: 'All' },
    ...(isAdmin ? [{ value: 'draft', label: 'Draft' }] : []),
    { value: 'published', label: 'Published' },
    { value: 'live', label: 'Live' },
    { value: 'completed', label: 'Completed' },
    { value: 'cancelled', label: 'Cancelled' },
    ...(isAdmin ? [{ value: 'archived', label: 'Archived' }] : []),
  ]

  return (
    <>
      <Header
        title="Webinars"
        actions={
          isAdmin ? (
            <Button onClick={() => setCreateOpen(true)} className="max-sm:hidden">
              + Create Webinar
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Total Revenue" value={formatCurrency(totals.totalRevenue, { compact: true })} icon={Wallet} tone="success" />
          <Metric label="Total Registrations" value={String(totals.totalRegistered)} icon={Users} tone="info" />
          <Metric label="Webinars Hosted" value={String(totals.count)} icon={PlayCircle} tone="primary" />
          <Metric label="Avg Conversion" value={`${totals.avgConversion}%`} icon={TrendingUp} tone="warning" />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={status} onChange={setStatus} options={statusTabs} />
          {isAdmin && (
            <Button onClick={() => setCreateOpen(true)} className="sm:hidden">
              + Create Webinar
            </Button>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-72 rounded-2xl" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Video}
            title={isAdmin ? 'No webinars here' : 'No webinars available'}
            description={
              isAdmin ? 'Create one to start bringing leads through a live session.' : 'Check back once your admin publishes a webinar.'
            }
            action={isAdmin ? <Button onClick={() => setCreateOpen(true)}>+ Create Webinar</Button> : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((w) => (
              <WebinarCard key={w.id} webinar={w} />
            ))}
          </div>
        )}
      </PageContainer>

      {isAdmin && (
        <CreateWebinarModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => setRefreshKey((k) => k + 1)} />
      )}
    </>
  )
}
