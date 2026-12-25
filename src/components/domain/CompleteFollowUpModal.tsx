import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Textarea } from '@/components/ui/Input'
import { mockApi } from '@/services/mockApi'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { suggestNextFollowUp } from '@/services/followups/followupService'
import { followUpOutcomesByType, followUpTypeMeta, suggestNextFollowUpLocal } from '@/lib/status'
import { useUiStore } from '@/store/uiStore'
import { cn, toLocalDateAndTime } from '@/lib/utils'
import type { FollowUp } from '@/data/types'

interface CompleteFollowUpModalProps {
  open: boolean
  onClose: () => void
  followUp: FollowUp | null
  onCompleted: (result: { followUp: FollowUp; nextFollowUp?: FollowUp }) => void
}

export function CompleteFollowUpModal({ open, onClose, followUp, onCompleted }: CompleteFollowUpModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [outcome, setOutcome] = useState('')
  const [notes, setNotes] = useState('')
  const [suggestion, setSuggestion] = useState<{ type: FollowUp['type']; delayHours: number; title: string } | null>(null)
  const [createNext, setCreateNext] = useState(true)
  const [nextDate, setNextDate] = useState('')
  const [nextTime, setNextTime] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setOutcome('')
      setNotes('')
      setSuggestion(null)
      setCreateNext(true)
    }
  }, [open, followUp?.id])

  useEffect(() => {
    if (!outcome || !followUp) {
      setSuggestion(null)
      return
    }
    let cancelled = false
    async function loadSuggestion() {
      const s = isSupabaseConfigured ? await suggestNextFollowUp(followUp!.type, outcome).catch(() => null) : suggestNextFollowUpLocal(outcome)
      if (cancelled) return
      setSuggestion(s)
      if (s) {
        const { date, time } = toLocalDateAndTime(new Date(Date.now() + s.delayHours * 3600_000).toISOString())
        setNextDate(date)
        setNextTime(time)
      }
    }
    loadSuggestion()
    return () => {
      cancelled = true
    }
  }, [outcome, followUp])

  if (!followUp) return null
  const outcomeOptions = followUpOutcomesByType[followUp.type]

  async function handleSubmit() {
    if (!outcome || !followUp) return
    setSubmitting(true)
    try {
      const result = await mockApi.completeFollowUp(followUp.id, outcome, notes || undefined, {
        createNext: createNext && Boolean(suggestion),
        nextType: suggestion?.type,
        nextScheduledAt: suggestion ? new Date(`${nextDate}T${nextTime}:00`).toISOString() : undefined,
        nextTitle: suggestion?.title,
      })
      onCompleted(result)
      addToast({
        title: 'Follow-up completed',
        description: result.nextFollowUp ? `Next: ${result.nextFollowUp.reason}` : undefined,
        variant: 'success',
      })
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Complete Follow-up"
      subtitle={followUp.personName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting} disabled={!outcome}>
            Mark Complete
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-sm font-medium text-fg">Outcome</p>
          <div className="flex flex-wrap gap-2">
            {outcomeOptions.map((opt) => (
              <button
                key={opt.code}
                onClick={() => setOutcome(opt.code)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  outcome === opt.code ? 'border-primary bg-primary-tint text-primary' : 'border-border text-fg-muted hover:bg-surface-muted',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <Textarea label="Notes" placeholder="What happened…" value={notes} onChange={(e) => setNotes(e.target.value)} />

        {suggestion && (
          <div className="rounded-xl border border-primary/20 bg-primary-tint p-4">
            <label className="flex items-start gap-2.5">
              <input
                type="checkbox"
                checked={createNext}
                onChange={(e) => setCreateNext(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 rounded border-border-strong accent-primary"
              />
              <span className="text-sm text-fg">
                Also schedule <span className="font-medium">{suggestion.title}</span> ({followUpTypeMeta[suggestion.type].label})
              </span>
            </label>
            {createNext && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
                <Input label="Time" type="time" value={nextTime} onChange={(e) => setNextTime(e.target.value)} />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
