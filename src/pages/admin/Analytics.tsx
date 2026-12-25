import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Flame, UserX, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Tabs } from '@/components/ui/Tabs'
import { Select, Input } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { RevenueTrendChart } from '@/components/charts/RevenueTrendChart'
import { SalesMomentum } from '@/components/charts/SalesMomentum'
import { HorizontalBarList } from '@/components/charts/HorizontalBarList'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { mockApi } from '@/services/mockApi'
import { formatCurrency, istDateOffset, istToday } from '@/lib/utils'
import { salesFunnel } from '@/data/mock'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import {
  getCollectionAnalytics,
  getLeadFunnelAnalytics,
  getRevenueAnalytics,
  getRevenueTrend,
  getSourceAnalytics,
} from '@/services/admin/adminAnalyticsService'

const DATE_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'prev_month', label: 'Previous Month' },
  { value: 'custom', label: 'Custom' },
]

function presetToRange(preset: string): { from: string; to: string } {
  const today = istToday()
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'yesterday': {
      const y = istDateOffset(-1)
      return { from: y, to: y }
    }
    case '7d':
      return { from: istDateOffset(-6), to: today }
    case 'this_month':
      return { from: today.slice(0, 8) + '01', to: today }
    case 'prev_month': {
      const [y, m] = today.split('-').map(Number)
      const prevMonth = m === 1 ? 12 : m - 1
      const prevYear = m === 1 ? y - 1 : y
      const lastDay = new Date(prevYear, prevMonth, 0).getDate()
      const mm = String(prevMonth).padStart(2, '0')
      return { from: `${prevYear}-${mm}-01`, to: `${prevYear}-${mm}-${String(lastDay).padStart(2, '0')}` }
    }
    case '30d':
    default:
      return { from: istDateOffset(-29), to: today }
  }
}

/** /admin/analytics -- brief section 22-31: every number here comes from a
 * real RPC over the payment/lead/student ledgers (migrations 0085/0087).
 * Filter state (date range + associate) persists to the URL so a filtered
 * view can be shared/bookmarked (brief section 23's exact example shape:
 * ?from=...&to=...&associate=...). Mock mode keeps the original
 * mockApi-driven layout unchanged. */
export function AdminAnalytics() {
  if (!isSupabaseConfigured) return <MockAnalytics />
  return <RealAnalytics />
}

function RealAnalytics() {
  const [params, setParams] = useSearchParams()
  const preset = params.get('preset') ?? '30d'
  const customFrom = params.get('from') ?? presetToRange('30d').from
  const customTo = params.get('to') ?? presetToRange('30d').to
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const range = preset === 'custom' ? { from: customFrom, to: customTo } : presetToRange(preset)

  function setPreset(value: string) {
    const next = new URLSearchParams(params)
    next.set('preset', value)
    if (value === 'custom') {
      next.set('from', range.from)
      next.set('to', range.to)
    } else {
      next.delete('from')
      next.delete('to')
    }
    setParams(next)
  }

  function setCustomDate(key: 'from' | 'to', value: string) {
    const next = new URLSearchParams(params)
    next.set('preset', 'custom')
    next.set(key, value)
    setParams(next)
  }

  const filters = { dateFrom: range.from, dateTo: range.to, associateIds: orgAssociateIds }

  const [moneyTick, setMoneyTick] = useState(0)
  usePaymentRealtime(() => setMoneyTick((k) => k + 1), null)
  const { data: funnel, loading: funnelLoading } = useAsync(() => getLeadFunnelAnalytics(filters), [range.from, range.to, orgAssociateIds])
  const { data: revenue, loading: revenueLoading } = useAsync(() => getRevenueAnalytics(filters), [range.from, range.to, orgAssociateIds, moneyTick])
  const { data: trend } = useAsync(() => getRevenueTrend(range.from, range.to), [range.from, range.to, moneyTick])
  const { data: collections, loading: collectionsLoading } = useAsync(
    () => getCollectionAnalytics({ dateFrom: range.from, dateTo: range.to, associateIds: filters.associateIds }),
    [range.from, range.to, orgAssociateIds],
  )
  const { data: source } = useAsync(() => getSourceAnalytics({ dateFrom: range.from, dateTo: range.to }), [range.from, range.to])

  const byAssociateBars = useMemo(
    () => (revenue?.byAssociate ?? []).map((a) => ({ label: a.associateName, revenue: a.amount })),
    [revenue],
  )
  const byCourseBars = useMemo(() => (revenue?.byCourse ?? []).map((c) => ({ label: c.courseName, revenue: c.amount })), [revenue])

  return (
    <>
      <Header title="Analytics" subtitle="Business intelligence, database-driven" />
      <PageContainer className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="overflow-x-auto">
            <Tabs value={preset} onChange={setPreset} options={DATE_PRESETS} />
          </div>
          <div className="flex flex-wrap gap-2">
            {preset === 'custom' && (
              <>
                <Input type="date" value={range.from} onChange={(e) => setCustomDate('from', e.target.value)} className="w-40" />
                <Input type="date" value={range.to} onChange={(e) => setCustomDate('to', e.target.value)} className="w-40" />
              </>
            )}
          </div>
        </div>

        <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />

        {/* Revenue */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Revenue</h3>
          {revenueLoading || !revenue ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              <Metric label="Total Collected" value={formatCurrency(revenue.totalCollected, { compact: true })} icon={Wallet} tone="success" />
              <Metric label="Razorpay" value={formatCurrency(revenue.razorpayCollected, { compact: true })} icon={Wallet} tone="info" />
              <Metric label="Manual" value={formatCurrency(revenue.manualCollected, { compact: true })} icon={Wallet} tone="primary" />
              <Metric label="Outstanding" value={formatCurrency(revenue.outstanding, { compact: true })} icon={AlertTriangle} tone="warning" />
            </div>
          )}
          <Card>
            <CardHeader title="Revenue Trend" />
            <CardContent className="h-72">
              {(trend ?? []).length === 0 ? (
                <EmptyState icon={Wallet} title="No collected revenue in this range" className="border-0 py-10" />
              ) : (
                <RevenueTrendChart data={trend ?? []} />
              )}
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Revenue by Associate" />
              <CardContent>
                {byAssociateBars.length > 0 ? <HorizontalBarList data={byAssociateBars} /> : <p className="py-6 text-center text-sm text-fg-muted">No data for this range.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Revenue by Course" />
              <CardContent>
                {byCourseBars.length > 0 ? <HorizontalBarList data={byCourseBars} /> : <p className="py-6 text-center text-sm text-fg-muted">No data for this range.</p>}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Lead Funnel */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Lead Funnel</h3>
          {funnelLoading || !funnel ? (
            <Skeleton className="h-32 w-full rounded-2xl" />
          ) : funnel.total === 0 ? (
            <EmptyState icon={Flame} title="No leads in this range" />
          ) : (
            <>
              <Card>
                <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {funnel.byStatus.map((s) => (
                    <div key={s.status} className="rounded-xl border border-border p-3.5 text-center">
                      <p className="text-lg font-semibold text-fg">{s.count}</p>
                      <p className="mt-0.5 text-xs capitalize text-fg-muted">{s.status.replace(/_/g, ' ')}</p>
                      <p className="text-[11px] text-fg-subtle">{s.percentage}%</p>
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card>
                <CardHeader title="Lead Source Distribution" />
                <CardContent>
                  <HorizontalBarList format="count" data={funnel.bySource.map((s) => ({ label: s.source, revenue: s.count }))} />
                </CardContent>
              </Card>
            </>
          )}
        </section>

        {/* Collections */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Collections</h3>
          {collectionsLoading || !collections ? (
            <Skeleton className="h-24 w-full rounded-2xl" />
          ) : (
            <Card>
              <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-fg">{formatCurrency(collections.expected, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Expected</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-success-strong">{formatCurrency(collections.collected, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Collected</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-warning-strong">{formatCurrency(collections.outstanding, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Outstanding</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-danger-strong">{formatCurrency(collections.overdue, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Overdue</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-fg">{collections.completionRate}%</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Completion Rate</p>
                </div>
              </CardContent>
            </Card>
          )}
        </section>

        {/* Source */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Source Analytics</h3>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Leads by Source" />
              <CardContent>
                {(source?.leadsBySource ?? []).length > 0 ? (
                  <HorizontalBarList format="count" data={(source?.leadsBySource ?? []).map((s) => ({ label: s.source, revenue: s.count }))} />
                ) : (
                  <p className="py-6 text-center text-sm text-fg-muted">No data.</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Students by Source" />
              <CardContent>
                {(source?.studentsBySource ?? []).length > 0 ? (
                  <HorizontalBarList format="count" data={(source?.studentsBySource ?? []).map((s) => ({ label: s.source, revenue: s.count }))} />
                ) : (
                  <p className="py-6 text-center text-sm text-fg-muted">No data.</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Revenue by Source" />
              <CardContent>
                {(source?.revenueBySource ?? []).length > 0 ? (
                  <HorizontalBarList data={source?.revenueBySource.map((s) => ({ label: s.source, revenue: s.amount })) ?? []} />
                ) : (
                  <p className="py-6 text-center text-sm text-fg-muted">No data.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      </PageContainer>
    </>
  )
}

const RANGES = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: 'Year' },
]

/** Unchanged mock-mode experience (no .env.local configured). */
function MockAnalytics() {
  const [range, setRange] = useState('30d')
  const [associateFilter, setAssociateFilter] = useState('all')
  const [webinarFilter, setWebinarFilter] = useState('all')
  void range

  const { data: associates } = useAsync(() => mockApi.listAssociates(), [])
  const { data: revenueTrend } = useAsync(() => mockApi.getRevenueTrend(), [])
  const { data: leads } = useAsync(
    () => mockApi.listLeads({ associateId: associateFilter === 'all' ? undefined : associateFilter }),
    [associateFilter],
  )
  const { data: students } = useAsync(
    () => mockApi.listStudents({ associateId: associateFilter === 'all' ? undefined : associateFilter }),
    [associateFilter],
  )
  const { data: transactions } = useAsync(
    () => mockApi.listTransactions(associateFilter === 'all' ? undefined : associateFilter),
    [associateFilter],
  )
  const { data: webinars } = useAsync(() => mockApi.listWebinars(), [])

  const leadStats = useMemo(() => {
    const all = leads ?? []
    return {
      total: all.length,
      new: all.filter((l) => l.status === 'new').length,
      hot: all.filter((l) => l.temperature === 'hot').length,
      followUp: all.filter((l) => l.status === 'follow_up' || l.status === 'interested').length,
      converted: all.filter((l) => l.status === 'converted').length,
    }
  }, [leads])

  const revenueStats = useMemo(() => {
    const collected = (students ?? []).reduce((s, x) => s + x.amountPaid, 0)
    const pending = (students ?? []).reduce((s, x) => s + (x.courseFee - x.amountPaid), 0)
    return { collected, pending }
  }, [students])

  const associateComparison = useMemo(() => {
    const sorted = [...(associates ?? [])].sort((a, b) => b.stats.conversionRate - a.stats.conversionRate)
    return {
      top: sorted.slice(0, 3),
      atRisk: (associates ?? []).filter((a) => a.status === 'warned'),
      inactive: (associates ?? []).filter((a) => a.status === 'inactive'),
    }
  }, [associates])

  const webinarComparison = useMemo(() => {
    const filtered =
      webinarFilter === 'all'
        ? webinars ?? []
        : (webinars ?? []).filter((w) => w.id === webinarFilter)
    const withRate = filtered
      .filter((w) => w.registered > 0)
      .map((w) => ({ ...w, rate: Math.round((w.converted / w.registered) * 1000) / 10 }))
      .sort((a, b) => b.rate - a.rate)
    return {
      best: withRate[0],
      worst: withRate[withRate.length - 1],
      revenueByWebinar: filtered.map((w) => ({ label: w.title, revenue: w.revenue })).sort((a, b) => b.revenue - a.revenue),
    }
  }, [webinars, webinarFilter])

  const paymentModeBreakdown = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const t of transactions ?? []) totals[t.mode] = (totals[t.mode] ?? 0) + t.amount
    return Object.entries(totals)
      .map(([label, revenue]) => ({ label: label.toUpperCase(), revenue }))
      .sort((a, b) => b.revenue - a.revenue)
  }, [transactions])

  const emiBreakdown = useMemo(() => {
    const all = (students ?? []).flatMap((s) => s.installments)
    return {
      due: all.filter((i) => i.status === 'due').reduce((s, i) => s + i.amount, 0),
      overdue: all.filter((i) => i.status === 'overdue').reduce((s, i) => s + i.amount, 0),
      collected: all.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0),
    }
  }, [students])

  return (
    <>
      <Header title="Analytics" subtitle="Business intelligence across the whole operation" />
      <PageContainer className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={range} onChange={setRange} options={RANGES} />
          <div className="flex gap-2">
            <Select
              value={associateFilter}
              onChange={(e) => setAssociateFilter(e.target.value)}
              className="w-44"
              options={[{ label: 'All Associates', value: 'all' }, ...(associates ?? []).map((a) => ({ label: a.name, value: a.id }))]}
            />
            <Select
              value={webinarFilter}
              onChange={(e) => setWebinarFilter(e.target.value)}
              className="w-44"
              options={[{ label: 'All Webinars', value: 'all' }, ...(webinars ?? []).map((w) => ({ label: w.title, value: w.id }))]}
            />
          </div>
        </div>

        {/* Revenue */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Revenue</h3>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Metric label="Collected" value={formatCurrency(revenueStats.collected, { compact: true })} icon={Wallet} tone="success" />
            <Metric label="Pending" value={formatCurrency(revenueStats.pending, { compact: true })} icon={Wallet} tone="warning" />
            <Metric label="EMI Overdue" value={formatCurrency(emiBreakdown.overdue, { compact: true })} icon={AlertTriangle} tone="danger" />
            <Metric label="EMI Collected" value={formatCurrency(emiBreakdown.collected, { compact: true })} icon={Wallet} tone="info" />
          </div>
          <Card>
            <CardHeader title="Revenue Trend" />
            <CardContent className="h-72">{revenueTrend && <RevenueTrendChart data={revenueTrend} />}</CardContent>
          </Card>
        </section>

        {/* Leads + Funnel */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Leads &amp; Funnel</h3>
          <Card>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <LeadStat label="Total" value={leadStats.total} />
              <LeadStat label="New" value={leadStats.new} />
              <LeadStat label="Hot" value={leadStats.hot} icon={Flame} />
              <LeadStat label="Follow-up" value={leadStats.followUp} />
              <LeadStat label="Converted" value={leadStats.converted} tone="success" />
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Funnel" />
            <CardContent className="overflow-x-auto">
              <SalesMomentum data={salesFunnel} />
            </CardContent>
          </Card>
        </section>

        {/* Associates */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Associates</h3>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Top Performers" />
              <CardContent className="divide-y divide-border">
                {associateComparison.top.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <Avatar name={a.name} color={a.avatarColor} size="xs" />
                    <p className="flex-1 truncate text-sm text-fg">{a.name}</p>
                    <span className="text-xs font-medium text-success-strong">{a.stats.conversionRate}%</span>
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="At Risk" subtitle="Warned associates" />
              <CardContent className="divide-y divide-border">
                {associateComparison.atRisk.length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">None right now.</p>
                ) : (
                  associateComparison.atRisk.map((a) => (
                    <div key={a.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Avatar name={a.name} color={a.avatarColor} size="xs" />
                      <p className="flex-1 truncate text-sm text-fg">{a.name}</p>
                      <Badge tone="warning">Warned</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Inactive" />
              <CardContent className="divide-y divide-border">
                {associateComparison.inactive.length === 0 ? (
                  <p className="py-4 text-center text-sm text-fg-muted">None right now.</p>
                ) : (
                  associateComparison.inactive.map((a) => (
                    <div key={a.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Avatar name={a.name} color={a.avatarColor} size="xs" />
                      <p className="flex-1 truncate text-sm text-fg">{a.name}</p>
                      <UserX className="size-4 text-fg-subtle" />
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Webinars */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Webinars</h3>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
            <Card className="lg:col-span-2">
              <CardContent className="space-y-4">
                {webinarComparison.best && (
                  <div>
                    <p className="text-xs font-medium text-fg-subtle">Best Converting</p>
                    <p className="mt-1 text-sm font-semibold text-fg">{webinarComparison.best.title}</p>
                    <p className="text-xs text-success-strong">{webinarComparison.best.rate}% of registrations converted</p>
                  </div>
                )}
                {webinarComparison.worst && webinarComparison.worst.id !== webinarComparison.best?.id && (
                  <div>
                    <p className="text-xs font-medium text-fg-subtle">Needs Attention</p>
                    <p className="mt-1 text-sm font-semibold text-fg">{webinarComparison.worst.title}</p>
                    <p className="text-xs text-danger-strong">{webinarComparison.worst.rate}% of registrations converted</p>
                  </div>
                )}
              </CardContent>
            </Card>
            <Card className="lg:col-span-3">
              <CardHeader title="Revenue by Webinar" />
              <CardContent>
                {webinarComparison.revenueByWebinar.length > 0 ? (
                  <HorizontalBarList data={webinarComparison.revenueByWebinar.slice(0, 6)} />
                ) : (
                  <p className="py-6 text-center text-sm text-fg-muted">No data for this filter.</p>
                )}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Payments & EMI */}
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">Payments &amp; EMI</h3>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Payment Collection" subtitle="By mode" />
              <CardContent>
                {paymentModeBreakdown.length > 0 ? (
                  <HorizontalBarList data={paymentModeBreakdown} />
                ) : (
                  <p className="py-6 text-center text-sm text-fg-muted">No transactions for this filter.</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="EMI Status" />
              <CardContent className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-warning-strong">{formatCurrency(emiBreakdown.due, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Due</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-danger-strong">{formatCurrency(emiBreakdown.overdue, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Overdue</p>
                </div>
                <div className="rounded-xl border border-border p-3.5 text-center">
                  <p className="text-lg font-semibold text-success-strong">{formatCurrency(emiBreakdown.collected, { compact: true })}</p>
                  <p className="mt-0.5 text-xs text-fg-muted">Collected</p>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      </PageContainer>
    </>
  )
}

function LeadStat({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string
  value: number
  icon?: typeof Flame
  tone?: 'success'
}) {
  return (
    <div className="rounded-xl border border-border p-3.5 text-center">
      <p className={`text-xl font-semibold ${tone === 'success' ? 'text-success-strong' : 'text-fg'}`}>{value}</p>
      <p className="mt-0.5 flex items-center justify-center gap-1 text-xs text-fg-muted">
        {Icon && <Icon className="size-3" />} {label}
      </p>
    </div>
  )
}

