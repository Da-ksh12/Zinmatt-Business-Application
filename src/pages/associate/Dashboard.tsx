import { useMemo, useState } from 'react'
import { Clock, Landmark, TrendingUp, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ActivityItem } from '@/components/domain/ActivityItem'
import { NewPaymentsCard } from '@/components/domain/NewPaymentsCard'
import { EarningsOverview, LeaderboardCard, MyRankingCard, PromoBannerStrip, WorkPills, type WorkPill } from '@/components/domain/home/HomeBlocks'
import { TodayAgenda, type AgendaEntry } from '@/components/domain/TodayAgenda'
import { UpcomingWork } from '@/components/domain/UpcomingWork'
import { LeadRow } from '@/components/domain/LeadRow'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { mockApi } from '@/services/mockApi'
import { useAuthStore, useCurrentUser } from '@/store/authStore'
import { formatCurrency, formatRelativeTime, istToday } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getPaymentCollectionSummary, searchPaymentExpectations } from '@/services/paymentExpectations/paymentExpectationService'
import { getCallMetrics } from '@/services/calling/callingService'
import { getRevenueAnalytics, listOrganizationActivity } from '@/services/admin/adminAnalyticsService'
import { getAssociateHome, getHomeBanner } from '@/services/home/homeService'
import type { AssociateDashboardSummary } from '@/services/api'

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

function todayStr() {
  return istToday()
}

export function AssociateDashboard() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const currentUser = useCurrentUser()
  const [moneyTick, setMoneyTick] = useState(0)
  usePaymentRealtime(() => setMoneyTick((k) => k + 1), associateId)
  const { data: mockSummary, loading: mockLoading } = useAsync(
    () => (isSupabaseConfigured ? Promise.resolve(null) : mockApi.getDashboardSummary(associateId)),
    [associateId],
  )
  const { data: leads } = useAsync(() => mockApi.listLeads({ associateId }), [associateId])
  const { data: students } = useAsync(() => mockApi.listStudents({ associateId }), [associateId, moneyTick])
  const { data: followUpsToday } = useAsync(() => mockApi.listFollowUps({ bucket: 'today', associateId }), [associateId])
  const { data: followUpsUpcoming } = useAsync(() => mockApi.listFollowUps({ bucket: 'upcoming', associateId }), [associateId])
  const { data: upcomingWebinars } = useAsync(() => mockApi.listWebinars({ status: 'upcoming' }), [])
  const { data: mockActivity } = useAsync(() => (isSupabaseConfigured ? Promise.resolve(null) : mockApi.listActivity(5)), [])
  // Added up by the database (after refunds), not from a capped list of rows.
  const { data: monthRevenue } = useAsync(() => {
    if (!isSupabaseConfigured) return Promise.resolve(null)
    const now = new Date()
    const dateFrom = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    return getRevenueAnalytics({ dateFrom, associateIds: [associateId] })
  }, [associateId, moneyTick])
  const { data: realActivity } = useAsync(
    () => (isSupabaseConfigured ? listOrganizationActivity({ pageSize: 40 }) : Promise.resolve(null)),
    [],
  )
  const { data: collectionSummary, loading: collectionLoading } = useAsync(
    () => (isSupabaseConfigured ? getPaymentCollectionSummary(associateId) : Promise.resolve(null)),
    [associateId],
  )
  const { data: collectionsToday } = useAsync(
    () => (isSupabaseConfigured ? searchPaymentExpectations({ bucket: 'today', associateId }) : Promise.resolve([])),
    [associateId],
  )
  const { data: callMetrics } = useAsync(
    () => (isSupabaseConfigured ? getCallMetrics(associateId) : Promise.resolve(null)),
    [associateId],
  )

  const { data: home, loading: homeLoading } = useAsync(
    () => (isSupabaseConfigured ? getAssociateHome().catch(() => null) : Promise.resolve(null)),
    [associateId, moneyTick],
  )
  const { data: banner } = useAsync(() => (isSupabaseConfigured ? getHomeBanner().catch(() => null) : Promise.resolve(null)), [])
  const { data: waitingPayments } = useAsync(
    () => (isSupabaseConfigured ? mockApi.listUnreconciledPayments(associateId) : Promise.resolve([])),
    [associateId, moneyTick],
  )

  // Real mode: every figure is computed from this associate's own real rows
  // (never the demo summary, never an invented growth %).
  const summary = useMemo<AssociateDashboardSummary | null>(() => {
    if (!isSupabaseConfigured) return mockSummary ?? null
    if (!leads || !students || !monthRevenue) return null
    const converted = leads.filter((l) => l.status === 'converted').length
    return {
      associate: currentUser,
      revenueThisMonth: monthRevenue.totalCollected,
      revenueGrowthPct: 0,
      studentsConverted: students.length,
      studentsConvertedDelta: 0,
      callsMade: callMetrics?.callsInitiated ?? 0,
      callsMadeDelta: 0,
      conversionRate: leads.length ? Math.round((converted / leads.length) * 1000) / 10 : 0,
      conversionRateDelta: 0,
      commissionEarned: 0,
      activeLeads: leads.filter((l) => l.status !== 'converted' && l.status !== 'not_interested').length,
      followUpsToday: followUpsToday?.length ?? 0,
      emiDueThisWeek: 0,
      nextWebinar: (upcomingWebinars ?? [])[0],
    }
  }, [mockSummary, leads, students, monthRevenue, callMetrics, currentUser, followUpsToday, upcomingWebinars])
  const loading = isSupabaseConfigured ? summary === null : mockLoading
  const myRecentActivity = useMemo(
    () => (realActivity?.items ?? []).filter((a) => a.actorId === associateId).slice(0, 5),
    [realActivity, associateId],
  )

  const hotLeads = useMemo(
    () => (leads ?? []).filter((l) => l.temperature === 'hot' && l.status !== 'converted' && l.status !== 'not_interested'),
    [leads],
  )

  const emiDueTodayOrOverdue = useMemo(() => {
    const today = todayStr()
    return (students ?? [])
      .flatMap((s) => s.installments.map((i) => ({ student: s.name, studentId: s.id, installment: i })))
      .filter(({ installment }) => installment.status === 'overdue' || (installment.status === 'due' && installment.dueDate <= today))
  }, [students])

  const emiUpcoming = useMemo(() => {
    return (students ?? [])
      .flatMap((s) => s.installments.map((i) => ({ student: s.name, studentId: s.id, installment: i })))
      .filter(({ installment }) => installment.status === 'upcoming')
      .sort((a, b) => new Date(a.installment.dueDate).getTime() - new Date(b.installment.dueDate).getTime())
      .slice(0, 3)
  }, [students])

  const pills = useMemo<WorkPill[]>(() => {
    const list: WorkPill[] = [
      { label: 'Calls to make', count: summary?.activeLeads ?? 0, to: '/app/calls' },
      { label: 'Follow-ups', count: followUpsToday?.length ?? 0, to: '/app/follow-ups' },
    ]
    if (hotLeads.length > 0) list.push({ label: 'Hot leads', count: hotLeads.length, to: '/app/leads?temp=hot' })
    if (emiDueTodayOrOverdue.length > 0) list.push({ label: 'EMI collections', count: emiDueTodayOrOverdue.length, to: '/app/payments' })
    if ((waitingPayments ?? []).length > 0) list.push({ label: 'Payments to enroll', count: (waitingPayments ?? []).length, to: '/app/payments', tone: 'attention' })
    return list
  }, [summary, followUpsToday, hotLeads, emiDueTodayOrOverdue, waitingPayments])

  const agendaEntries = useMemo<AgendaEntry[]>(() => {
    const entries: AgendaEntry[] = []

    for (const f of followUpsToday ?? []) {
      const lead = (leads ?? []).find((l) => l.id === f.leadId)
      const isHot = lead?.temperature === 'hot'
      entries.push({
        id: `f-${f.id}`,
        time: f.time,
        title: f.personName,
        badgeLabel: isHot ? 'Hot Lead' : f.studentId ? 'Student' : 'Follow-up',
        badgeTone: isHot ? 'danger' : f.priority === 'high' ? 'warning' : 'info',
        detail: f.notes ?? f.reason,
        actionLabel: 'Call',
        href: `tel:${f.phone.replace(/\s+/g, '')}`,
      })
    }

    for (const { student, studentId, installment } of emiDueTodayOrOverdue) {
      entries.push({
        id: `emi-${studentId}-${installment.id}`,
        title: student,
        badgeLabel: installment.status === 'overdue' ? 'EMI Overdue' : 'EMI Due',
        badgeTone: installment.status === 'overdue' ? 'danger' : 'warning',
        detail: formatCurrency(installment.amount),
        actionLabel: 'Open Student',
        to: `/app/students/${studentId}`,
      })
    }

    for (const pe of collectionsToday ?? []) {
      entries.push({
        id: `collection-${pe.id}`,
        title: pe.studentName ?? 'Student',
        badgeLabel: 'Payment Collection',
        badgeTone: pe.isOverdue ? 'danger' : 'primary',
        detail: pe.expectedAmount ? `Collect ${formatCurrency(pe.expectedAmount)}` : 'Payment follow-up due',
        actionLabel: 'Collect',
        to: `/app/students/${pe.studentId}`,
      })
    }

    if (summary?.nextWebinar && summary.nextWebinar.date === todayStr()) {
      const assigned = (leads ?? []).filter((l) => l.webinarId === summary.nextWebinar!.id).length
      entries.push({
        id: `webinar-${summary.nextWebinar.id}`,
        time: summary.nextWebinar.time,
        title: summary.nextWebinar.title,
        badgeLabel: 'Webinar',
        badgeTone: 'primary',
        detail: `${assigned} leads assigned`,
        actionLabel: 'View Webinar',
        to: `/app/webinars/${summary.nextWebinar.id}`,
      })
    }

    // Hot leads without a scheduled follow-up today still need a call — surface them without a time slot.
    const followUpLeadIds = new Set((followUpsToday ?? []).map((f) => f.leadId).filter(Boolean))
    for (const lead of hotLeads) {
      if (followUpLeadIds.has(lead.id)) continue
      entries.push({
        id: `hot-${lead.id}`,
        title: lead.name,
        badgeLabel: 'Hot Lead',
        badgeTone: 'danger',
        detail: lead.notes ?? `From ${lead.source}`,
        actionLabel: 'Call',
        href: `tel:${lead.phone.replace(/\s+/g, '')}`,
      })
    }

    return entries.sort((a, b) => {
      if (!a.time && !b.time) return 0
      if (!a.time) return 1
      if (!b.time) return -1
      return a.time.localeCompare(b.time)
    })
  }, [followUpsToday, emiDueTodayOrOverdue, collectionsToday, summary, leads, hotLeads])

  const recentLeads = useMemo(() => {
    return [...(leads ?? [])]
      .sort((a, b) => {
        const aDate = new Date(a.lastContact ?? a.createdDate).getTime()
        const bDate = new Date(b.lastContact ?? b.createdDate).getTime()
        return bDate - aDate
      })
      .slice(0, 5)
  }, [leads])

  return (
    <>
      <Header title="Dashboard" />
      <PageContainer className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <h2 className="text-xl font-semibold tracking-tight text-fg sm:text-2xl">
            {greeting()}, {(isSupabaseConfigured ? currentUser.name : summary?.associate.name)?.split(' ')[0] || '…'}
          </h2>
          {loading ? <Skeleton className="h-8 w-56 rounded-full" /> : <WorkPills pills={pills} />}
        </div>

        {isSupabaseConfigured && <PromoBannerStrip banner={banner} />}

        {/* A payment that finance or Razorpay recorded, waiting for the student to be enrolled. */}
        {isSupabaseConfigured && <NewPaymentsCard associateScope={associateId} refreshKey={moneyTick} onChanged={() => setMoneyTick((k) => k + 1)} />}

        {isSupabaseConfigured && (
          <>
            <EarningsOverview home={home} loading={homeLoading} />
            {!(home?.leaderboardHidden) && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[65fr_35fr]">
                <LeaderboardCard home={home} loading={homeLoading} />
                <MyRankingCard home={home} loading={homeLoading} callsToday={callMetrics?.callsInitiated ?? 0} followUpsToday={followUpsToday?.length ?? 0} />
              </div>
            )}
          </>
        )}

        {isSupabaseConfigured && (
          <div>
            <p className="mb-2.5 px-1 text-[15px] font-semibold text-fg">Payment Collection</p>
            {collectionLoading ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-24 rounded-2xl" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <Metric label="Expected Today" value={formatCurrency(collectionSummary?.expectedToday ?? 0, { compact: true })} icon={Clock} tone="primary" />
                <Metric label="Overdue" value={formatCurrency(collectionSummary?.overdue ?? 0, { compact: true })} icon={Landmark} tone="danger" />
                <Metric label="Upcoming" value={formatCurrency(collectionSummary?.upcoming ?? 0, { compact: true })} icon={TrendingUp} tone="warning" />
                <Metric label="Collected Today" value={formatCurrency(collectionSummary?.collectedToday ?? 0, { compact: true })} icon={Wallet} tone="success" />
              </div>
            )}
          </div>
        )}

        <Card>
          <CardHeader title="Today" subtitle="Your schedule, in order" />
          <CardContent>{loading ? <Skeleton className="h-40 w-full" /> : <TodayAgenda entries={agendaEntries} />}</CardContent>
        </Card>

        <Card>
          <CardHeader title="Recent Leads" subtitle="Latest activity in your pipeline" />
          <CardContent>
            {loading ? (
              <Skeleton className="h-56 w-full" />
            ) : recentLeads.length === 0 ? (
              <EmptyState icon={Users} title="No leads yet" description="Import a CSV or add your first lead to get started." />
            ) : (
              recentLeads.map((lead) => <LeadRow key={lead.id} lead={lead} />)
            )}
          </CardContent>
        </Card>

        <div>
          <p className="mb-2.5 px-1 text-[15px] font-semibold text-fg">Upcoming Work</p>
          <UpcomingWork
            followUps={(followUpsUpcoming ?? []).slice(0, 3)}
            webinars={(upcomingWebinars ?? []).slice(0, 3)}
            emi={emiUpcoming}
          />
        </div>

        <Card>
          <CardHeader title="Recent Activity" subtitle="Across your workspace" />
          <CardContent className="divide-y divide-border">
            {isSupabaseConfigured ? (
              myRecentActivity.length === 0 ? (
                <p className="py-4 text-sm text-fg-muted">No activity yet — it will appear here as you work.</p>
              ) : (
                myRecentActivity.map((a) => (
                  <div key={a.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg">{a.detail ?? a.action}</p>
                      {a.entityName && <p className="truncate text-xs text-fg-muted">{a.entityName}</p>}
                    </div>
                    <span className="shrink-0 text-xs text-fg-subtle">{formatRelativeTime(a.createdAt)}</span>
                  </div>
                ))
              )
            ) : (
              mockActivity?.map((event) => <ActivityItem key={event.id} event={event} />)
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
