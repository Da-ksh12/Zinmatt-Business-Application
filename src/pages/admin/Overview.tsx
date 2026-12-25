import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CalendarClock,
  ChevronRight,
  GraduationCap,
  Landmark,
  type LucideIcon,
  Network,
  Phone,
  RefreshCcw,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  Video,
  Wallet,
} from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useOrgScope } from '@/hooks/useOrgScope'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { formatCurrency } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getAdminAttentionItems, getAdminDashboardSummary } from '@/services/admin/adminAnalyticsService'
import { listMainFranchises, listSubFranchises, type MainFranchise, type SubFranchise } from '@/services/admin/orgUnitService'

interface AttentionRow {
  icon: typeof AlertCircle
  title: string
  description: string
  to: string
  actionLabel: string
}

/** /admin -- "What is happening in the business today?" (brief section 5).
 * Every number here is a direct RPC call over real tables
 * (get_admin_dashboard_summary/get_admin_attention_items, migration 0084) --
 * no fake metrics, no invented growth percentages, no hard-coded revenue
 * (brief's most-important-rules #9). The previous version of this page was
 * 100% mockApi-driven, including a "Who's Selling?" ranked leaderboard with
 * gold/silver/bronze position badges -- removed entirely, since ranking
 * associates is explicitly out of scope (brief section 29/44) regardless of
 * whether the underlying data is real or mock. */
export function AdminOverview() {
  const scope = useOrgScope()
  const [refreshKey, setRefreshKey] = useState(0)
  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: summary, loading: summaryLoading } = useAsync(
    () => (isSupabaseConfigured ? getAdminDashboardSummary() : Promise.resolve(null)),
    [refreshKey],
  )
  const { data: attention, loading: attentionLoading } = useAsync(
    () => (isSupabaseConfigured ? getAdminAttentionItems() : Promise.resolve(null)),
    [refreshKey],
  )
  const { data: network, loading: networkLoading } = useAsync(
    () => (isSupabaseConfigured && scope.isAdmin ? Promise.all([listMainFranchises(), listSubFranchises()]) : Promise.resolve(null)),
    [scope.isAdmin, refreshKey],
  )
  const [mainFranchises, subFranchises]: [MainFranchise[], SubFranchise[]] = network ?? [[], []]

  const mainTotals = useMemo(
    () => ({
      total: mainFranchises.length,
      active: mainFranchises.filter((f) => f.isActive).length,
      subFranchises: mainFranchises.reduce((s, f) => s + f.subFranchiseCount, 0),
      associates: mainFranchises.reduce((s, f) => s + f.associateCount, 0),
      revenue: mainFranchises.reduce((s, f) => s + f.revenueCollected, 0),
    }),
    [mainFranchises],
  )
  const subTotals = useMemo(
    () => ({
      total: subFranchises.length,
      active: subFranchises.filter((f) => f.isActive).length,
      associates: subFranchises.reduce((s, f) => s + f.associateCount, 0),
      students: subFranchises.reduce((s, f) => s + f.studentsCount, 0),
      revenue: subFranchises.reduce((s, f) => s + f.revenueCollected, 0),
    }),
    [subFranchises],
  )

  const attentionRows: AttentionRow[] = []
  if (attention) {
    if (attention.overdueCollections > 0) {
      attentionRows.push({
        icon: Landmark,
        title: `${attention.overdueCollections} overdue collection${attention.overdueCollections === 1 ? '' : 's'}`,
        description: 'Expected payments past their due date across the organization.',
        to: '/admin/collections',
        actionLabel: 'View Collections',
      })
    }
    if (attention.missedFollowups > 0) {
      attentionRows.push({
        icon: CalendarClock,
        title: `${attention.missedFollowups} missed follow-up${attention.missedFollowups === 1 ? '' : 's'}`,
        description: 'Follow-ups that passed their grace period without being completed.',
        to: '/admin/follow-ups',
        actionLabel: 'Review Follow-ups',
      })
    }
    if (attention.leadsWithoutNextAction > 0) {
      attentionRows.push({
        icon: UserPlus,
        title: `${attention.leadsWithoutNextAction} lead${attention.leadsWithoutNextAction === 1 ? '' : 's'} with no follow-up ever scheduled`,
        description: 'Active leads that have never had a follow-up created.',
        to: '/admin/leads',
        actionLabel: 'Review Leads',
      })
    }
    if (attention.failedPaymentSyncs > 0) {
      attentionRows.push({
        icon: RefreshCcw,
        title: `${attention.failedPaymentSyncs} payment synchronization issue${attention.failedPaymentSyncs === 1 ? '' : 's'}`,
        description: 'Razorpay webhook events that failed or could not be matched, in the last 30 days.',
        to: '/admin/payments',
        actionLabel: 'Review Payments',
      })
    }
    if (attention.unreconciledPayments > 0) {
      attentionRows.push({
        icon: Wallet,
        title: `${attention.unreconciledPayments} unreconciled Razorpay payment${attention.unreconciledPayments === 1 ? '' : 's'}`,
        description: 'Received but not yet linked to a student enrollment.',
        to: '/admin/payments',
        actionLabel: 'Review Payments',
      })
    }
  }

  return (
    <>
      <Header title="Dashboard" subtitle="Command Center" />
      <PageContainer className="space-y-6">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Wallet} title="Requires Supabase" description="The admin dashboard needs a real backend connection." />
        ) : (
          <>
            {scope.isAdmin && (
              <section className="space-y-3">
                <div className="px-1">
                  <p className="text-[15px] font-semibold text-fg">Business Network</p>
                  <p className="text-xs text-fg-muted">Admin &rarr; Main Franchise &rarr; Sub-Franchise &rarr; Associate</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface-muted/60 px-3 py-2.5">
                  <HierarchyNode icon={ShieldCheck} label="Admin" />
                  <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                  <HierarchyNode icon={Building2} label="Main Franchise" count={mainTotals.total} />
                  <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                  <HierarchyNode icon={Network} label="Sub-Franchise" count={subTotals.total} />
                  <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                  <HierarchyNode icon={Users} label="Associate" count={summary?.activeAssociates} />
                </div>

                {networkLoading ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Skeleton className="h-[230px] rounded-2xl" />
                    <Skeleton className="h-[230px] rounded-2xl" />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <NetworkModuleCard
                      to="/admin/main-franchises"
                      icon={Building2}
                      title="Main Franchises"
                      description="Franchise partners and their networks"
                      stats={[
                        { label: 'Active', value: `${mainTotals.active}/${mainTotals.total}` },
                        { label: 'Sub-Franchises', value: String(mainTotals.subFranchises) },
                        { label: 'Associates', value: String(mainTotals.associates) },
                      ]}
                      revenue={mainTotals.revenue}
                      cta="View Main Franchises"
                    />
                    <NetworkModuleCard
                      to="/admin/sub-franchises"
                      icon={Network}
                      title="Sub-Franchises"
                      description="Local teams under each franchise"
                      stats={[
                        { label: 'Active', value: `${subTotals.active}/${subTotals.total}` },
                        { label: 'Associates', value: String(subTotals.associates) },
                        { label: 'Students', value: String(subTotals.students) },
                      ]}
                      revenue={subTotals.revenue}
                      cta="View Sub-Franchises"
                    />
                  </div>
                )}
              </section>
            )}

            <section className="space-y-2.5">
              <p className="px-1 text-[15px] font-semibold text-fg">Business Today</p>
              {summaryLoading || !summary ? (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <Skeleton key={i} className="h-[110px] rounded-2xl" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                  <Link to="/admin/leads">
                    <Metric label="Leads Added Today" value={String(summary.leadsToday)} icon={UserPlus} tone="primary" />
                  </Link>
                  <Link to="/admin/calls">
                    <Metric label="Calls Today" value={String(summary.callsToday)} icon={Phone} tone="info" />
                  </Link>
                  <Link to="/admin/follow-ups">
                    <Metric label="Follow-ups Due Today" value={String(summary.followupsDueToday)} icon={CalendarClock} tone="warning" />
                  </Link>
                  <Link to="/admin/students">
                    <Metric label="Students Converted Today" value={String(summary.studentsConvertedToday)} icon={GraduationCap} tone="success" />
                  </Link>
                  <Link to="/admin/payments">
                    <Metric label="Payments Collected Today" value={formatCurrency(summary.paymentsCollectedToday, { compact: true })} icon={Wallet} tone="success" />
                  </Link>
                  <Link to="/admin/collections">
                    <Metric label="Outstanding Collections" value={formatCurrency(summary.outstandingCollections, { compact: true })} icon={Landmark} tone="danger" />
                  </Link>
                  <Link to="/admin/associates">
                    <Metric label="Active Associates" value={String(summary.activeAssociates)} icon={UserCheck} tone="primary" />
                  </Link>
                  <Link to="/admin/webinars">
                    <Metric label="Upcoming Webinars" value={String(summary.upcomingWebinarsCount)} icon={Video} tone="info" />
                  </Link>
                </div>
              )}
            </section>

            <Card>
              <CardHeader title="Needs Attention" subtitle={attentionRows.length > 0 ? `${attentionRows.length} item${attentionRows.length === 1 ? '' : 's'} need a look` : undefined} />
              <CardContent className="divide-y divide-border">
                {attentionLoading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <Skeleton key={i} className="h-14 w-full" />
                    ))}
                  </div>
                ) : attentionRows.length === 0 ? (
                  <p className="py-6 text-center text-sm text-fg-muted">Nothing needs your attention right now.</p>
                ) : (
                  attentionRows.map((item) => (
                    <Link key={item.title} to={item.to} className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-danger-tint text-danger-strong">
                        <item.icon className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-fg">{item.title}</p>
                        <p className="truncate text-xs text-fg-muted">{item.description}</p>
                      </div>
                      <span className="shrink-0 text-xs font-medium text-primary">{item.actionLabel}</span>
                    </Link>
                  ))
                )}
              </CardContent>
            </Card>
          </>
        )}
      </PageContainer>
    </>
  )
}

function HierarchyNode({ icon: Icon, label, count }: { icon: LucideIcon; label: string; count?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-fg-muted">
      <Icon className="size-3.5 text-fg-subtle" strokeWidth={1.75} />
      {label}
      {count !== undefined && <span className="text-fg-subtle">&middot; {count}</span>}
    </span>
  )
}

interface NetworkStat {
  label: string
  value: string
}

function NetworkModuleCard({
  to,
  icon: Icon,
  title,
  description,
  stats,
  revenue,
  cta,
}: {
  to: string
  icon: LucideIcon
  title: string
  description: string
  stats: NetworkStat[]
  revenue: number
  cta: string
}) {
  return (
    <Link
      to={to}
      className="group block rounded-2xl border border-border bg-surface p-5 shadow-sm transition-all duration-150 hover:border-border-strong hover:shadow-md sm:p-6"
    >
      <div className="flex items-center gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-tint text-primary">
          <Icon className="size-5" />
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-fg">{title}</p>
          <p className="truncate text-xs text-fg-muted">{description}</p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-3 border-t border-border pt-4">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0">
            <p className="truncate text-lg font-semibold tracking-tight text-fg">{s.value}</p>
            <p className="truncate text-[11px] text-fg-muted">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
        <span className="text-sm font-semibold text-success-strong">{formatCurrency(revenue, { compact: true })} collected</span>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
          {cta}
          <ArrowRight className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  )
}
