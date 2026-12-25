import { useRefCodes } from '@/hooks/useRefCodes'
import { downloadReceiptPdf } from '@/lib/receiptPdf'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  FileText,
  MessageCircle,
  Phone,
  Wallet,
} from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { Progress } from '@/components/ui/Progress'
import { Tabs } from '@/components/ui/Tabs'
import { BackLink } from '@/components/ui/BackLink'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ScheduleFollowUpModal } from '@/components/domain/ScheduleFollowUpModal'
import { CreatePaymentExpectationModal } from '@/components/domain/CreatePaymentExpectationModal'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import { InstalmentPlanCard } from '@/components/domain/InstalmentPlanCard'
import { StudentNotes } from '@/components/domain/StudentNotes'
import { ProofCell } from '@/components/domain/PaymentProof'
import { RecordPaymentModal } from '@/components/domain/RecordPaymentModal'
import { StudentActions } from '@/components/domain/StudentActions'
import { RefundRequests } from '@/components/domain/RefundRequests'
import { GstInvoiceList, StudentLedger } from '@/components/domain/StudentRecords'
import { listProofs } from '@/services/payments/proofService'
import { listStudentNotes } from '@/services/reports/reportService'
import { paymentStatusMeta } from '@/lib/status'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { getCourseEndDate, getCourseMentor, getCourseModules, getTotalSessions } from '@/lib/courseCurriculum'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listToolsStatus, getStudentRefundProfile } from '@/services/finance/financeService'
import { listKycStatus } from '@/services/students/kycService'
import { ToolsTimeBadge } from '@/components/domain/ToolsTimeBadge'
import { RefundBadge } from '@/components/domain/RefundBadge'
import { KycBadge } from '@/components/domain/KycBadge'
import { logWhatsappInitiated } from '@/services/paymentExpectations/paymentExpectationService'
import { listMessageTemplates } from '@/services/notifications/notificationService'
import { buildMessage, openWhatsApp } from '@/lib/whatsappShare'
import { errorMessage } from '@/lib/errors'

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'payments', label: 'Payments' },
  ...(isSupabaseConfigured ? [{ value: 'ledger', label: 'Ledger' }] : []),
  { value: 'course', label: 'Course' },
  { value: 'notes', label: 'Notes' },
]

export function StudentProfile() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState('overview')
  const [refreshKey, setRefreshKey] = useState(0)
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const [expectationOpen, setExpectationOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const [courseChoice, setCourseChoice] = useState<string | undefined>(undefined)

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)
  const { data: notes } = useAsync(() => (isSupabaseConfigured ? listStudentNotes(id) : Promise.resolve([])), [id, tab, refreshKey])

  const { data: student, loading } = useAsync(() => mockApi.getStudent(id, courseChoice), [id, refreshKey, courseChoice])
  const { data: transactions } = useAsync(() => mockApi.listTransactions(undefined, id), [id, refreshKey])
  const paymentIds = (transactions ?? []).map((t) => t.id).join()
  const { data: proofs } = useAsync(() => (isSupabaseConfigured && paymentIds ? listProofs(paymentIds.split(',')) : Promise.resolve({} as Awaited<ReturnType<typeof listProofs>>)), [paymentIds, refreshKey])
  const { data: templates } = useAsync(() => (isSupabaseConfigured ? listMessageTemplates() : Promise.resolve(null)), [])
  const { data: toolsRows } = useAsync(() => (isSupabaseConfigured ? listToolsStatus() : Promise.resolve([])), [refreshKey])
  const toolsRow = (toolsRows ?? []).find((r) => r.studentCourseId === student?.studentCourseId) ?? null
  const { data: refundProfile } = useAsync(
    () => (isSupabaseConfigured && student?.studentCourseId ? getStudentRefundProfile(student.studentCourseId) : Promise.resolve(null)),
    [student?.studentCourseId, refreshKey],
  )
  const refundRow = refundProfile
    ? {
        status: (refundProfile.totalRefunded <= 0 ? 'none' : refundProfile.netPaid <= 0.01 ? 'refunded' : 'partially_refunded') as 'none' | 'partially_refunded' | 'refunded',
        totalRefunded: refundProfile.totalRefunded,
        totalPaid: refundProfile.totalPaid,
      }
    : null
  const refCodes = useRefCodes('students', [student?.id])
  const { data: kycRows } = useAsync(() => (isSupabaseConfigured ? listKycStatus() : Promise.resolve([])), [refreshKey])
  const kycRow = (kycRows ?? []).find((r) => r.studentId === student?.id) ?? null

  if (loading || !student) {
    return (
      <>
        <Header title="Student" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  const status = paymentStatusMeta[student.paymentStatus]
  const studentTransactions = (transactions ?? []).filter((t) => t.studentId === student.id)
  const nextDue = student.installments.find((i) => i.status !== 'paid')
  const refunded = student.paymentStatus === 'refunded'
  const remaining = refunded ? 0 : student.courseFee - student.amountPaid
  const latestNote = notes?.[0] ?? (student.notes ? { text: student.notes, date: student.enrolledDate, author: 'At enrollment' } : undefined)

  async function handleGenerateReceipt(paymentId: string) {
    try {
      const receipt = await mockApi.generateReceipt(paymentId)
      const payment = studentTransactions.find((p) => p.id === paymentId)!
      await downloadReceiptPdf({
          receiptNumber: receipt.receiptNumber,
          issuedAt: receipt.issuedAt,
          studentName: student!.name,
          courseName: student!.batch ? `${student!.courseName} (${student!.batch})` : student!.courseName,
          amount: receipt.amount,
          refunded: payment.refunded ?? 0,
          mode: payment.mode,
          reference: payment.reference,
          remaining,
        })
      addToast({ title: `Receipt ${receipt.receiptNumber} downloaded`, description: formatCurrency(receipt.amount), variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not generate receipt', description: errorMessage(err), variant: 'danger' })
    }
  }

  // Manual, user-initiated sharing only -- opening WhatsApp is recorded as
  // "initiated", never as a delivered message (brief section 17/19). Uses
  // the org's PAYMENT_REMINDER template when one exists (Phase 9), falling
  // back to a plain message otherwise -- a missing template never blocks
  // sharing.
  function handleWhatsApp() {
    const expectation = student!.activeExpectation
    const message = buildMessage(
      templates,
      'PAYMENT_REMINDER',
      {
        student_name: student!.name,
        course_name: student!.courseName,
        batch_name: student!.batch,
        amount: expectation?.expectedAmount ? formatCurrency(expectation.expectedAmount) : undefined,
        due_date: expectation?.expectedDate ? formatDate(expectation.expectedDate) : undefined,
      },
      `Hi ${student!.name}, this is a reminder regarding your Zinmatt payment${expectation?.expectedAmount ? ` of ${formatCurrency(expectation.expectedAmount)}` : ''}.`,
    )
    openWhatsApp(student!.phone, message)
    if (isSupabaseConfigured) {
      logWhatsappInitiated({ studentId: student!.id }).catch(() => {})
    }
  }

  return (
    <>
      <Header title={student.name} subtitle={`Student · ${status.label}`} />
      <PageContainer className="space-y-5">
        <BackLink label="Back to Students" onClick={() => navigate(`${basePath}/students`)} />

        <Card>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <Avatar name={student.name} size="lg" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-fg">{student.name}</h2>
                    <Badge tone={status.tone}>{status.label}</Badge>
                    {kycRow && kycRow.status === 'verified' && <KycBadge status={kycRow.status} compact />}
                    {refundRow && refundRow.status !== 'none' && <RefundBadge status={refundRow.status} compact />}
                  </div>
                  <p className="mt-1 text-sm text-fg-muted">
                    {student.courseName} · {student.batch}
                  </p>
                  <p className="mt-0.5 text-xs text-fg-subtle">
                    {refCodes.get(student.id) ? `${refCodes.get(student.id)} · ` : ''}{student.phone} · Enrolled {formatDate(student.enrolledDate)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={`tel:${student.phone.replace(/\s+/g, '')}`}>
                  <Button variant="secondary">
                    <Phone className="size-4" /> Call
                  </Button>
                </a>
                <Button variant="secondary" onClick={handleWhatsApp} aria-label="WhatsApp" title="WhatsApp">
                  <MessageCircle className="size-4" />
                </Button>
                <Button variant="secondary" onClick={() => navigate(`${basePath}/students/${student.id}/bill`)}>
                  <FileText className="size-4" /> Bill
                </Button>
                <Button variant="secondary" onClick={() => setFollowUpOpen(true)}>
                  <Calendar className="size-4" /> Follow-up
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {(student.enrollments?.length ?? 0) > 1 && (
          <div className="flex flex-wrap gap-2">
            {student.enrollments!.map((e) => (
              <Button
                key={e.studentCourseId}
                size="sm"
                variant={e.studentCourseId === student.studentCourseId ? 'primary' : 'secondary'}
                onClick={() => setCourseChoice(e.studentCourseId)}
              >
                {e.courseName} · {formatCurrency(e.courseFee - e.amountPaid, { compact: true })} due
              </Button>
            ))}
          </div>
        )}

        <Card>
          <CardContent>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-fg">Payment Status</p>
              <p className="text-sm">
                <span className="font-semibold text-success-strong">{formatCurrency(student.amountPaid)}</span>
                <span className="text-fg-muted"> / {formatCurrency(student.courseFee)}</span>
              </p>
            </div>
            <div className="mt-3">
              <Progress
                value={student.amountPaid}
                max={student.courseFee}
                tone={student.paymentStatus === 'overdue' ? 'danger' : student.paymentStatus === 'paid' ? 'success' : 'primary'}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-xs">
              <span className="text-fg-muted">{Math.round((student.amountPaid / student.courseFee) * 100)}% Paid</span>
              {student.paymentStatus === 'paid' ? (
                <span className="inline-flex items-center gap-1 font-medium text-success-strong">
                  <Check className="size-3.5" /> Fully paid
                </span>
              ) : refunded ? (
                <span className="font-medium text-danger-strong">Course fully refunded</span>
              ) : (
                <span className="text-fg-subtle">
                  {nextDue ? `Next: ${formatCurrency(nextDue.amount)} due ${formatDate(nextDue.dueDate)}` : ''}
                </span>
              )}
            </div>
            {student.activeExpectation && (
              <div className="mt-3 flex items-center justify-between rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-fg">
                    Expected: {student.activeExpectation.expectedAmount ? formatCurrency(student.activeExpectation.expectedAmount) : '(amount not decided)'}
                  </p>
                  <p className="text-xs text-fg-muted">
                    {formatDate(student.activeExpectation.expectedDate)}
                    {student.paymentStatus === 'overdue' ? ' · Overdue' : ''}
                  </p>
                </div>
                <Badge tone={student.paymentStatus === 'overdue' ? 'danger' : 'info'}>
                  {student.paymentStatus === 'overdue' ? 'OVERDUE' : 'EXPECTED'}
                </Badge>
              </div>
            )}
          </CardContent>
        </Card>

        {isSupabaseConfigured && <StudentActions student={student} onChanged={() => setRefreshKey((k) => k + 1)} />}
        {isSupabaseConfigured && student.studentCourseId && (
          <RefundRequests key={`${student.studentCourseId}-${refreshKey}`} studentCourseId={student.studentCourseId} onChanged={() => setRefreshKey((k) => k + 1)} />
        )}

        <Tabs options={TABS} value={tab} onChange={setTab} />

        {tab === 'ledger' && (
          <div className="space-y-4">
            <StudentLedger studentId={student.id} refreshKey={refreshKey} />
            {student.studentCourseId && <GstInvoiceList studentCourseId={student.studentCourseId} refreshKey={refreshKey} />}
          </div>
        )}

        {tab === 'overview' && (
          <div className="space-y-4">
            <Card>
              <CardHeader title="Course Details" />
              <CardContent className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                <Field label="Course" value={student.courseName} />
                <Field label="Batch" value={student.batch} />
                <Field label="Start Date" value={formatDate(student.enrolledDate)} />
                <Field label="Status" value={status.label} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="Payment Timeline" />
              <CardContent className="divide-y divide-border">
                {studentTransactions.length === 0 && !student.activeExpectation ? (
                  <p className="py-4 text-center text-sm text-fg-muted">No payments recorded yet.</p>
                ) : (
                  <>
                    {student.activeExpectation && (
                      <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{student.activeExpectation.reason ?? 'Expected collection'}</p>
                          <p className="text-xs text-fg-muted">{formatDate(student.activeExpectation.expectedDate)}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-sm font-semibold text-fg-muted">
                            {student.activeExpectation.expectedAmount ? formatCurrency(student.activeExpectation.expectedAmount) : '—'}
                          </span>
                          <Badge tone={student.paymentStatus === 'overdue' ? 'danger' : 'info'}>
                            {student.paymentStatus === 'overdue' ? 'OVERDUE' : 'EXPECTED'}
                          </Badge>
                        </div>
                      </div>
                    )}
                    {studentTransactions.slice(0, 4).map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{t.installmentLabel ?? 'Payment'}</p>
                          <p className="text-xs text-fg-muted">
                            {formatDate(t.date)} · {paymentModeLabel(t.mode)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-sm font-semibold text-success-strong">{formatCurrency(t.amount)}</span>
                          <Badge tone={!t.refunded ? 'success' : t.refunded >= t.amount ? 'danger' : 'warning'}>
                            {!t.refunded ? 'PAID' : t.refunded >= t.amount ? 'REFUNDED' : 'PART REFUNDED'}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="Latest note" />
              <CardContent>
                {latestNote ? (
                  <div className="rounded-xl bg-surface-muted p-3.5">
                    <p className="text-sm text-fg">{latestNote.text}</p>
                    <p className="mt-1 text-xs text-fg-subtle">
                      {formatDate(latestNote.date)} · {latestNote.author}
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-fg-muted">No notes yet.</p>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {tab === 'payments' && (
          <div className="space-y-4">
            {isSupabaseConfigured && <InstalmentPlanCard student={student} onChanged={() => setRefreshKey((k) => k + 1)} />}

            <Card>
              <CardContent className="grid grid-cols-3 gap-3 text-center">
                <StatBlock label="Total Fee" value={formatCurrency(student.courseFee, { compact: true })} />
                <StatBlock label="Paid" value={formatCurrency(student.amountPaid, { compact: true })} tone="success" />
                <StatBlock label="Remaining" value={formatCurrency(remaining, { compact: true })} tone={remaining > 0 ? 'warning' : 'success'} />
              </CardContent>
            </Card>

            {refundRow && refundRow.status !== 'none' && (
              <div className="flex items-center gap-2.5 rounded-2xl bg-danger-tint px-4 py-3.5 text-danger-strong">
                <RefundBadge status={refundRow.status} />
                <div>
                  <p className="text-sm font-semibold">
                    {refundRow.status === 'refunded' ? 'Fully refunded' : 'Partially refunded'}
                  </p>
                  <p className="text-xs opacity-80">
                    {formatCurrency(refundRow.totalRefunded)} refunded of {formatCurrency(refundRow.totalPaid)} paid.
                  </p>
                </div>
              </div>
            )}

            {refundProfile && refundProfile.refunds.length > 0 && (
              <Card>
                <CardHeader title={`Refund History (${refundProfile.refunds.length})`} />
                <CardContent className="divide-y divide-border">
                  {refundProfile.refunds.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-danger-strong">{formatCurrency(r.amount)}</p>
                        <p className="truncate text-xs text-fg-muted">{r.reason ?? 'No reason given'}</p>
                      </div>
                      <span className="shrink-0 text-xs text-fg-subtle">{r.refundedAt ? formatDate(r.refundedAt) : ''}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {isSupabaseConfigured && kycRow && (
              <Card>
                <CardHeader title="KYC" />
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  {kycRow.status === 'verified' ? (
                    <KycBadge status={kycRow.status} />
                  ) : (
                    <Badge tone={kycRow.status === 'incomplete' ? 'warning' : 'neutral'}>
                      {kycRow.status === 'incomplete' ? 'KYC INCOMPLETE' : 'KYC PENDING'}
                    </Badge>
                  )}
                  <div className="text-right text-xs text-fg-muted">
                    <p>Aadhaar: {kycRow.hasAadhaar ? 'Submitted' : 'Missing'}</p>
                    <p className="mt-0.5">PAN: {kycRow.hasPan ? 'Submitted' : 'Missing'}</p>
                  </div>
                </CardContent>
              </Card>
            )}

            {isSupabaseConfigured && toolsRow && toolsRow.status !== 'not_eligible' && (
              <Card>
                <CardHeader title="Tools" />
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <ToolsTimeBadge status={toolsRow.status} />
                  <div className="text-right text-xs text-fg-muted">
                    {toolsRow.eligibleAt && <p>Eligible: {formatDate(toolsRow.eligibleAt)}</p>}
                    <p className="mt-0.5 font-medium text-fg">
                      Tools Status:{' '}
                      {toolsRow.status === 'provided'
                        ? 'PROVIDED'
                        : toolsRow.status === 'requested'
                          ? 'REQUESTED — awaiting Tools Department'
                          : 'ELIGIBLE — NOT REQUESTED'}
                    </p>
                    {toolsRow.requestedAt && toolsRow.status === 'requested' && <p className="mt-0.5">Requested: {formatDate(toolsRow.requestedAt)}</p>}
                    {toolsRow.providedAt && <p className="mt-0.5">Provided: {formatDate(toolsRow.providedAt)}</p>}
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader
                title={`Payments (${studentTransactions.length})`}
                action={
                  student.paymentStatus !== 'paid' && !refunded ? (
                    <div className="flex gap-2">
                      {isSupabaseConfigured && student.studentCourseId && (
                        <Button size="sm" onClick={() => setPayOpen(true)}>
                          Record payment
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setExpectationOpen(true)}>
                        Expect Collection
                      </Button>
                    </div>
                  ) : undefined
                }
              />
              <CardContent className="divide-y divide-border">
                {studentTransactions.length === 0 ? (
                  <EmptyState icon={Wallet} title="No payments yet" description="Use Record payment, or wait for one paid through your payment link." />
                ) : (
                  studentTransactions.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-medium text-fg">{t.installmentLabel ?? 'Payment'}</p>
                          {t.provider === 'razorpay' && <Badge tone="info">Razorpay</Badge>}
                        </div>
                        <p className="text-xs text-fg-muted">
                          {formatDate(t.date)} · {paymentModeLabel(t.mode)}
                          {t.reference ? ` · ${t.reference}` : ''}
                          {t.refunded ? <span className="text-danger-strong"> · {formatCurrency(t.refunded)} refunded</span> : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <span className="text-sm font-semibold text-success-strong">{formatCurrency(t.amount)}</span>
                        {isSupabaseConfigured && (
                          <ProofCell paymentId={t.id} method={t.mode} fromRazorpay={Boolean(t.provider && t.provider !== 'manual')} proofs={proofs?.[t.id]} onAdded={() => setRefreshKey((k) => k + 1)} />
                        )}
                        <button
                          onClick={() => handleGenerateReceipt(t.id)}
                          className="rounded-lg border border-border px-2 py-1 text-xs font-medium text-fg-muted hover:bg-surface-muted"
                        >
                          Receipt
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-2.5">
                <p className="mb-1 text-sm font-semibold text-fg">Payment Summary</p>
                <SummaryRow label="Total Fee" value={formatCurrency(student.courseFee)} />
                <SummaryRow label="Total Paid" value={formatCurrency(student.amountPaid)} tone="success" />
                <SummaryRow label="Remaining" value={formatCurrency(remaining)} tone={remaining > 0 ? undefined : 'success'} />
              </CardContent>
            </Card>

            {student.paymentStatus === 'paid' && (
              <div className="flex items-center gap-2.5 rounded-2xl bg-success-tint px-4 py-3.5 text-success-strong">
                <Check className="size-5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold">All payments completed!</p>
                  <p className="text-xs opacity-80">This student has fully paid the course fee.</p>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'course' && (
          <CourseTab student={student} />
        )}

        {tab === 'notes' && <StudentNotes studentId={student.id} enrollmentNote={student.notes} />}
      </PageContainer>

      {isSupabaseConfigured && student.studentCourseId && (
        <RecordPaymentModal open={payOpen} onClose={() => setPayOpen(false)} student={student} onRecorded={() => setRefreshKey((k) => k + 1)} />
      )}
      <ScheduleFollowUpModal
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onScheduled={() => setRefreshKey((k) => k + 1)}
        prefill={{ personName: student.name, phone: student.phone, studentId: student.id, reason: `Follow-up with ${student.name}` }}
      />
      {student.studentCourseId && (
        <CreatePaymentExpectationModal
          open={expectationOpen}
          onClose={() => setExpectationOpen(false)}
          studentCourseId={student.studentCourseId}
          studentName={student.name}
          remaining={remaining}
          onCreated={() => setRefreshKey((k) => k + 1)}
        />
      )}
    </>
  )
}

function CourseTab({ student }: { student: import('@/data/types').Student }) {
  const addToast = useUiStore((s) => s.addToast)

  // Real mode: only what the backend actually stores for this enrollment.
  // (Curriculum modules, classes attended, mentor, study material and
  // certificate rows in the demo view below are invented sample data with no
  // table behind them -- never shown for a real student.)
  if (isSupabaseConfigured) {
    const balance = Math.max(student.courseFee - student.amountPaid, 0)
    return (
      <Card>
        <CardHeader title="Course Details" action={<Badge tone={student.progress >= 100 ? 'success' : 'primary'}>{student.progress >= 100 ? 'Completed' : 'Enrolled'}</Badge>} />
        <CardContent className="grid grid-cols-1 gap-6 sm:grid-cols-[1fr_auto]">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Field label="Course" value={student.courseName} />
            <Field label="Batch" value={student.batch || '—'} />
            <Field label="Enrolled On" value={formatDate(student.enrolledDate)} />
            <Field label="Course Fee" value={formatCurrency(student.courseFee)} />
            <Field label="Paid" value={formatCurrency(student.amountPaid)} />
            <Field label="Balance" value={formatCurrency(balance)} />
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <CompletionRing value={student.progress} />
            <p className="text-xs text-fg-muted">Progress</p>
          </div>
        </CardContent>
      </Card>
    )
  }

  const modules = getCourseModules(student.progress)
  const sessions = getTotalSessions(student.progress)
  const endDate = getCourseEndDate(student.enrolledDate)
  const mentor = getCourseMentor(student.courseId)
  const completed = student.progress >= 100

  function notAvailable(what: string) {
    addToast({ title: `${what} isn't available yet`, variant: 'default' })
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Course Details" action={<Badge tone={completed ? 'success' : 'primary'}>{completed ? 'Completed' : 'In Progress'}</Badge>} />
        <CardContent className="grid grid-cols-1 gap-6 sm:grid-cols-[1fr_auto]">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Field label="Course" value={student.courseName} />
            <Field label="Batch" value={student.batch} />
            <Field label="Start Date" value={formatDate(student.enrolledDate)} />
            <Field label="End Date" value={formatDate(endDate)} />
            <Field label="Mode" value="Online (Live)" />
            <Field label="Mentor" value={mentor} />
          </div>
          <div className="flex flex-col items-center justify-center gap-1">
            <CompletionRing value={student.progress} />
            <p className="text-xs text-fg-muted">
              {sessions.done} / {sessions.total} Classes Attended
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title={`Curriculum (${modules.length} Modules)`} />
        <CardContent className="divide-y divide-border">
          {modules.map((m) => (
            <div key={m.label} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 items-center gap-2.5">
                {m.complete ? (
                  <CheckCircle2 className="size-[18px] shrink-0 text-success-strong" />
                ) : (
                  <Circle className="size-[18px] shrink-0 text-fg-subtle" />
                )}
                <span className="truncate text-sm text-fg">{m.label}</span>
              </div>
              <span className="shrink-0 text-xs text-fg-muted">
                {m.sessionsDone}/{m.sessionsTotal}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Additional Info" />
        <CardContent className="divide-y divide-border">
          <InfoRow label="Certificate" status={completed ? 'Issued' : 'Pending'} done={completed} onView={() => notAvailable('Certificate preview')} />
          <InfoRow label="Study Material" status="6 files" done onView={() => notAvailable('Study material')} />
          <InfoRow label="Assignments" status="Completed (5/5)" done={completed} onView={() => notAvailable('Assignments')} />
          <InfoRow label="Final Project" status={completed ? 'Submitted' : 'Not submitted'} done={completed} onView={() => notAvailable('Final project')} />
        </CardContent>
      </Card>

      <Button variant="secondary" className="w-full" onClick={() => notAvailable('Course report download')}>
        <FileText className="size-4" /> Download Course Report
      </Button>
    </div>
  )
}

function CompletionRing({ value }: { value: number }) {
  const size = 88
  const stroke = 8
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const offset = c - (Math.min(Math.max(value, 0), 100) / 100) * c
  return (
    <svg width={size} height={size} className="-rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-surface-muted)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--color-success)"
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
      <text x={size / 2} y={size / 2} textAnchor="middle" dominantBaseline="central" className="rotate-90 fill-fg text-[15px] font-bold" style={{ transformOrigin: 'center', transformBox: 'fill-box' }}>
        {Math.round(value)}%
      </text>
    </svg>
  )
}

function InfoRow({ label, status, done, onView }: { label: string; status: string; done: boolean; onView: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2.5">
        {done ? <CheckCircle2 className="size-4 text-success-strong" /> : <Circle className="size-4 text-fg-subtle" />}
        <span className="text-sm text-fg">{label}</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-xs text-fg-muted">{status}</span>
        <button onClick={onView} className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-medium text-fg-muted hover:bg-surface-muted">
          <Eye className="size-3.5" /> View
        </button>
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className="mt-0.5 font-medium text-fg">{value}</p>
    </div>
  )
}

function StatBlock({ label, value, tone }: { label: string; value: string; tone?: 'success' | 'warning' }) {
  const toneClass = tone === 'success' ? 'text-success-strong' : tone === 'warning' ? 'text-warning-strong' : 'text-fg'
  return (
    <div>
      <p className={`text-lg font-semibold sm:text-xl ${toneClass}`}>{value}</p>
      <p className="mt-0.5 text-xs text-fg-muted">{label}</p>
    </div>
  )
}

function SummaryRow({ label, value, tone }: { label: string; value: string; tone?: 'success' }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className={tone === 'success' ? 'font-semibold text-success-strong' : 'font-semibold text-fg'}>{value}</span>
    </div>
  )
}
