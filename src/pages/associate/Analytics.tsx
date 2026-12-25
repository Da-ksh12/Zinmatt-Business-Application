import { useMemo, useState } from 'react'
import { Phone, TrendingUp, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Tabs } from '@/components/ui/Tabs'
import { RevenueTrendChart } from '@/components/charts/RevenueTrendChart'
import { SalesMomentum } from '@/components/charts/SalesMomentum'
import { HorizontalBarList } from '@/components/charts/HorizontalBarList'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { formatCurrency, istDateOffset, istToday } from '@/lib/utils'
import { salesFunnel, webinarBatchRevenue } from '@/data/mock'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getCollectionAnalytics, getLeadFunnelAnalytics, getRevenueAnalytics, getRevenueTrend } from '@/services/admin/adminAnalyticsService'
import { getCallMetrics } from '@/services/calling/callingService'

const RANGES = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '1y', label: 'Year' },
]

function MockAnalyticsPage() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const [range, setRange] = useState('30d')
  const { data: summary } = useAsync(() => mockApi.getDashboardSummary(associateId), [associateId])
  const { data: revenueTrend } = useAsync(() => mockApi.getRevenueTrend(), [])
  const { data: transactions } = useAsync(() => mockApi.listTransactions(associateId), [associateId])

  const paymentModeBreakdown = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const t of transactions ?? []) {
      totals[t.mode] = (totals[t.mode] ?? 0) + t.amount
    }
    return Object.entries(totals).map(([label, revenue]) => ({ label: label.toUpperCase(), revenue }))
  }, [transactions])

  return (
    <>
      <Header title="Analytics" subtitle="Your personal performance" />
      <PageContainer className="space-y-5">
        <Tabs value={range} onChange={setRange} options={RANGES} />

        {summary && (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Metric label="Revenue" value={formatCurrency(summary.revenueThisMonth, { compact: true })} delta={summary.revenueGrowthPct} icon={Wallet} tone="success" />
            <Metric label="Students" value={String(summary.studentsConverted)} icon={Users} tone="primary" deltaLabel="" delta={summary.studentsConvertedDelta} />
            <Metric label="Calls Made" value={String(summary.callsMade)} icon={Phone} tone="info" deltaLabel="" delta={summary.callsMadeDelta} />
            <Metric label="Conversion Rate" value={`${summary.conversionRate}%`} icon={TrendingUp} tone="warning" delta={summary.conversionRateDelta} />
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader title="Revenue Trend" />
            <CardContent className="h-72">{revenueTrend && <RevenueTrendChart data={revenueTrend} />}</CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Lead Funnel" />
            <CardContent>
              <SalesMomentum data={salesFunnel} />
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Webinar Performance" subtitle="Revenue by batch" />
            <CardContent>
              <HorizontalBarList data={webinarBatchRevenue} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Payment Collection" subtitle="By mode" />
            <CardContent>
              {paymentModeBreakdown.length > 0 ? (
                <HorizontalBarList data={paymentModeBreakdown} />
              ) : (
                <p className="py-6 text-center text-sm text-fg-muted">No payments recorded yet.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </PageContainer>
    </>
  )
}

const RANGE_DAYS: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90, '1y': 365 }

const STATUS_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', interested: 'Interested', webinar_assigned: 'Webinar Assigned',
  webinar_attended: 'Attended', payment_pending: 'Payment Pending', converted: 'Converted',
  not_interested: 'Not Interested', lost: 'Lost',
}

/** Real mode: every number below is computed server-side from this
 * associate's own rows (the RPCs are RLS-scoped, so an associate can only
 * ever get their own data back). No demo data, no invented growth %. */
function RealAssociateAnalytics() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const [range, setRange] = useState('30d')
  const from = useMemo(() => istDateOffset(-(RANGE_DAYS[range] - 1)), [range])
  const to = istToday()

  const filters = { dateFrom: from, dateTo: to, associateIds: [associateId] }
  const { data: revenue } = useAsync(() => getRevenueAnalytics(filters), [from, to, associateId])
  const { data: funnel } = useAsync(() => getLeadFunnelAnalytics(filters), [from, to, associateId])
  const { data: collections } = useAsync(() => getCollectionAnalytics(filters), [from, to, associateId])
  const { data: trend } = useAsync(() => getRevenueTrend(from, to), [from, to])
  const { data: calls } = useAsync(() => getCallMetrics(associateId, from, to), [from, to, associateId])
  const { data: transactions } = useAsync(() => mockApi.listTransactions(associateId), [associateId])

  const paymentModeBreakdown = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const t of transactions ?? []) {
      if (t.date < from) continue
      totals[t.mode] = (totals[t.mode] ?? 0) + t.amount
    }
    return Object.entries(totals).map(([label, revenue]) => ({ label: label.toUpperCase(), revenue }))
  }, [transactions, from])

  const statusBars = (funnel?.byStatus ?? []).map((s) => ({ label: STATUS_LABEL[s.status] ?? s.status, revenue: s.count }))
  const courseBars = (revenue?.byCourse ?? []).map((c) => ({ label: c.courseName, revenue: c.amount }))

  return (
    <>
      <Header title="Analytics" subtitle="Your personal performance" />
      <PageContainer className="space-y-5">
        <Tabs value={range} onChange={setRange} options={RANGES} />

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Collected" value={formatCurrency(revenue?.totalCollected ?? 0, { compact: true })} icon={Wallet} tone="success" />
          <Metric label="Students Converted" value={String(funnel?.converted ?? 0)} icon={Users} tone="primary" />
          <Metric label="Calls Made" value={String(calls?.callsInitiated ?? 0)} icon={Phone} tone="info" />
          <Metric label="Conversion Rate" value={`${funnel?.conversionRate ?? 0}%`} icon={TrendingUp} tone="warning" />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Expected" value={formatCurrency(collections?.expected ?? 0, { compact: true })} icon={Wallet} tone="info" />
          <Metric label="Outstanding" value={formatCurrency(revenue?.outstanding ?? 0, { compact: true })} icon={Wallet} tone="warning" />
          <Metric label="Overdue" value={formatCurrency(revenue?.overdue ?? 0, { compact: true })} icon={Wallet} tone="danger" />
          <Metric label="Total Leads" value={String(funnel?.total ?? 0)} icon={Users} tone="primary" />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader title="Revenue Trend" subtitle="Collected per day" />
            <CardContent className="h-72">
              <RevenueTrendChart data={trend ?? []} />
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Lead Funnel" subtitle="Your leads by status" />
            <CardContent>
              {statusBars.length > 0 ? (
                <HorizontalBarList format="count" data={statusBars} />
              ) : (
                <p className="py-6 text-center text-sm text-fg-muted">No leads in this range.</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Revenue by Course" />
            <CardContent>
              {courseBars.length > 0 ? (
                <HorizontalBarList data={courseBars} />
              ) : (
                <p className="py-6 text-center text-sm text-fg-muted">No collections in this range.</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Payment Collection" subtitle="By mode" />
            <CardContent>
              {paymentModeBreakdown.length > 0 ? (
                <HorizontalBarList data={paymentModeBreakdown} />
              ) : (
                <p className="py-6 text-center text-sm text-fg-muted">No payments recorded in this range.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </PageContainer>
    </>
  )
}

export function AnalyticsPage() {
  return isSupabaseConfigured ? <RealAssociateAnalytics /> : <MockAnalyticsPage />
}
