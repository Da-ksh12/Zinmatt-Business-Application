import { useEffect, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { PersonPicker } from '@/components/domain/PersonPicker'
import { ProofField } from '@/components/domain/PaymentProof'
import { uploadProof } from '@/services/payments/proofService'
import type { PersonMatch } from '@/services/people/peopleService'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getAssociateRoster, type AssociateRosterEntry } from '@/services/admin/adminAnalyticsService'
import { recordPendingPayment } from '@/services/finance/financeService'
import { formatCurrency, istToday, phoneKey } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { PaymentMode, Student } from '@/data/types'
import { mockApi } from '@/services/mockApi'
import { recordStudentPayment } from '@/services/operations/operationsService'

const PAYMENT_METHOD_OPTIONS: { label: string; value: PaymentMode }[] = [
  { label: 'Cash', value: 'cash' },
  { label: 'UPI / QR', value: 'upi' },
  { label: 'Card', value: 'card' },
  { label: 'Bank Transfer', value: 'bank_transfer' },
]

/** Finance records money received. For a student already enrolled it goes
 * straight onto their course; otherwise it is held against the associate, who
 * completes the enrollment from "New Payments". No placeholder student is ever
 * created. */
export function FinanceManualPayment() {
  const addToast = useUiStore((s) => s.addToast)
  const [selectedAssociate, setSelectedAssociate] = useState<AssociateRosterEntry | null>(null)

  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState<PaymentMode>('cash')
  const [paymentDate, setPaymentDate] = useState(istToday())
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')

  const [studentName, setStudentName] = useState('')
  const [studentPhone, setStudentPhone] = useState('')
  const [studentEmail, setStudentEmail] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [proof, setProof] = useState<File | null>(null)

  const { data: associates, loading } = useAsync(() => (isSupabaseConfigured ? getAssociateRoster() : Promise.resolve([])), [])

  // The enrolled student this money is from, once picked or recognised by phone.
  const [picked, setPicked] = useState<Student | null>(null)
  const [courseChoice, setCourseChoice] = useState<string | null>(null)
  const typed = phoneKey(studentPhone)
  const { data: found } = useAsync(
    () => (isSupabaseConfigured && typed ? mockApi.listStudents({ search: typed.slice(-5) }) : Promise.resolve([])),
    [typed],
  )
  const student = typed ? (picked && phoneKey(picked.phone) === typed ? picked : ((found ?? []).find((s) => phoneKey(s.phone) === typed) ?? null)) : null
  const open = (student?.enrollments ?? []).filter((e) => e.paymentStatus !== 'refunded' && e.courseFee > e.amountPaid)
  // Choosing nothing leaves the money for the associate to place.
  const chosenId = courseChoice ?? open[0]?.studentCourseId ?? ''
  const chosen = open.find((e) => e.studentCourseId === chosenId)
  const balance = chosen ? Math.round((chosen.courseFee - chosen.amountPaid) * 100) / 100 : 0

  // A number typed by hand fills the rest; anything already entered is kept.
  useEffect(() => {
    if (!student) return
    setStudentName((v) => v || student.name)
    setStudentEmail((v) => v || student.email)
    const owner = (associates ?? []).find((a) => a.associateId === student.associateId)
    if (owner) setSelectedAssociate(owner)
    setCourseChoice(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student?.id])



  function selectAssociate(a: AssociateRosterEntry) {
    setSelectedAssociate(a)
  }

  /** Everything known about the student fills in; all of it stays editable. */
  function fillFromStudent(person: PersonMatch) {
    const s = person.student
    if (!s) return
    const owner = (associates ?? []).find((a) => a.associateId === s.associateId)
    if (owner) selectAssociate(owner)
    else addToast({ title: 'This student has no active associate', description: 'Choose the associate yourself.', variant: 'danger' })
    setPicked(s)
    setCourseChoice(null)
    setStudentName(s.name)
    setStudentPhone(s.phone)
    setStudentEmail(s.email)
    const owed = s.enrollments?.find((e) => e.paymentStatus !== 'refunded' && e.courseFee > e.amountPaid)
    if (owed) setAmount(String(Math.round((owed.courseFee - owed.amountPaid) * 100) / 100))
  }

  function resetForm() {
    setSelectedAssociate(null)
    setAmount('')
    setMode('cash')
    setPaymentDate(istToday())
    setReference('')
    setNotes('')
    setStudentName('')
    setStudentPhone('')
    setStudentEmail('')
    setProof(null)
    setPicked(null)
    setCourseChoice(null)
  }

  async function handleSubmit() {
    if (!selectedAssociate) {
      addToast({ title: 'Select an associate first', variant: 'danger' })
      return
    }
    const amountNum = Number(amount)
    if (!amountNum || amountNum <= 0) {
      addToast({ title: 'Enter a valid amount', variant: 'danger' })
      return
    }

    if (chosen && amountNum > balance) {
      addToast({ title: `Only ${formatCurrency(balance)} is due on ${chosen.courseName}`, description: 'Lower the amount, or choose "Leave it for the associate".', variant: 'danger' })
      return
    }

    if (!studentName.trim()) {
      addToast({ title: 'Enter the student name', variant: 'danger' })
      return
    }
    if (studentPhone.replace(/\D/g, '').length < 10) {
      addToast({ title: 'Enter the mobile number', description: 'At least 10 digits.', variant: 'danger' })
      return
    }
    if (!reference.trim()) {
      addToast({ title: 'Enter the reference number', variant: 'danger' })
      return
    }
    if (!proof) {
      addToast({ title: 'Attach the payment proof', description: 'A screenshot or photo of the payment is required.', variant: 'danger' })
      return
    }

    setSubmitting(true)
    try {
      // Today keeps the clock time; an earlier date is filed at midday.
      const occurredAt = paymentDate && paymentDate !== istToday() ? new Date(`${paymentDate}T12:00:00`).toISOString() : undefined
      const paymentId = chosen ? (await recordStudentPayment({
        studentCourseId: chosen.studentCourseId,
        amount: amountNum,
        method: mode,
        reference: reference.trim(),
        occurredAt,
        notes: notes || undefined,
      })).id : await recordPendingPayment({
        associateId: selectedAssociate.associateId,
        amount: amountNum,
        method: mode,
        reference: reference.trim(),
        occurredAt,
        notes: notes || undefined,
        studentName: studentName.trim() || undefined,
        studentPhone: studentPhone.trim() || undefined,
        studentEmail: studentEmail.trim() || undefined,
      })
      if (proof) {
        try {
          await uploadProof(paymentId, proof)
        } catch (proofErr) {
          addToast({ title: 'Payment saved, but the proof was not uploaded', description: `${errorMessage(proofErr)} Add it from Payments.`, variant: 'danger' })
        }
      }
      addToast({
        title: 'Payment recorded',
        description: chosen
          ? `${formatCurrency(amountNum)} added to ${studentName} for ${chosen.courseName}.`
          : `${formatCurrency(amountNum)} recorded against ${selectedAssociate.name}. They'll complete student details to finish enrollment.`,
        variant: 'success',
      })
      resetForm()
    } catch (err) {
      addToast({ title: 'Could not record payment', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit = Boolean(selectedAssociate) && Number(amount) > 0

  return (
    <>
      <Header title="Manual Payment" subtitle="One form: who paid, how much, the reference number and the proof" />
      <PageContainer className="max-w-2xl space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={ReceiptText} title="Requires Supabase" description="Manual payments need a real backend connection." />
        ) : (
          <>
            {/* Waits for the associate list: a pick needs it to select the student's associate. */}
            {!loading && (
              <Card>
                <CardContent>
                  <PersonPicker label="Paying for an existing student? Pick them and the form fills itself" onPick={fillFromStudent} />
                </CardContent>
              </Card>
            )}

            {student && (
              <Card className="border-success/30">
                <CardContent className="space-y-3">
                  <p className="text-sm text-fg">
                    <span className="font-semibold">{student.name}</span> · {student.phone} is already enrolled.
                  </p>
                  {open.length > 0 ? (
                    <>
                      <Select
                        label="Which course is this payment for?"
                        value={chosenId}
                        onChange={(e) => setCourseChoice(e.target.value)}
                        options={[
                          ...open.map((e) => ({ value: e.studentCourseId, label: `${e.courseName} · ${formatCurrency(e.courseFee - e.amountPaid)} due` })),
                          { value: '', label: 'Leave it for the associate to place' },
                        ]}
                      />
                      {chosen && <p className="text-xs text-fg-muted">It will be added to this course straight away.</p>}
                    </>
                  ) : (
                    <p className="text-xs text-fg-muted">Nothing is due on their courses. The payment goes to the associate to place.</p>
                  )}
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Select
                  label="Associate"
                  value={selectedAssociate?.associateId ?? ''}
                  onChange={(e) => setSelectedAssociate((associates ?? []).find((a) => a.associateId === e.target.value) ?? null)}
                  options={[{ value: '', label: loading ? 'Loading associates…' : 'Choose the associate' }, ...(associates ?? []).map((a) => ({ value: a.associateId, label: a.phone ? `${a.name} · ${a.phone}` : a.name }))]}
                  wrapperClassName="sm:col-span-2"
                />
                <Input label="Student Name" value={studentName} onChange={(e) => setStudentName(e.target.value)} />
                <Input label="Mobile Number" inputMode="tel" value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)} />
                <Input label="Email (optional)" value={studentEmail} onChange={(e) => setStudentEmail(e.target.value)} wrapperClassName="sm:col-span-2" />
                <Input label="Amount (₹)" type="number" step="0.01" placeholder="10000" value={amount} onChange={(e) => setAmount(e.target.value)} />
                <Select label="Payment Mode" value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)} options={PAYMENT_METHOD_OPTIONS} />
                <Input label="Payment Date" type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
                <Input label="Reference Number" placeholder="UPI ref / transaction id / receipt no." value={reference} onChange={(e) => setReference(e.target.value)} />
                <ProofField file={proof} onChange={setProof} className="sm:col-span-2" />
                <Textarea label="Notes (optional)" placeholder="Any context for this payment…" value={notes} onChange={(e) => setNotes(e.target.value)} wrapperClassName="sm:col-span-2" />
              </CardContent>
            </Card>

            <Button onClick={handleSubmit} loading={submitting} disabled={!canSubmit} className="w-full">
              Save Payment
            </Button>
          </>
        )}
      </PageContainer>
    </>
  )
}
