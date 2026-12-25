import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import type { FollowUp } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface RescheduleFollowUpModalProps {
  open: boolean
  onClose: () => void
  followUp: FollowUp | null
  /** 'snooze' moves the follow-up into the snoozed state (a deliberate pause);
   * 'reschedule' just moves scheduled_at and, per the backend, also clears a
   * stale missed/overdue status back to pending -- see docs/followup-engine.md. */
  mode: 'reschedule' | 'snooze'
  onUpdated: (followUp: FollowUp) => void
}

export function RescheduleFollowUpModal({ open, onClose, followUp, mode, onUpdated }: RescheduleFollowUpModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open && followUp) {
      setDate(followUp.date)
      setTime(followUp.time)
    }
  }, [open, followUp])

  if (!followUp) return null

  async function handleSubmit() {
    if (!date || !time || !followUp) return
    setSubmitting(true)
    try {
      const updated =
        mode === 'snooze'
          ? await mockApi.snoozeFollowUp(followUp.id, new Date(`${date}T${time}:00`).toISOString())
          : await mockApi.rescheduleFollowUp(followUp.id, date, time)
      onUpdated(updated)
      addToast({ title: mode === 'snooze' ? 'Follow-up snoozed' : 'Follow-up rescheduled', description: followUp.personName, variant: 'success' })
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
      title={mode === 'snooze' ? 'Snooze Follow-up' : 'Reschedule Follow-up'}
      subtitle={followUp.personName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            {mode === 'snooze' ? 'Snooze' : 'Reschedule'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Input label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
      </div>
    </Modal>
  )
}
