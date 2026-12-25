import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { ProofField } from '@/components/domain/PaymentProof'
import { uploadProof } from '@/services/payments/proofService'
import { recordPayment } from '@/services/students/studentService'
import { useUiStore } from '@/store/uiStore'
import { formatCurrency, istToday } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { PaymentMode, Student } from '@/data/types'

const METHODS: { label: string; value: PaymentMode }[] = [
  { label: 'Cash', value: 'cash' },
  { label: 'UPI / QR', value: 'upi' },
  { label: 'Card', value: 'card' },
  { label: 'Bank Transfer', value: 'bank_transfer' },
]

/** Money received from an existing student, with its proof. */
export function RecordPaymentModal({ open, onClose, student, onRecorded, suggested }: { open: boolean; onClose: () => void; student: Student; onRecorded: () => void; suggested?: number }) {
  const addToast = useUiStore((s) => s.addToast)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMode>('upi')
  const [reference, setReference] = useState('')
  const [proof, setProof] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const due = Math.round((student.courseFee - student.amountPaid) * 100) / 100

  useEffect(() => {
    if (open) {
      // An instalment being collected starts at its own amount, not the whole balance.
      setAmount(due > 0 ? String(suggested && suggested < due ? suggested : due) : '')
      setReference('')
      setProof(null)
    }
  }, [open])

  async function save() {
    const value = Number(amount)
    if (!value || value <= 0 || value > due) {
      addToast({ title: `Enter an amount up to ${formatCurrency(due)}`, variant: 'danger' })
      return
    }
    setSaving(true)
    try {
      const payment = await recordPayment({
        studentId: student.id,
        studentCourseId: student.studentCourseId!,
        amount: value,
        mode: method,
        reference: reference.trim() || undefined,
        date: istToday(),
        associateId: student.associateId,
      })
      if (proof && method !== 'cash') {
        try {
          await uploadProof(payment.id, proof)
        } catch (err) {
          addToast({ title: 'Payment saved, but the proof was not uploaded', description: `${errorMessage(err)} Add it from the payment list.`, variant: 'danger' })
        }
      }
      addToast({ title: 'Payment recorded', description: `${formatCurrency(value)} from ${student.name}`, variant: 'success' })
      onRecorded()
      onClose()
    } catch (err) {
      addToast({ title: 'Could not record the payment', description: (errorMessage(err) ?? '').replace(/^[A-Z_]+: /, ''), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record payment"
      subtitle={`${student.name} · ${student.courseName} · ${formatCurrency(due)} due`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Save payment
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="Amount (₹)" type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Select label="Payment mode" value={method} onChange={(e) => setMethod(e.target.value as PaymentMode)} options={METHODS} />
        <Input label="Reference (UTR / transaction id)" value={reference} onChange={(e) => setReference(e.target.value)} wrapperClassName="sm:col-span-2" />
        {method !== 'cash' && <ProofField file={proof} onChange={setProof} className="sm:col-span-2" />}
      </div>
    </Modal>
  )
}
