import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { PersonPicker } from '@/components/domain/PersonPicker'
import type { PersonMatch } from '@/services/people/peopleService'
import { formatCurrency, istToday } from '@/lib/utils'
import { useUiStore } from '@/store/uiStore'
import { followUpTypeMeta } from '@/lib/status'
import type { FollowUp } from '@/data/types'
import { errorMessage } from '@/lib/errors'

const TYPE_OPTIONS = Object.entries(followUpTypeMeta).map(([value, meta]) => ({ value, label: meta.label }))

interface ScheduleFollowUpModalProps {
  open: boolean
  onClose: () => void
  onScheduled: (followUp: FollowUp) => void
  prefill?: { personName?: string; phone?: string; leadId?: string; studentId?: string; reason?: string }
}

export function ScheduleFollowUpModal({ open, onClose, onScheduled, prefill }: ScheduleFollowUpModalProps) {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const locked = Boolean(prefill?.personName)
  const [form, setForm] = useState({
    personName: prefill?.personName ?? '',
    phone: prefill?.phone ?? '',
    reason: prefill?.reason ?? '',
    notes: '',
    type: 'general' as FollowUp['type'],
    date: istToday(),
    time: '10:00',
    priority: 'medium' as FollowUp['priority'],
  })
  const [submitting, setSubmitting] = useState(false)
  // Who was picked from the search, so the follow-up is linked to them.
  const [picked, setPicked] = useState<PersonMatch | null>(null)

  function pick(person: PersonMatch) {
    setPicked(person)
    const s = person.student
    const owed = s && s.paymentStatus !== 'refunded' ? s.courseFee - s.amountPaid : 0
    setForm((f) => ({
      ...f,
      personName: person.name,
      phone: person.phone,
      reason: f.reason || (owed > 0 ? `Collect balance ${formatCurrency(owed)}` : 'Follow up'),
      type: owed > 0 ? 'payment_reminder' : f.type,
    }))
  }

  useEffect(() => {
    if (open) {
      setForm((f) => ({
        ...f,
        personName: prefill?.personName ?? f.personName,
        phone: prefill?.phone ?? f.phone,
        reason: prefill?.reason ?? f.reason,
      }))
    }
  }, [open, prefill])

  async function handleSubmit() {
    if (!form.reason.trim() || !form.personName.trim() || !form.phone.trim()) {
      addToast({ title: 'Name, phone and reason are required', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const followUp = await mockApi.addFollowUp({
        ...form,
        leadId: prefill?.leadId ?? (picked?.kind === 'lead' && picked.phone === form.phone ? picked.id : undefined),
        studentId: prefill?.studentId ?? (picked?.kind === 'student' && picked.phone === form.phone ? picked.id : undefined),
        associateId,
      })
      onScheduled(followUp)
      if (!locked) {
        setPicked(null)
        setForm((f) => ({ ...f, personName: '', phone: '', reason: '', notes: '' }))
      }
      addToast({ title: 'Follow-up scheduled', description: `${form.personName} · ${form.date} at ${form.time}`, variant: 'success' })
      onClose()
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule Follow-up"
      subtitle={prefill?.personName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            Schedule
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {!locked && (
          <>
            <div className="sm:col-span-2">
              <PersonPicker leads label="Who is it? Pick them and the details fill in" onPick={pick} />
            </div>
            <Input
              label="Name"
              placeholder="Rahul Sharma"
              value={form.personName}
              onChange={(e) => setForm((f) => ({ ...f, personName: e.target.value }))}
            />
            <Input
              label="Phone"
              placeholder="+91 98765 43210"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </>
        )}
        <Input
          label="Reason"
          placeholder="Close Payment"
          value={form.reason}
          onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
        <Input label="Date" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
        <Input label="Time" type="time" value={form.time} onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))} />
        <Select
          label="Type"
          value={form.type}
          onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as FollowUp['type'] }))}
          options={TYPE_OPTIONS}
        />
        <Select
          label="Priority"
          value={form.priority}
          onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as FollowUp['priority'] }))}
          options={[
            { label: 'High', value: 'high' },
            { label: 'Medium', value: 'medium' },
            { label: 'Low', value: 'low' },
          ]}
          wrapperClassName="sm:col-span-2"
        />
        <Textarea
          label="Notes"
          placeholder="Anything to remember for this call…"
          value={form.notes}
          onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
      </div>
    </Modal>
  )
}
