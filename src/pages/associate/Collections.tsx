import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertCircle, Landmark, MessageCircle, Phone, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { useAuthStore } from '@/store/authStore'
import { formatCurrency, formatDate } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getPaymentCollectionSummary, logWhatsappInitiated, searchPaymentExpectations } from '@/services/paymentExpectations/paymentExpectationService'
import { listMessageTemplates } from '@/services/notifications/notificationService'
import { buildMessage, openWhatsApp } from '@/lib/whatsappShare'
import type { PaymentExpectation } from '@/data/types'

const BUCKETS: { value: NonNullable<Parameters<typeof searchPaymentExpectations>[0]>['bucket']; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'upcoming_7', label: 'Next 7 Days' },
  { value: 'upcoming_30', label: 'Next 30 Days' },
  { value: 'overdue', label: 'Overdue' },
]

/** Upcoming/Overdue Collections (brief sections 15/16/17) -- one screen,
 * reused across both portals the same way Phase 4/5 reused Webinars.tsx/
 * FollowUps.tsx: an associate sees only their own authorized rows via RLS,
 * an admin sees the organization. This is an operational queue, sorted by
 * urgency -- never a per-associate performance ranking. */
export function CollectionsPage() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const basePath = useBasePath()
  // Until a tab is chosen, open on the most pressing one with money in it
  // rather than on an empty "Overdue".
  const [picked, setBucket] = useState<NonNullable<Parameters<typeof searchPaymentExpectations>[0]>['bucket'] | null>(null)
  const { data: summary } = useAsync(
    () => (isSupabaseConfigured ? getPaymentCollectionSummary(isAdmin ? undefined : associateId) : Promise.resolve(null)),
    [associateId, isAdmin],
  )
  const bucket = picked ?? (!summary || summary.overdue > 0 ? 'overdue' : summary.expectedToday > 0 ? 'today' : summary.upcoming > 0 ? 'upcoming_30' : 'overdue')
  const [sort, setSort] = useState<'expected_date_asc' | 'amount_desc' | 'days_overdue_desc'>('expected_date_asc')
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const { data: expectations, loading } = useAsync(
    () =>
      isSupabaseConfigured
        ? searchPaymentExpectations({ bucket, associateId: isAdmin ? undefined : associateId, associateIds: isAdmin ? orgAssociateIds : undefined, sort })
        : Promise.resolve([]),
    [bucket, sort, associateId, isAdmin, orgAssociateIds],
  )
  const { data: templates } = useAsync(() => (isSupabaseConfigured ? listMessageTemplates() : Promise.resolve(null)), [])

  function handleWhatsApp(pe: PaymentExpectation) {
    if (pe.studentPhone) {
      const message = buildMessage(
        templates,
        'PAYMENT_REMINDER',
        { student_name: pe.studentName, course_name: pe.courseName, batch_name: pe.batchName, amount: pe.expectedAmount ? formatCurrency(pe.expectedAmount) : undefined, due_date: formatDate(pe.expectedDate) },
        `Hi ${pe.studentName ?? ''}, this is a reminder regarding your Zinmatt payment${pe.expectedAmount ? ` of ${formatCurrency(pe.expectedAmount)}` : ''}.`,
      )
      openWhatsApp(pe.studentPhone, message)
    }
    logWhatsappInitiated({ studentId: pe.studentId }).catch(() => {})
  }

  return (
    <>
      <Header title="Collections" subtitle={isAdmin ? 'Across all associates' : undefined} />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Landmark} title="Requires Supabase" description="Payment collections need a real backend connection." />
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Tabs value={bucket ?? 'overdue'} onChange={(v) => setBucket(v as typeof bucket)} options={BUCKETS as { value: string; label: string }[]} />
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as typeof sort)}
                className="h-10 rounded-[10px] border border-border bg-surface px-3 text-sm text-fg"
              >
                <option value="expected_date_asc">Expected date</option>
                <option value="days_overdue_desc">Days overdue</option>
                <option value="amount_desc">Amount</option>
              </select>
            </div>

            {isAdmin && <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />}

            <Card>
              <CardContent className="divide-y divide-border">
                {loading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : (expectations ?? []).length === 0 ? (
                  <EmptyState icon={Wallet} title="Nothing here" description="No expected collections in this range." />
                ) : (
                  (expectations ?? []).map((pe) => (
                    <div key={pe.id} className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <Link to={`${basePath}/students/${pe.studentId}`} className="truncate text-sm font-medium text-fg hover:underline">
                            {pe.studentName}
                          </Link>
                          {pe.isOverdue && (
                            <Badge tone="danger">
                              <AlertCircle className="size-3" /> OVERDUE
                            </Badge>
                          )}
                          {isAdmin && pe.associateId && <span className="text-xs text-fg-subtle">· associate assigned</span>}
                        </div>
                        <p className="truncate text-xs text-fg-muted">
                          {pe.courseName} {pe.batchName ? `· ${pe.batchName}` : ''} · {pe.studentPhone}
                        </p>
                        <p className="text-xs text-fg-subtle">
                          Expected {formatDate(pe.expectedDate)}
                          {pe.isOverdue ? ` · ${pe.daysOverdue} day${pe.daysOverdue === 1 ? '' : 's'} overdue` : ''}
                          {pe.lastPaymentAt ? ` · Last payment ${formatDate(pe.lastPaymentAt)}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-sm font-semibold text-fg">
                          {pe.expectedAmount ? formatCurrency(pe.expectedAmount) : '(amount not decided)'}
                        </span>
                        <a href={`tel:${pe.studentPhone?.replace(/\s+/g, '')}`} className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted hover:text-fg">
                          <Phone className="size-4" />
                        </a>
                        <button
                          onClick={() => handleWhatsApp(pe)}
                          className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted hover:text-fg"
                        >
                          <MessageCircle className="size-4" />
                        </button>
                      </div>
                    </div>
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
