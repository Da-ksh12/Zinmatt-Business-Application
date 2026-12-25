import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Input'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import type { FollowUp } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface CancelFollowUpModalProps {
  open: boolean
  onClose: () => void
  followUp: FollowUp | null
  onCancelled: (followUp: FollowUp) => void
}

export function CancelFollowUpModal({ open, onClose, followUp, onCancelled }: CancelFollowUpModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  if (!followUp) return null

  async function handleSubmit() {
    if (!followUp) return
    setSubmitting(true)
    try {
      const updated = await mockApi.cancelFollowUp(followUp.id, reason || undefined)
      onCancelled(updated)
      addToast({ title: 'Follow-up cancelled', description: followUp.personName, variant: 'default' })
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
      title="Cancel Follow-up"
      subtitle={followUp.personName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Back
          </Button>
          <Button variant="danger" onClick={handleSubmit} loading={submitting}>
            Cancel Follow-up
          </Button>
        </>
      }
    >
      <Textarea label="Reason (optional)" placeholder="Why is this being cancelled?" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  )
}
