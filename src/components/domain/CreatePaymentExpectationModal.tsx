import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { createPaymentExpectation, parsePaymentExpectationErrorCode } from '@/services/paymentExpectations/paymentExpectationService'
import { useUiStore } from '@/store/uiStore'
import { formatCurrency, istDateOffset } from '@/lib/utils'
import type { FollowUpPriority } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface CreatePaymentExpectationModalProps {
  open: boolean
  onClose: () => void
  studentCourseId: string
  studentName: string
  remaining: number
  onCreated: () => void
}

/** Brief section 1: an optional expected FUTURE collection -- never a forced
 * EMI/installment. The associate decides the amount and date; nothing here
 * is derived or assumed. */
export function CreatePaymentExpectationModal({ open, onClose, studentCourseId, studentName, remaining, onCreated }: CreatePaymentExpectationModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState('')
  const [priority, setPriority] = useState<FollowUpPriority>('medium')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      // Starts at what is still owed; change it if they promised part of it.
      setAmount(remaining > 0 ? String(remaining) : '')
      setDate(istDateOffset(7))
      setPriority('medium')
      setNotes('')
    }
  }, [open])

  async function handleSubmit() {
    const amountNum = Number(amount)
    if (!amountNum || amountNum <= 0 || !date) {
      addToast({ title: 'Enter an amount and a date', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      await createPaymentExpectation({ studentCourseId, expectedAmount: amountNum, expectedDate: date, priority, notes: notes || undefined })
      addToast({ title: 'Expected collection created', description: `${formatCurrency(amountNum)} for ${studentName}`, variant: 'success' })
      onCreated()
      onClose()
    } catch (err) {
      const code = parsePaymentExpectationErrorCode(errorMessage(err) ?? '')
      addToast({ title: code === 'NO_ASSOCIATE' ? 'This student has no assigned associate' : 'Could not create expected collection', variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Expected Collection"
      subtitle={studentName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting} disabled={!amount || !date}>
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-fg-subtle">
          Remaining balance: <span className="font-medium text-fg">{formatCurrency(remaining)}</span>. This is a reminder for the
          associate — it does not record a payment.
        </p>
        <Input label="Expected Amount (₹)" type="number" placeholder="6000" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Input label="Expected Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Select
          label="Priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value as FollowUpPriority)}
          options={[
            { label: 'Urgent', value: 'urgent' },
            { label: 'High', value: 'high' },
            { label: 'Medium', value: 'medium' },
            { label: 'Low', value: 'low' },
          ]}
        />
        <Textarea label="Notes (optional)" placeholder="Any context…" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Modal>
  )
}
