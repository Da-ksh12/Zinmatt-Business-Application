import { CashfreeButton } from '@/components/domain/CashfreeLinkModal'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Clock, RefreshCcw, TrendingUp, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Metric } from '@/components/ui/Metric'
import { Badge } from '@/components/ui/Badge'
import { Progress } from '@/components/ui/Progress'
import { Skeleton } from '@/components/ui/Skeleton'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { EmptyState } from '@/components/ui/EmptyState'
import { Avatar } from '@/components/ui/Avatar'
import { NewPaymentsCard } from '@/components/domain/NewPaymentsCard'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { getRevenueAnalytics } from '@/services/admin/adminAnalyticsService'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useBasePath } from '@/hooks/useBasePath'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { paymentStatusMeta } from '@/lib/status'
import { cn, formatCurrency, formatDate } from '@/lib/utils'

export function PaymentsPage() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const basePath = useBasePath()
  const [refreshKey, setRefreshKey] = useState(0)
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)
  const overdueRef = useRef<HTMLDivElement>(null)
  const pendingRef = useRef<HTMLDivElement>(null)
  const transactionsRef = useRef<HTMLDivElement>(null)

  const scopeAssociateId = isAdmin ? (orgAssociateIds ?? undefined) : associateId

  const bumpRefresh = useCallback(() => setRefreshKey((k) => k + 1), [])
  // A new Razorpay payment (webhook or the admin's manual reconcile) fires
  // app.emit_payment_event -- this refetches automatically the moment that
  // broadcast arrives, no page reload needed. The button below is the
  // explicit fallback for whenever a delivery doesn't happen (e.g. the
  // webhook itself is misconfigured, as it was until 2026-09-23).
  usePaymentRealtime(bumpRefresh, isAdmin ? null : associateId)

  // Collected totals are added up by the database, after refunds.
  const { data: collected } = useAsync(async () => {
    if (!isSupabaseConfigured) return null
    const now = new Date()
    const dateFrom = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    const associateIds = typeof scopeAssociateId === 'string' ? [scopeAssociateId] : scopeAssociateId
    const [all, month] = await Promise.all([getRevenueAnalytics({ associateIds }), getRevenueAnalytics({ associateIds, dateFrom })])
    return { total: all.totalCollected, month: month.totalCollected }
  }, [scopeAssociateId, refreshKey])

  function scrollTo(ref: typeof overdueRef) {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const { data: students, loading: studentsLoading } = useAsync(
    () => mockApi.listStudents({ associateId: isAdmin ? undefined : associateId, associateIds: isAdmin ? orgAssociateIds : undefined }),
    [associateId, isAdmin, orgAssociateIds, refreshKey],
  )
  // Balances are per course: a person with two courses owes on each.
  const courseRows = useMemo(
    () => (students ?? []).flatMap((s) => (s.enrollments?.length ? s.enrollments.map((e) => ({ ...s, ...e })) : [s])),
    [students],
  )
  const overdue = useMemo(() => courseRows.filter((s) => s.paymentStatus === 'overdue'), [courseRows])
  const pending = useMemo(() => courseRows.filter((s) => s.paymentStatus === 'partial' || s.paymentStatus === 'pending'), [courseRows])

  const totals = useMemo(
    () => ({
      totalCollected: collected?.total ?? 0,
      thisMonth: collected?.month ?? 0,
      pendingCollection: courseRows.filter((s) => s.paymentStatus !== 'refunded').reduce((sum, s) => sum + (s.courseFee - s.amountPaid), 0),
      overdueCount: overdue.length,
    }),
    [collected, courseRows, overdue],
  )

  return (
    <>
      <Header
        title="Payments"
        subtitle={isAdmin ? 'Across all associates' : undefined}
        actions={
          <div className="flex items-center gap-2">
            <CashfreeButton onPaid={bumpRefresh} />
            <Button
              variant="secondary"
              size="icon"
              onClick={bumpRefresh}
              disabled={studentsLoading}
              aria-label="Refresh payments"
            >
              <RefreshCcw className={cn('size-4', studentsLoading && 'animate-spin')} />
            </Button>
          </div>
        }
      />
      <PageContainer className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <button onClick={() => scrollTo(transactionsRef)} className="text-left transition-transform hover:-translate-y-0.5">
            <Metric label="Total Collected" value={formatCurrency(totals.totalCollected, { compact: true })} icon={Wallet} tone="success" />
          </button>
          <button onClick={() => scrollTo(transactionsRef)} className="text-left transition-transform hover:-translate-y-0.5">
            <Metric label="This Month" value={formatCurrency(totals.thisMonth, { compact: true })} icon={TrendingUp} tone="primary" />
          </button>
          <button onClick={() => scrollTo(pendingRef)} className="text-left transition-transform hover:-translate-y-0.5">
            <Metric label="Pending Collection" value={formatCurrency(totals.pendingCollection, { compact: true })} icon={Clock} tone="warning" />
          </button>
          <button onClick={() => scrollTo(overdueRef)} className="text-left transition-transform hover:-translate-y-0.5" disabled={overdue.length === 0}>
            <Metric label="Overdue EMIs" value={String(totals.overdueCount)} icon={AlertCircle} tone="danger" />
          </button>
        </div>

        {isAdmin && <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />}

        <NewPaymentsCard associateScope={scopeAssociateId} refreshKey={refreshKey} onChanged={bumpRefresh} />

        {overdue.length > 0 && (
          <Card ref={overdueRef} className="scroll-mt-20 border-danger/20 bg-danger-tint">
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 text-danger-strong">
                <AlertCircle className="size-4" />
                <p className="text-sm font-semibold">Overdue EMIs — {overdue.length} student{overdue.length > 1 ? 's' : ''}</p>
              </div>
              {overdue.map((s) => {
                const overdueInstallment = s.installments.find((i) => i.status === 'overdue')
                return (
                  <Link key={s.studentCourseId ?? s.id} to={`${basePath}/students/${s.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-surface px-3.5 py-2.5">
                    <div className="flex items-center gap-3">
                      <Avatar name={s.name} size="sm" />
                      <div>
                        <p className="text-sm font-medium text-fg">{s.name}</p>
                        <p className="text-xs text-fg-muted">Due since {overdueInstallment ? formatDate(overdueInstallment.dueDate) : '—'}</p>
                      </div>
                    </div>
                    <span className="text-sm font-semibold text-danger-strong">{formatCurrency(overdueInstallment?.amount ?? 0, { compact: true })}</span>
                  </Link>
                )
              })}
            </CardContent>
          </Card>
        )}

        <Card ref={pendingRef} className="scroll-mt-20">
          <CardHeader title="Pending Payments" subtitle={`${pending.length} students`} />
          <CardContent className="divide-y divide-border">
            {studentsLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : pending.length === 0 ? (
              <EmptyState icon={Wallet} title="Nothing pending" description="Everyone's payments are up to date." />
            ) : (
              pending.map((s) => {
                const statusMeta = paymentStatusMeta[s.paymentStatus]
                return (
                  <Link key={s.studentCourseId ?? s.id} to={`${basePath}/students/${s.id}`} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium text-fg">{s.name}</p>
                        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                      </div>
                      <div className="mt-1.5 max-w-xs">
                        <Progress value={s.amountPaid} max={s.courseFee} tone={s.paymentStatus === 'overdue' ? 'danger' : 'warning'} />
                      </div>
                    </div>
                    <span className="shrink-0 text-sm text-fg-muted">
                      {formatCurrency(s.amountPaid, { compact: true })} / {formatCurrency(s.courseFee, { compact: true })}
                    </span>
                  </Link>
                )
              })
            )}
          </CardContent>
        </Card>

        <div ref={transactionsRef} className="scroll-mt-20 space-y-3">
          <h2 className="px-1 text-[15px] font-semibold text-fg">Payments</h2>
          <PaymentLedgerList showHierarchy={false} rowBasePath="/app" />
        </div>
      </PageContainer>
    </>
  )
}
