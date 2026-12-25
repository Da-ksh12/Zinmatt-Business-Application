import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Undo2 } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/Input'
import { PersonPicker } from '@/components/domain/PersonPicker'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { BackLink } from '@/components/ui/BackLink'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { RefundBadge } from '@/components/domain/RefundBadge'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getStudentRefundProfile } from '@/services/finance/financeService'
import { REFUND_STATUS_LABEL, requestRefund } from '@/services/operations/operationsService'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { Student } from '@/data/types'

/** New refund request: pick the student, review their money, enter the amount
 * and reason. Used by the associate, admin and finance panels. */
export function FinanceRefundMark() {
  const navigate = useNavigate()
  const basePath = useBasePath()
  const role = useOrgRole()
  const admin = role === 'admin' || role === 'super_admin'
  // Only an admin can refund after the window; it then goes straight to finance.
  const [late, setLate] = useState(false)
  const addToast = useUiStore((s) => s.addToast)
  const [student, setStudent] = useState<Student | null>(null)
  // A student with several courses is refunded course by course.
  const [courseChoice, setCourseChoice] = useState<string | undefined>(undefined)
  const studentCourseId = courseChoice ?? student?.studentCourseId
  const [refreshKey, setRefreshKey] = useState(0)
  const [refundOpen, setRefundOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)

  const { data: profile, loading: profileLoading } = useAsync(
    () => (isSupabaseConfigured && studentCourseId ? getStudentRefundProfile(studentCourseId) : Promise.resolve(null)),
    [studentCourseId, refreshKey],
  )

  const refundStatus: 'none' | 'partially_refunded' | 'refunded' = !profile || profile.totalRefunded <= 0 ? 'none' : profile.netPaid <= 0.01 ? 'refunded' : 'partially_refunded'

  const inWindow = profile?.refundable ?? 0
  const afterWindow = profile?.refundableTotal ?? 0
  const useLate = admin && (late || inWindow <= 0)
  const max = useLate ? afterWindow : inWindow

  // Filled with everything that can still be refunded; lower it for part.
  function openRefund() {
    setLate(false)
    const start = inWindow > 0 ? inWindow : admin ? afterWindow : 0
    setAmount(start > 0 ? String(start) : '')
    setRefundOpen(true)
  }

  async function handleRefund() {
    if (!studentCourseId) return
    const amountNum = Number(amount)
    if (!amountNum || amountNum <= 0) {
      addToast({ title: 'Enter a valid refund amount', variant: 'danger' })
      return
    }
    if (profile && amountNum > max) {
      addToast({ title: 'Amount exceeds what can be refunded', description: `Only ${formatCurrency(max)} can be refunded.`, variant: 'danger' })
      return
    }
    if (!reason.trim()) {
      addToast({ title: 'Give a reason for the refund', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const sent = await requestRefund(studentCourseId, amountNum, reason, useLate)
      addToast({ title: REFUND_STATUS_LABEL[sent.status], description: `${formatCurrency(amountNum)} · the request is in the Refunds list.`, variant: 'success' })
      setAmount('')
      setReason('')
      setRefundOpen(false)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not send the request', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Header title="Refund request" subtitle="Find the student, check what can be refunded, then send it for approval" />
      <PageContainer className="max-w-2xl space-y-5">
        <BackLink label="Back to refunds" onClick={() => navigate(`${basePath}/refunds`)} />

        {!isSupabaseConfigured ? (
          <EmptyState icon={Undo2} title="Requires Supabase" description="Refunds need a real backend connection." />
        ) : (
          <>
            {!student && (
              <Card>
                <CardHeader title="Find the student" />
                <CardContent>
                  <PersonPicker
                    onPick={(p) => {
                      setStudent(p.student ?? null)
                      setCourseChoice(undefined)
                    }}
                  />
                </CardContent>
              </Card>
            )}

            {student && (student.enrollments?.length ?? 0) > 1 && (
              <div className="flex flex-wrap gap-2">
                {student.enrollments!.map((e) => (
                  <Button key={e.studentCourseId} size="sm" variant={e.studentCourseId === studentCourseId ? 'primary' : 'secondary'} onClick={() => setCourseChoice(e.studentCourseId)}>
                    {e.courseName}
                  </Button>
                ))}
              </div>
            )}

            {student && (profileLoading || !profile) ? (
              <div className="space-y-4">
                <Skeleton className="h-32 w-full rounded-2xl" />
                <Skeleton className="h-48 w-full rounded-2xl" />
              </div>
            ) : student && profile ? (
              <>
                <Card>
                  <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <Avatar name={profile.studentName} size="lg" />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold text-fg">{profile.studentName}</h2>
                          {refundStatus !== 'none' && <RefundBadge status={refundStatus} compact />}
                        </div>
                        <p className="text-sm text-fg-muted">{profile.studentPhone}</p>
                        <p className="text-xs text-fg-subtle">
                          {profile.associateName ?? 'Unassigned'} · {profile.courseName}
                          {profile.batchName ? ` · ${profile.batchName}` : ''}
                        </p>
                      </div>
                    </div>
                    <button onClick={() => setStudent(null)} className="text-xs font-medium text-primary hover:underline">
                      Change student
                    </button>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader title="Financial summary" />
                  <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <SummaryStat label="Course fee" value={formatCurrency(profile.courseFee, { compact: true })} />
                    <SummaryStat label="Total paid" value={formatCurrency(profile.totalPaid, { compact: true })} tone="success" />
                    <SummaryStat label="Total refunded" value={formatCurrency(profile.totalRefunded, { compact: true })} tone={profile.totalRefunded > 0 ? 'danger' : undefined} />
                    <SummaryStat label="Net paid" value={formatCurrency(profile.netPaid, { compact: true })} tone="success" />
                  </CardContent>
                  <CardContent className="border-t border-border pt-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-fg-muted">Remaining balance</span>
                      <span className="font-semibold text-fg">{formatCurrency(profile.remaining)}</span>
                    </div>
                  </CardContent>
                </Card>

                <Button onClick={openRefund} disabled={inWindow <= 0 && !(admin && afterWindow > 0)} className="w-full">
                  <Undo2 className="size-4" /> Request refund
                </Button>
                <p className="text-center text-xs text-fg-subtle">
                  {profile.refundable > 0
                    ? `${formatCurrency(profile.refundable)} can be refunded${profile.refundableUntil ? ` (window closes ${formatDate(profile.refundableUntil, { withTime: true })} at the latest)` : ''}.`
                    : profile.netPaid > 0
                      ? admin
                        ? 'The refund window has closed. As an admin you can still refund; it goes straight to finance.'
                        : 'The refund window has closed for this course. Only an admin can refund now.'
                      : 'Everything received for this course has been refunded.'}
                </p>

                <Card>
                  <CardHeader title={`Payment history (${profile.payments.length})`} />
                  <CardContent className="divide-y divide-border">
                    {profile.payments.length === 0 ? (
                      <p className="py-4 text-center text-sm text-fg-muted">No payments recorded yet.</p>
                    ) : (
                      profile.payments.map((p) => (
                        <div key={p.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                          <div>
                            <p className="text-sm font-medium text-fg">{formatCurrency(p.amount)}</p>
                            <p className="text-xs text-fg-muted">
                              {formatDate(p.occurredAt, { withTime: true })} · {paymentModeLabel(p.method)}
                              {p.provider === 'razorpay' ? ' · Razorpay' : ''}
                            </p>
                          </div>
                          {p.refundedAmount > 0 && <Badge tone="danger">{formatCurrency(p.refundedAmount)} refunded</Badge>}
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader title={`Refund history (${profile.refunds.length})`} />
                  <CardContent className="divide-y divide-border">
                    {profile.refunds.length === 0 ? (
                      <p className="py-4 text-center text-sm text-fg-muted">No refunds processed for this student yet.</p>
                    ) : (
                      profile.refunds.map((r) => (
                        <div key={r.id} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="text-sm font-medium text-danger-strong">{formatCurrency(r.amount)}</p>
                          <p className="truncate text-xs text-fg-muted">{r.reason ?? 'No reason given'}</p>
                          <p className="text-xs text-fg-subtle">
                            {r.refundedAt ? formatDate(r.refundedAt, { withTime: true }) : ''} · By {r.refundedByName ?? 'Unknown'}
                          </p>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </>
            ) : null}
          </>
        )}
      </PageContainer>

      <Modal
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        title="Request a refund"
        subtitle={profile?.studentName}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefundOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleRefund} loading={submitting}>
              {useLate ? 'Send to finance' : 'Send for approval'}
            </Button>
          </>
        }
      >
        {profile && (
          <div className="space-y-4">
            <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
              <div className="flex justify-between text-fg-muted">
                <span>Net paid</span>
                <span className="font-medium text-success-strong">{formatCurrency(profile.netPaid)}</span>
              </div>
              <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold text-fg">
                <span>{useLate ? 'Max refundable (after the window)' : 'Max refundable (inside the window)'}</span>
                <span>{formatCurrency(max)}</span>
              </div>
            </div>
            {admin && inWindow > 0 && afterWindow > inWindow && (
              <label className="flex items-center gap-2 text-sm text-fg">
                <input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} className="size-4 rounded border-border-strong" />
                Include payments past the refund window (admin only)
              </label>
            )}
            <Input label="Refund amount (₹)" type="number" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Textarea label="Reason (required)" placeholder="Why is this being refunded…" value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className="text-xs text-fg-subtle">
              {useLate ? 'Finance transfers the money and records it.' : 'The associate approves it, then an admin, then finance transfers the money.'} Original payment records are never modified.
            </p>
          </div>
        )}
      </Modal>
    </>
  )
}

function SummaryStat({ label, value, tone }: { label: string; value: string; tone?: 'success' | 'danger' }) {
  const toneClass = tone === 'success' ? 'text-success-strong' : tone === 'danger' ? 'text-danger-strong' : 'text-fg'
  return (
    <div>
      <p className={`text-base font-semibold sm:text-lg ${toneClass}`}>{value}</p>
      <p className="mt-0.5 text-xs text-fg-muted">{label}</p>
    </div>
  )
}
