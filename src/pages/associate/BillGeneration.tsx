import { downloadReceiptPdf } from '@/lib/receiptPdf'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Download, FileText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { BackLink } from '@/components/ui/BackLink'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { PersonPicker } from '@/components/domain/PersonPicker'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getStudentById, listTransactions, generateReceipt } from '@/services/students/studentService'
import { useUiStore } from '@/store/uiStore'
import { formatCurrency, formatDate, istToday, paymentModeLabel } from '@/lib/utils'
import { escape, page, row, saveHtml } from '@/lib/documents'
import type { Student, Transaction } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface BillForm {
  name: string
  phone: string
  email: string
  address: string
  course: string
  date: string
  fee: string
  notes: string
}

function formFor(s: Student): BillForm {
  return {
    name: s.name,
    phone: s.phone,
    email: s.email,
    address: '',
    course: s.batch ? `${s.courseName} (${s.batch})` : s.courseName,
    date: istToday(),
    fee: String(s.courseFee),
    notes: '',
  }
}

/** Pick a student and the bill fills itself from their record. Names, contact
 * details, course wording, fee, date and notes can be changed for the printed
 * document. Money received cannot: it always matches the recorded payments, so
 * a bill can never claim money that did not arrive. */
export function BillGeneration() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const basePath = useBasePath()

  if (!isSupabaseConfigured) {
    return (
      <>
        <Header title="Create Bill" />
        <PageContainer>
          <EmptyState icon={FileText} title="Requires Supabase" description="Bills need a real backend connection." />
        </PageContainer>
      </>
    )
  }

  if (!id) {
    return (
      <>
        <Header title="Create Bill" subtitle="Pick the student; the details fill in by themselves" />
        <PageContainer className="max-w-2xl">
          <Card>
            <CardContent>
              <PersonPicker label="Student" onPick={(p) => navigate(`${basePath}/students/${p.id}/bill`)} />
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  return <StudentBill key={id} studentId={id} />
}

function StudentBill({ studentId }: { studentId: string }) {
  const orgRole = useOrgRole()
  const navigate = useNavigate()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const [courseChoice, setCourseChoice] = useState<string | undefined>(undefined)
  const [form, setForm] = useState<BillForm | null>(null)
  const [generatingId, setGeneratingId] = useState<string | null>(null)

  const { data: student, loading, error } = useAsync(() => getStudentById(studentId, courseChoice), [studentId, courseChoice])
  const { data: allPayments, loading: paymentsLoading } = useAsync(() => listTransactions(undefined, studentId), [studentId])

  // Refill when a different course is chosen, keeping the contact edits.
  useEffect(() => {
    if (!student) return
    setForm((current) => {
      const next = formFor(student)
      return current
        ? { ...next, name: current.name, phone: current.phone, email: current.email, address: current.address, notes: current.notes }
        : next
    })
  }, [student])

  if (error || (!loading && !student)) {
    return (
      <>
        <Header title="Create Bill" />
        <PageContainer>
          <EmptyState icon={FileText} title="Student not found" description={error ? errorMessage(error) : 'They may not be in your authorized scope.'} />
        </PageContainer>
      </>
    )
  }

  if (!student || !form) {
    return (
      <>
        <Header title="Create Bill" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  const payments = (allPayments ?? []).filter((p) => p.studentCourseId === student.studentCourseId)
  const received = student.amountPaid
  const refunded = student.paymentStatus === 'refunded'
  const fee = Number(form.fee) || 0
  const balance = refunded ? 0 : Math.max(fee - received, 0)

  const set = (key: keyof BillForm) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f))

  function downloadBill() {
    const html = buildBillHtml({ ...form!, fee, received, balance, refunded, payments })
    saveHtml(html, `bill-${form!.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-') || 'student'}-${form!.date}.html`)
  }

  async function downloadReceipt(payment: Transaction) {
    setGeneratingId(payment.id)
    try {
      const receipt = await generateReceipt(payment.id)
      await downloadReceiptPdf({
        receiptNumber: receipt.receiptNumber,
        issuedAt: receipt.issuedAt,
        studentName: form!.name,
        courseName: form!.course,
        amount: receipt.amount,
        refunded: payment.refunded ?? 0,
        mode: payment.mode,
        reference: payment.reference,
        remaining: balance,
      })
      addToast({ title: 'Receipt generated', description: receipt.receiptNumber, variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not generate receipt', description: errorMessage(err), variant: 'danger' })
    } finally {
      setGeneratingId(null)
    }
  }

  return (
    <>
      <Header title="Create Bill" subtitle={student.name} />
      <PageContainer className="max-w-3xl space-y-5">
        <BackLink label="Back to Student" onClick={() => navigate(`${basePath}/students/${student.id}`)} />

        {(student.enrollments?.length ?? 0) > 1 && (
          <div className="flex flex-wrap gap-2">
            {student.enrollments!.map((e) => (
              <Button
                key={e.studentCourseId}
                size="sm"
                variant={e.studentCourseId === student.studentCourseId ? 'primary' : 'secondary'}
                onClick={() => setCourseChoice(e.studentCourseId)}
              >
                {e.courseName}
              </Button>
            ))}
          </div>
        )}

        <Card>
          <CardHeader title="Bill details" subtitle="Filled from the student's record. Change anything you need before downloading." />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Bill to" value={form.name} onChange={set('name')} />
            <Input label="Phone" value={form.phone} onChange={set('phone')} />
            <Input label="Email" value={form.email} onChange={set('email')} />
            <Input label="Bill date" type="date" value={form.date} onChange={set('date')} />
            <Input label="Address (optional)" value={form.address} onChange={set('address')} wrapperClassName="sm:col-span-2" />
            <Input label="Course" value={form.course} onChange={set('course')} wrapperClassName="sm:col-span-2" />
            <Input label="Course fee (₹)" type="number" step="0.01" value={form.fee} onChange={set('fee')} disabled={orgRole === 'associate'} />
            <div className="rounded-xl bg-surface-muted px-3.5 py-2 text-sm">
              <p className="flex justify-between text-fg-muted">
                <span>Received (from records)</span>
                <span className="font-medium text-success-strong">{formatCurrency(received)}</span>
              </p>
              <p className="mt-1 flex justify-between font-semibold text-fg">
                <span>Balance due</span>
                <span>{formatCurrency(balance)}</span>
              </p>
              {refunded && <p className="mt-1 text-xs text-danger-strong">This course was fully refunded.</p>}
            </div>
            <Textarea label="Notes (optional)" value={form.notes} onChange={set('notes')} wrapperClassName="sm:col-span-2" />
            <Button onClick={downloadBill} disabled={!form.name.trim() || paymentsLoading} className="sm:col-span-2">
              <Download className="size-4" /> Download bill
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader title="Receipts" subtitle="One per payment received" />
          <CardContent className="space-y-3">
            {payments.length === 0 ? (
              <EmptyState icon={FileText} title="No payments yet" description="A receipt can only be generated for a recorded payment." />
            ) : (
              payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-fg">{formatCurrency(p.amount)}</p>
                      <Badge tone={p.provider === 'razorpay' ? 'info' : 'neutral'} className="capitalize">
                        {p.provider}
                      </Badge>
                      {p.refunded ? <Badge tone="danger">{formatCurrency(p.refunded)} refunded</Badge> : null}
                    </div>
                    <p className="mt-0.5 text-xs text-fg-muted">
                      {formatDate(p.date)} · {paymentModeLabel(p.mode)}
                      {p.reference ? ` · Ref ${p.reference}` : ''}
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" loading={generatingId === p.id} onClick={() => downloadReceipt(p)}>
                    <Download className="size-3.5" /> Receipt
                  </Button>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}

function buildBillHtml(b: Omit<BillForm, 'fee'> & { fee: number; received: number; balance: number; refunded: boolean; payments: Transaction[] }): string {
  const who = [b.phone, b.email, b.address].filter(Boolean).map((line) => `<p class="muted">${escape(line)}</p>`).join('')
  const paid = b.payments
    .map((p) =>
      row(
        `${formatDate(p.date)} · ${paymentModeLabel(p.mode)}${p.reference ? ` · Ref ${p.reference}` : ''}${p.refunded ? ` · ${formatCurrency(p.refunded)} refunded` : ''}`,
        formatCurrency(p.amount - (p.refunded ?? 0)),
      ),
    )
    .join('')
  return page(
    `Bill - ${b.name}`,
    `<h1>Zinmatt</h1>
<p class="muted">Bill dated ${escape(formatDate(b.date))}</p>
<h2>BILL TO</h2>
<p>${escape(b.name)}</p>${who}
<table>
${row('Course', b.course)}
${row('Course fee', formatCurrency(b.fee))}
${row('Received', formatCurrency(b.received))}
${row(b.refunded ? 'Balance due (course refunded)' : 'Balance due', formatCurrency(b.balance), 'total')}
</table>
${paid ? `<h2>PAYMENTS</h2><table>${paid}</table>` : ''}
${b.notes.trim() ? `<h2>NOTES</h2><p class="muted">${escape(b.notes.trim())}</p>` : ''}`,
  )
}
