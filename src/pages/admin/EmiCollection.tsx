import { Button } from '@/components/ui/Button'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { RecordPaymentModal } from '@/components/domain/RecordPaymentModal'
import { section } from '@/lib/export'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Landmark, MessageCircle, Phone } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Tabs'
import { Avatar } from '@/components/ui/Avatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useAuthStore } from '@/store/authStore'
import { mockApi } from '@/services/mockApi'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { logWhatsappInitiated } from '@/services/paymentExpectations/paymentExpectationService'
import { openWhatsApp } from '@/lib/whatsappShare'
import { formatCurrency, formatDate } from '@/lib/utils'
import type { EmiInstallment, Student } from '@/data/types'

type Bucket = 'due' | 'upcoming' | 'overdue' | 'collected'

const TABS: { value: Bucket; label: string }[] = [
  { value: 'due', label: 'Due Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'collected', label: 'Collected' },
]

const BUCKET: Record<EmiInstallment['status'], Bucket> = { due: 'due', upcoming: 'upcoming', overdue: 'overdue', paid: 'collected' }

interface Row {
  student: Student
  course: string
  studentCourseId: string
  installment: EmiInstallment
}

/** Every instalment the signed-in person may see, across all courses. */
export function AdminEmiCollection() {
  // Until a tab is chosen, open on the first one that has something in it.
  const [picked, setBucket] = useState<Bucket | null>(null)
  const [refresh, setRefresh] = useState(0)
  const basePath = useBasePath()
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.currentAssociateId)
  usePaymentRealtime(() => setRefresh((k) => k + 1), role === 'associate' ? userId : null)
  const { data: students, loading } = useAsync(() => mockApi.listStudents(), [refresh])
  const { data: roster } = useAsync(() => (isSupabaseConfigured && role !== 'associate' ? getAssociateRoster() : Promise.resolve([])), [role])
  const associateName = useMemo(() => new Map((roster ?? []).map((a) => [a.associateId, a.name])), [roster])

  const all = useMemo<Row[]>(
    () =>
      (students ?? []).flatMap((student) =>
        (student.enrollments ?? []).flatMap((e) => e.installments.map((installment) => ({ student, course: e.courseName, studentCourseId: e.studentCourseId, installment }))),
      ),
    [students],
  )
  const bucket: Bucket =
    picked ?? (['overdue', 'due', 'upcoming', 'collected'] as const).find((b) => all.some((r) => BUCKET[r.installment.status] === b)) ?? 'overdue'
  const [collecting, setCollecting] = useState<{ student: Student; amount: number } | null>(null)
  const addToast = useUiStore((s) => s.addToast)

  async function collect(row: Row) {
    try {
      const student = await mockApi.getStudent(row.student.id, row.studentCourseId)
      if (!student) throw new Error('That student is no longer available.')
      setCollecting({ student, amount: row.installment.amount })
    } catch (err) {
      addToast({ title: 'Could not open the student', description: errorMessage(err), variant: 'danger' })
    }
  }
  const rows = all.filter((r) => BUCKET[r.installment.status] === bucket).sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate))
  const total = (b: Bucket) => all.filter((r) => BUCKET[r.installment.status] === b).reduce((s, r) => s + r.installment.amount, 0)

  // Opens WhatsApp with the message ready; nothing is claimed as sent.
  function remind({ student, course, installment }: Row) {
    openWhatsApp(student.phone, `Hi ${student.name}, a reminder: ${formatCurrency(installment.amount)} for ${course} was due on ${formatDate(installment.dueDate)}. - Zinmatt`)
    if (isSupabaseConfigured) logWhatsappInitiated({ studentId: student.id }).catch(() => {})
  }

  return (
    <>
      <Header title="EMI Collection" subtitle="Instalments due, overdue and collected" />
      <PageContainer className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <SummaryTile label="Due Today" value={total('due')} tone="warning" active={bucket === 'due'} onClick={() => setBucket('due')} />
          <SummaryTile label="Upcoming" value={total('upcoming')} tone="info" active={bucket === 'upcoming'} onClick={() => setBucket('upcoming')} />
          <SummaryTile label="Overdue" value={total('overdue')} tone="danger" active={bucket === 'overdue'} onClick={() => setBucket('overdue')} />
          <SummaryTile label="Collected" value={total('collected')} tone="success" active={bucket === 'collected'} onClick={() => setBucket('collected')} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={bucket} onChange={(v) => setBucket(v as Bucket)} options={TABS} />
          <ExportButtons
            fileName={`zinmatt-emi-${bucket}`}
            title={`Zinmatt - EMI ${bucket === 'overdue' ? 'missed' : bucket}`}
            build={async () => ({
              info: [`${rows.length} instalments`],
              sections: [
                section(
                  [
                    { header: 'Due date', value: (r: Row) => formatDate(r.installment.dueDate), width: 12 },
                    { header: 'Student', value: (r: Row) => r.student.name, width: 22 },
                    { header: 'Phone', value: (r: Row) => r.student.phone, width: 15 },
                    { header: 'Course', value: (r: Row) => r.course, width: 20 },
                    { header: 'Instalment', value: (r: Row) => r.installment.label, width: 18 },
                    { header: 'Associate', value: (r: Row) => associateName.get(r.student.associateId) ?? '', width: 20 },
                    { header: 'Amount', value: (r: Row) => r.installment.amount, total: true },
                  ],
                  rows,
                ),
              ],
            })}
          />
        </div>

        <Card>
          <CardContent className="divide-y divide-border">
            {loading && !students ? (
              <div className="space-y-3 py-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <EmptyState
                icon={Landmark}
                title={`Nothing ${bucket === 'due' ? 'due today' : bucket}`}
                description="Set up an EMI plan from a student's Payments tab."
              />
            ) : (
              rows.map((row) => (
                <div key={row.installment.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <Avatar name={row.student.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <Link to={`${basePath}/students/${row.student.id}`} className="truncate text-sm font-medium text-fg hover:underline">
                      {row.student.name}
                    </Link>
                    <p className="truncate text-xs text-fg-muted">
                      {row.course} · {row.installment.label} · {formatDate(row.installment.dueDate)}
                      {associateName.get(row.student.associateId) ? ` · ${associateName.get(row.student.associateId)}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-fg">{formatCurrency(row.installment.amount)}</span>
                  {bucket !== 'collected' && (
                    <div className="flex shrink-0 gap-1.5">
                      {isSupabaseConfigured && (
                        <Button size="sm" onClick={() => collect(row)}>
                          Collect
                        </Button>
                      )}
                      <a
                        href={`tel:${row.student.phone.replace(/\s+/g, '')}`}
                        title="Call"
                        className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
                      >
                        <Phone className="size-3.5" />
                      </a>
                      <button
                        title="Remind on WhatsApp"
                        onClick={() => remind(row)}
                        className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
                      >
                        <MessageCircle className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>
      {collecting && (
        <RecordPaymentModal open student={collecting.student} suggested={collecting.amount} onClose={() => setCollecting(null)} onRecorded={() => setRefresh((k) => k + 1)} />
      )}
    </>
  )
}

function SummaryTile({
  label,
  value,
  tone,
  active,
  onClick,
}: {
  label: string
  value: number
  tone: 'warning' | 'danger' | 'info' | 'success'
  active: boolean
  onClick: () => void
}) {
  const toneClasses = {
    warning: 'bg-warning-tint text-warning-strong',
    danger: 'bg-danger-tint text-danger-strong',
    info: 'bg-info-tint text-info-strong',
    success: 'bg-success-tint text-success-strong',
  }
  return (
    <button onClick={onClick} className={`rounded-2xl p-4 text-left transition-transform hover:scale-[1.02] ${toneClasses[tone]} ${active ? 'ring-2 ring-offset-2 ring-offset-bg' : ''}`}>
      <p className="text-xl font-semibold">{formatCurrency(value, { compact: true })}</p>
      <p className="mt-0.5 text-xs opacity-80">{label}</p>
    </button>
  )
}
