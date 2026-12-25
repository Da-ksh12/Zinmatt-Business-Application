import { useEffect, useMemo, useState } from 'react'
import { IndianRupee } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { EnrollStudentModal } from '@/components/domain/EnrollStudentModal'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import { cn, formatCurrency, formatDate, phoneKey } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { OpenEnrollment, UnreconciledPayment } from '@/data/types'

interface NewPaymentsCardProps {
  associateScope?: string | string[]
  refreshKey: number
  onChanged: () => void
}

interface PayerGroup {
  key: string
  payments: UnreconciledPayment[]
  /** Students with this phone number and money due. */
  matches: OpenEnrollment[]
}

/** One block per paying phone number, so repeat payments from the same person
 * read as one person rather than as unrelated rows. */
function groupByPayer(payments: UnreconciledPayment[], enrollments: OpenEnrollment[]): PayerGroup[] {
  const groups = new Map<string, PayerGroup>()
  for (const p of payments) {
    const phone = phoneKey(p.payerPhone)
    const key = phone ?? p.id
    const group = groups.get(key) ?? {
      key,
      payments: [],
      matches: phone ? enrollments.filter((e) => phoneKey(e.phone) === phone) : [],
    }
    group.payments.push(p)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function NewPaymentsCard({ associateScope, refreshKey, onChanged }: NewPaymentsCardProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [enrollFor, setEnrollFor] = useState<UnreconciledPayment | null>(null)
  const [attachFor, setAttachFor] = useState<UnreconciledPayment | null>(null)

  const { data: payments } = useAsync(() => mockApi.listUnreconciledPayments(associateScope), [associateScope, refreshKey])
  const { data: enrollments } = useAsync(() => mockApi.listOpenEnrollments(), [refreshKey])
  const groups = useMemo(() => groupByPayer(payments ?? [], enrollments ?? []), [payments, enrollments])

  return (
    <>
      {groups.length > 0 && (
        <Card className="border-primary/20 bg-primary-tint">
          <CardHeader title="New Payments" subtitle="Not yet linked to a student. Add each one to an existing student, or enroll a new one." />
          <CardContent className="divide-y divide-border">
            {groups.map((g) => {
              const names = [...new Set(g.payments.map((p) => p.payerName).filter(Boolean))].join(', ')
              const total = g.payments.reduce((sum, p) => sum + p.amount, 0)
              const phone = g.payments[0].payerPhone
              return (
                <div key={g.key} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-sm font-semibold text-fg">
                      {formatCurrency(total)}
                      {names ? ` · ${names}` : ''}
                    </p>
                    <p className="text-xs text-fg-muted">
                      {phone ?? 'No phone number'}
                      {g.payments.length > 1 ? ` · ${g.payments.length} payments from this number` : ''}
                    </p>
                    {g.matches.length > 0 && (
                      <p className="mt-1 text-xs font-medium text-primary">
                        Same number as {g.matches.map((m) => `${m.studentName} (${m.courseName}, ${formatCurrency(m.due)} due)`).join(' and ')}
                      </p>
                    )}
                  </div>
                  {g.payments.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-primary">
                          <IndianRupee className="size-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm text-fg">{formatCurrency(p.amount)}</p>
                          <p className="truncate text-xs text-fg-muted">
                            {p.provider === 'razorpay' ? 'Razorpay' : 'Manual (Finance)'} · {formatDate(p.occurredAt, { withTime: true })}
                            {p.providerPaymentId ? ` · ${p.providerPaymentId}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant={g.matches.length > 0 ? 'primary' : 'secondary'} onClick={() => setAttachFor(p)}>
                          Add to student
                        </Button>
                        <Button size="sm" variant={g.matches.length > 0 ? 'secondary' : 'primary'} onClick={() => setEnrollFor(p)}>
                          Enroll Student
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}

      <AttachPaymentModal payment={attachFor} enrollments={enrollments ?? []} onClose={() => setAttachFor(null)} onAttached={onChanged} />

      <EnrollStudentModal
        open={Boolean(enrollFor)}
        onClose={() => setEnrollFor(null)}
        reconcilePayment={enrollFor ?? undefined}
        onEnrolled={(student) => {
          onChanged()
          if (!student.paymentWarning && !student.addedToExisting) addToast({ title: 'Payment reconciled', description: `Linked to ${student.name}`, variant: 'success' })
        }}
      />
    </>
  )
}

interface AttachPaymentModalProps {
  payment: UnreconciledPayment | null
  enrollments: OpenEnrollment[]
  onClose: () => void
  onAttached: () => void
}

function AttachPaymentModal({ payment, enrollments, onClose, onAttached }: AttachPaymentModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)

  const payerKey = phoneKey(payment?.payerPhone)
  const samePhone = (e: OpenEnrollment) => Boolean(payerKey) && phoneKey(e.phone) === payerKey
  // The receiving associate's students (someone else may pay for them), plus
  // any student with the payer's number. Same number first.
  const options = enrollments
    .filter((e) => payment && (e.associateId === payment.associateId || samePhone(e)))
    .filter((e) => `${e.studentName} ${e.phone}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(samePhone(b)) - Number(samePhone(a)))

  useEffect(() => {
    const matches = enrollments.filter((e) => samePhone(e) && e.associateId === payment?.associateId)
    setSearch('')
    setSelected(matches.length === 1 ? matches[0].studentCourseId : '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payment?.id])

  async function handleSave() {
    const target = enrollments.find((e) => e.studentCourseId === selected)
    if (!payment || !target) {
      addToast({ title: 'Choose a student', variant: 'danger' })
      return
    }
    setSaving(true)
    try {
      await mockApi.reconcilePayment(payment.id, target.studentCourseId)
      addToast({ title: 'Payment added', description: `${formatCurrency(payment.amount)} added to ${target.studentName}.`, variant: 'success' })
      onAttached()
      onClose()
    } catch (err) {
      addToast({ title: 'Could not add the payment', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(payment)}
      onClose={onClose}
      title="Add payment to a student"
      subtitle={payment ? `${formatCurrency(payment.amount)}${payment.payerName ? ` from ${payment.payerName}` : ''}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving} disabled={!selected}>
            Add Payment
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Search by name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        {options.length === 0 ? (
          <p className="text-sm text-fg-muted">No student with money due. Use Enroll Student instead.</p>
        ) : (
          <div className="max-h-72 space-y-2 overflow-y-auto">
            {options.map((e) => {
              const tooBig = Boolean(payment) && payment!.amount > e.due
              return (
                <label
                  key={e.studentCourseId}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3',
                    selected === e.studentCourseId && 'border-primary bg-primary-tint',
                    tooBig && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <input
                    type="radio"
                    name="enrollment"
                    className="mt-1"
                    checked={selected === e.studentCourseId}
                    disabled={tooBig}
                    onChange={() => setSelected(e.studentCourseId)}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-fg">{e.studentName}</span>
                    <span className="block text-xs text-fg-muted">
                      {e.phone} · {e.courseName} · {formatCurrency(e.due)} due
                    </span>
                    {samePhone(e) && <span className="block text-xs font-medium text-primary">Same phone number as the payer</span>}
                    {payment && e.associateId !== payment.associateId && (
                      <span className="block text-xs text-fg-muted">Student of a different associate than received this payment</span>
                    )}
                    {tooBig && <span className="block text-xs text-danger-strong">Payment is more than the amount due</span>}
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}
