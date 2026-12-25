import { useEffect, useState } from 'react'
import { IdCard } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { ProofField } from '@/components/domain/PaymentProof'
import { uploadProof } from '@/services/payments/proofService'
import { PersonPicker } from '@/components/domain/PersonPicker'
import type { PersonMatch } from '@/services/people/peopleService'
import { useUiStore } from '@/store/uiStore'
import { useAsync } from '@/hooks/useAsync'
import { courses as mockCourses } from '@/data/mock/courses'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listCourses, listBatches } from '@/services/courses/courseService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { useOrgRole } from '@/hooks/useOrgRole'
import { saveStudentKyc, uploadKycFile } from '@/services/students/kycService'
import { formatCurrency, phoneKey } from '@/lib/utils'
import type { PaymentMode, Student, UnreconciledPayment } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface EnrollStudentModalProps {
  open: boolean
  onClose: () => void
  onEnrolled: (student: Student) => void
  prefill?: { name?: string; phone?: string; email?: string; leadId?: string }
  /** When enrolling from an already-received, unreconciled Razorpay payment
   * (brief section 12) -- folds it in as the initial payment instead of
   * asking the associate to re-enter an amount. */
  reconcilePayment?: UnreconciledPayment
}

const PAYMENT_METHOD_OPTIONS: { label: string; value: PaymentMode }[] = [
  { label: 'Cash', value: 'cash' },
  { label: 'UPI / QR', value: 'upi' },
  { label: 'Card', value: 'card' },
  { label: 'Bank Transfer', value: 'bank_transfer' },
  { label: 'Razorpay', value: 'razorpay' },
]

export function EnrollStudentModal({ open, onClose, onEnrolled, prefill, reconcilePayment }: EnrollStudentModalProps) {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const role = useOrgRole()
  // Associates cannot set a fee and must choose the batch; admins and franchises say whose student it is.
  const isAssociate = role === 'associate'
  const isAdmin = role === 'admin' || role === 'super_admin'
  const mayAssign = isAdmin || role === 'franchise' || role === 'sub_franchise'
  const [assignTo, setAssignTo] = useState('')
  const { data: roster } = useAsync(
    () => (isSupabaseConfigured && open && mayAssign && !reconcilePayment ? getAssociateRoster() : Promise.resolve([])),
    [open, mayAssign, reconcilePayment?.id],
  )

  const { data: realCourses } = useAsync(() => (isSupabaseConfigured && open ? listCourses() : Promise.resolve(null)), [open])
  // Real mode never falls back to the demo course list (its ids aren't real
  // UUIDs -- enrolling against one would fail server-side).
  const courses = isSupabaseConfigured ? (realCourses ?? []) : mockCourses

  const [form, setForm] = useState({
    name: prefill?.name ?? '',
    phone: prefill?.phone ?? '',
    email: prefill?.email ?? '',
    courseId: '',
    batch: '',
    batchId: '',
    courseFee: '',
    initialPaymentAmount: '',
    initialPaymentMethod: 'cash' as PaymentMode,
    initialPaymentReference: '',
    notes: '',
    aadhaarNumber: '',
    panNumber: '',
  })
  const [aadhaarFile, setAadhaarFile] = useState<File | null>(null)
  const [panFile, setPanFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [proof, setProof] = useState<File | null>(null)
  // A lead picked from the search is converted by this enrollment.
  const [pickedLead, setPickedLead] = useState<PersonMatch | null>(null)

  function pick(person: PersonMatch) {
    setPickedLead(person.kind === 'lead' ? person : null)
    setForm((f) => ({ ...f, name: person.name, phone: person.phone, email: person.email }))
  }

  const { data: realBatches } = useAsync(
    () => (isSupabaseConfigured && open && form.courseId ? listBatches(form.courseId) : Promise.resolve(null)),
    [open, form.courseId],
  )

  // Money already received from the number being typed -- entering it again as
  // an initial payment would count it twice.
  const { data: waiting } = useAsync(
    () => (open && !reconcilePayment ? mockApi.listUnreconciledPayments() : Promise.resolve([])),
    [open, reconcilePayment?.id],
  )
  const typedKey = phoneKey(form.phone)
  const waitingTotal = typedKey ? (waiting ?? []).filter((p) => phoneKey(p.payerPhone) === typedKey).reduce((sum, p) => sum + p.amount, 0) : 0

  // Searched by the number itself, so older students are found too.
  const { data: knownStudents } = useAsync(
    () => (isSupabaseConfigured && open && typedKey ? mockApi.listStudents({ search: typedKey.slice(-5) }) : Promise.resolve([])),
    [open, typedKey],
  )
  const existing = typedKey ? (knownStudents ?? []).find((s) => phoneKey(s.phone) === typedKey) : undefined

  useEffect(() => {
    if (open) {
      const firstCourse = courses[0]
      setForm((f) => ({
        ...f,
        // The paying customer's own details (from Razorpay's checkout,
        // migration 0107) take priority over a lead's prefill -- they're
        // who's actually enrolling here, not necessarily the lead record.
        name: reconcilePayment?.payerName ?? prefill?.name ?? f.name,
        phone: reconcilePayment?.payerPhone ?? prefill?.phone ?? f.phone,
        email: reconcilePayment?.payerEmail ?? prefill?.email ?? f.email,
        courseId: f.courseId || firstCourse?.id || '',
        courseFee: f.courseFee || (firstCourse ? String(firstCourse.price) : ''),
        initialPaymentAmount: reconcilePayment ? String(reconcilePayment.amount) : f.initialPaymentAmount,
      }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill, reconcilePayment])

  useEffect(() => {
    if (open && courses.length > 0 && !form.courseId) {
      setForm((f) => ({ ...f, courseId: courses[0].id, courseFee: f.courseFee || String(courses[0].price) }))
    }
  }, [open, courses, form.courseId])

  useEffect(() => {
    if (!isAssociate && realBatches && realBatches.length > 0 && !form.batchId) {
      setForm((f) => ({ ...f, batchId: realBatches[0].id, batch: realBatches[0].name }))
    }
  }, [realBatches, form.batchId, isAssociate])

  // Typing a number we know fills the rest; anything already typed is kept.
  useEffect(() => {
    if (existing) setForm((f) => ({ ...f, name: f.name || existing.name, email: f.email || existing.email }))
  }, [existing?.id])

  async function handleSubmit() {
    if (!form.name.trim() || !form.phone.trim()) {
      addToast({ title: 'Name and phone are required', variant: 'danger' })
      return
    }
    if (isSupabaseConfigured && !form.courseId) {
      addToast({ title: 'Choose a course', description: 'No course exists yet -- ask your admin to add one under Courses.', variant: 'danger' })
      return
    }
    if (!isSupabaseConfigured && !form.batch.trim()) return
    if (isAssociate && !form.batchId) {
      addToast({ title: 'Choose the batch number', description: 'If the course has no batch yet, ask your admin to add one.', variant: 'danger' })
      return
    }
    if (isAdmin && !reconcilePayment && (roster ?? []).length > 0 && !assignTo) {
      addToast({ title: 'Choose the associate for this student', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const student = await mockApi.enrollStudent({
        name: form.name,
        phone: form.phone,
        email: form.email,
        courseId: form.courseId,
        batch: form.batch,
        batchId: form.batchId || undefined,
        courseFee: form.courseFee ? Number(form.courseFee) : undefined,
        // A student enrolled from a payment belongs to whoever received it,
        // even when an admin does the enrolling.
        associateId: reconcilePayment?.associateId || assignTo || associateId,
        // Vestigial for the mock-mode fallback only -- the real signal is
        // initialPaymentAmount, which supports any flexible amount (brief
        // section 5), not just a binary full/EMI choice.
        paymentMode: 'emi',
        initialPaymentAmount: reconcilePayment ? undefined : form.initialPaymentAmount ? Number(form.initialPaymentAmount) : undefined,
        initialPaymentMethod: form.initialPaymentMethod,
        initialPaymentReference: form.initialPaymentReference || undefined,
        reconcilePaymentId: reconcilePayment?.id,
        notes: form.notes,
        leadId: prefill?.leadId ?? (pickedLead && pickedLead.phone === form.phone ? pickedLead.id : undefined),
      })
      // KYC is saved after enrollment succeeds -- save_student_kyc needs a
      // real student id that doesn't exist until this point. Best-effort:
      // a KYC save failure never rolls back or blocks the already-successful
      // enrollment, but IS surfaced so it isn't silently lost.
      if (isSupabaseConfigured && (form.aadhaarNumber.trim() || aadhaarFile || form.panNumber.trim() || panFile)) {
        try {
          const [aadhaarPath, panPath] = await Promise.all([
            aadhaarFile ? uploadKycFile(student.id, 'aadhaar', aadhaarFile) : Promise.resolve(undefined),
            panFile ? uploadKycFile(student.id, 'pan', panFile) : Promise.resolve(undefined),
          ])
          await Promise.all([
            form.aadhaarNumber.trim() || aadhaarPath ? saveStudentKyc(student.id, 'aadhaar', form.aadhaarNumber.trim() || undefined, aadhaarPath) : Promise.resolve(),
            form.panNumber.trim() || panPath ? saveStudentKyc(student.id, 'pan', form.panNumber.trim() || undefined, panPath) : Promise.resolve(),
          ])
        } catch (kycErr) {
          addToast({ title: 'Student enrolled, but KYC could not be saved', description: errorMessage(kycErr), variant: 'danger' })
        }
      }
      if (proof && form.initialPaymentMethod !== 'cash' && student.recordedPaymentId) {
        try {
          await uploadProof(student.recordedPaymentId, proof)
        } catch (proofErr) {
          addToast({ title: 'Payment saved, but the proof was not uploaded', description: `${errorMessage(proofErr)} Add it from Payments.`, variant: 'danger' })
        }
      }
      setProof(null)
      onEnrolled(student)
      // The next enrollment starts blank.
      setPickedLead(null)
      setForm((f) => ({ ...f, name: '', phone: '', email: '', initialPaymentAmount: '', initialPaymentReference: '', notes: '', aadhaarNumber: '', panNumber: '' }))
      setAadhaarFile(null)
      setPanFile(null)
      if (student.paymentWarning) {
        addToast({ title: 'Student enrolled, but the payment was not added', description: student.paymentWarning, variant: 'danger' })
      } else if (student.addedToExisting) {
        addToast({ title: `Added to ${student.name}`, description: 'This number is already their record, so no new student was created.', variant: 'success' })
      } else {
        addToast({ title: 'Student enrolled', description: `${student.name} has joined ${student.batch || student.courseName}.`, variant: 'success' })
      }
      onClose()
    } catch (err) {
      addToast({ title: 'Could not enroll student', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Enroll Student"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            Confirm Enrollment
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {isSupabaseConfigured && !prefill && !reconcilePayment && (
          <div className="sm:col-span-2">
            <PersonPicker leads label="Already a lead or student? Pick them and the details fill in" onPick={pick} />
          </div>
        )}
        {mayAssign && !reconcilePayment && (
          <Select
            label="Associate"
            value={assignTo}
            onChange={(e) => setAssignTo(e.target.value)}
            options={[{ value: '', label: isAdmin ? 'Choose the associate' : 'My own student' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]}
            wrapperClassName="sm:col-span-2"
          />
        )}
        <Input label="Full Name" placeholder="Rahul Sharma" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        <Input
          label="Phone Number"
          placeholder="+91 98765 43210"
          value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
        />
        {existing && (
          <div className="rounded-xl border border-primary/20 bg-primary-tint p-3.5 text-sm text-fg sm:col-span-2">
            This number already belongs to <span className="font-semibold">{existing.name}</span>
            {existing.enrollments?.length ? ` (${existing.enrollments.map((e) => e.courseName).join(', ')})` : ''}. No second student will be created.
            For a course they are already in, the payment is added to their balance. A different course is added to their record.
          </div>
        )}
        {waitingTotal > 0 && (
          <div className="rounded-xl border border-border bg-surface-muted p-3.5 text-sm text-fg sm:col-span-2">
            <span className="font-semibold">{formatCurrency(waitingTotal)}</span> from this number is already in New Payments. Don't enter that money
            again as an initial payment.
          </div>
        )}
        <Input
          label="Email Address"
          placeholder="rahul@gmail.com"
          value={form.email}
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
        <Select
          label="Course"
          value={form.courseId}
          onChange={(e) => {
            const course = courses.find((c) => c.id === e.target.value)
            setForm((f) => ({ ...f, courseId: e.target.value, courseFee: String(course?.price ?? ''), batchId: '', batch: '' }))
          }}
          options={courses.map((c) => ({ label: `${c.name} (${c.tier}) — ${formatCurrency(c.price, { compact: true })}`, value: c.id }))}
          wrapperClassName="sm:col-span-2"
        />
        {isSupabaseConfigured && realBatches ? (
          <Select
            label="Batch / Timing"
            value={form.batchId}
            onChange={(e) => {
              const batch = realBatches.find((b) => b.id === e.target.value)
              setForm((f) => ({ ...f, batchId: e.target.value, batch: batch?.name ?? '' }))
            }}
            options={
              realBatches.length > 0
                ? [...(isAssociate ? [{ label: 'Choose the batch number', value: '' }] : []), ...realBatches.map((b) => ({ label: b.timing ? `${b.name} · ${b.timing}` : b.name, value: b.id }))]
                : [{ label: 'No batches yet for this course', value: '' }]
            }
          />
        ) : (
          <Input label="Batch" placeholder="Batch 15" value={form.batch} onChange={(e) => setForm((f) => ({ ...f, batch: e.target.value }))} />
        )}
        <Input
          label="Course Fee (₹)"
          type="number"
          disabled={isAssociate}
          value={form.courseFee}
          onChange={(e) => setForm((f) => ({ ...f, courseFee: e.target.value }))}
        />

        {reconcilePayment ? (
          <div className="rounded-xl border border-primary/20 bg-primary-tint p-4 text-sm sm:col-span-2">
            Using the already-received Razorpay payment of{' '}
            <span className="font-semibold">{formatCurrency(reconcilePayment.amount)}</span> as this student's initial payment.
          </div>
        ) : (
          <>
            <Input
              label="Initial Payment (₹, optional)"
              type="number"
              placeholder="0"
              value={form.initialPaymentAmount}
              onChange={(e) => setForm((f) => ({ ...f, initialPaymentAmount: e.target.value }))}
            />
            <Select
              label="Payment Method"
              value={form.initialPaymentMethod}
              onChange={(e) => setForm((f) => ({ ...f, initialPaymentMethod: e.target.value as PaymentMode }))}
              options={PAYMENT_METHOD_OPTIONS}
            />
            <Input
              label="Reference (optional)"
              placeholder="UPI ref / transaction id…"
              value={form.initialPaymentReference}
              onChange={(e) => setForm((f) => ({ ...f, initialPaymentReference: e.target.value }))}
              wrapperClassName="sm:col-span-2"
            />
            {isSupabaseConfigured && form.initialPaymentMethod !== 'cash' && Number(form.initialPaymentAmount) > 0 && (
              <ProofField file={proof} onChange={setProof} className="sm:col-span-2" />
            )}
          </>
        )}

        {isSupabaseConfigured && (
          <div className="space-y-3 rounded-xl border border-border bg-surface-muted p-4 sm:col-span-2">
            <div className="flex items-center gap-2">
              <IdCard className="size-4 text-fg-muted" />
              <p className="text-sm font-semibold text-fg">KYC Details</p>
              <span className="text-xs text-fg-subtle">(optional -- can be added later)</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Aadhaar Number"
                placeholder="XXXX XXXX XXXX"
                value={form.aadhaarNumber}
                onChange={(e) => setForm((f) => ({ ...f, aadhaarNumber: e.target.value }))}
              />
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-fg">Aadhaar Document</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={(e) => setAadhaarFile(e.target.files?.[0] ?? null)}
                  className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg hover:file:bg-surface-hover"
                />
              </div>
              <Input
                label="PAN Number"
                placeholder="ABCDE1234F"
                value={form.panNumber}
                onChange={(e) => setForm((f) => ({ ...f, panNumber: e.target.value.toUpperCase() }))}
              />
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-fg">PAN Document</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={(e) => setPanFile(e.target.files?.[0] ?? null)}
                  className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg hover:file:bg-surface-hover"
                />
              </div>
            </div>
            <p className="text-xs text-fg-subtle">Documents are stored privately and only visible to authorized admin staff. Numbers are masked everywhere else.</p>
          </div>
        )}

        <Textarea
          label="Notes"
          placeholder="Any notes about this student…"
          value={form.notes}
          onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
      </div>
    </Modal>
  )
}
