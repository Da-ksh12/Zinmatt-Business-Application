import { useState } from 'react'
import { Ban, Calendar, Check, Clock3, MoreHorizontal, Phone, Play } from 'lucide-react'
import type { FollowUp } from '@/data/types'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { ActionSheet, type ActionSheetItem } from '@/components/ui/ActionSheet'
import { formatTime12h } from '@/lib/utils'
import { followUpPriorityMeta, followUpStatusMeta } from '@/lib/status'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import { CompleteFollowUpModal } from './CompleteFollowUpModal'
import { RescheduleFollowUpModal } from './RescheduleFollowUpModal'
import { CancelFollowUpModal } from './CancelFollowUpModal'

function isOverdue(f: FollowUp): boolean {
  return (f.status === 'pending' || f.status === 'in_progress' || f.status === 'overdue') && new Date(`${f.date}T${f.time}`).getTime() < Date.now()
}

function inHours(hours: number): string {
  return new Date(Date.now() + hours * 3600_000).toISOString()
}

function tomorrowMorning(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d.toISOString()
}

export function FollowUpRow({ followUp, onChanged }: { followUp: FollowUp; onChanged?: (updated: FollowUp) => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [rescheduleOpen, setRescheduleOpen] = useState(false)
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)

  const priority = followUpPriorityMeta[followUp.priority]
  const status = followUpStatusMeta[followUp.status]
  const overdue = isOverdue(followUp)
  const active = followUp.status === 'pending' || followUp.status === 'in_progress' || followUp.status === 'snoozed'

  async function handleQuickSnooze(iso: string) {
    const updated = await mockApi.snoozeFollowUp(followUp.id, iso)
    onChanged?.(updated)
    addToast({ title: 'Snoozed', description: followUp.personName, variant: 'success' })
  }

  async function handleStart() {
    const updated = await mockApi.startFollowUp(followUp.id)
    onChanged?.(updated)
  }

  const items: ActionSheetItem[] = [
    { icon: Phone, label: 'Call', onClick: () => window.open(`tel:${followUp.phone.replace(/\s+/g, '')}`) },
    ...(active
      ? [
          { icon: Check, label: 'Complete', onClick: () => setCompleteOpen(true) },
          ...(followUp.status === 'pending' ? [{ icon: Play, label: 'Start', onClick: handleStart }] : []),
          { icon: Clock3, label: 'Snooze 1 hour', onClick: () => handleQuickSnooze(inHours(1)) },
          { icon: Clock3, label: 'Snooze later today', onClick: () => handleQuickSnooze(inHours(4)) },
          { icon: Clock3, label: 'Snooze until tomorrow', onClick: () => handleQuickSnooze(tomorrowMorning()) },
          { icon: Clock3, label: 'Snooze — custom…', onClick: () => setSnoozeOpen(true) },
          { icon: Calendar, label: 'Reschedule…', onClick: () => setRescheduleOpen(true) },
          { icon: Ban, label: 'Cancel', tone: 'danger' as const, onClick: () => setCancelOpen(true) },
        ]
      : []),
  ]

  return (
    <div className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
      <Avatar name={followUp.personName} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-fg">{followUp.personName}</p>
          <Badge tone={priority.tone}>{priority.label}</Badge>
          {overdue ? <Badge tone="danger">Overdue</Badge> : followUp.status !== 'pending' && <Badge tone={status.tone}>{status.label}</Badge>}
        </div>
        <p className="truncate text-sm text-fg-muted">{followUp.reason}</p>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-subtle">
          <Clock3 className="size-3.5" />
          {formatTime12h(followUp.time)} · {followUp.phone}
        </div>
      </div>
      <div className="flex shrink-0 gap-1.5">
        {active && (
          <button
            onClick={() => setCompleteOpen(true)}
            aria-label="Complete follow-up"
            title="Complete"
            className="flex size-8 items-center justify-center rounded-lg bg-success-tint text-success-strong transition-transform hover:scale-105"
          >
            <Check className="size-4" />
          </button>
        )}
        <a
          href={`tel:${followUp.phone.replace(/\s+/g, '')}`}
          aria-label="Call"
          title="Call"
          className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted transition-transform hover:scale-105 hover:text-fg"
        >
          <Phone className="size-4" />
        </a>
        <button
          onClick={() => setSheetOpen(true)}
          aria-label="More actions"
          title="More actions"
          className="flex size-8 items-center justify-center rounded-lg bg-surface-muted text-fg-muted transition-transform hover:scale-105 hover:text-fg"
        >
          <MoreHorizontal className="size-4" />
        </button>
      </div>

      <ActionSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={followUp.personName} subtitle={followUp.reason} items={items} />

      <CompleteFollowUpModal
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        followUp={followUp}
        onCompleted={(result) => onChanged?.(result.followUp)}
      />
      <RescheduleFollowUpModal
        open={rescheduleOpen}
        onClose={() => setRescheduleOpen(false)}
        followUp={followUp}
        mode="reschedule"
        onUpdated={(updated) => onChanged?.(updated)}
      />
      <RescheduleFollowUpModal
        open={snoozeOpen}
        onClose={() => setSnoozeOpen(false)}
        followUp={followUp}
        mode="snooze"
        onUpdated={(updated) => onChanged?.(updated)}
      />
      <CancelFollowUpModal open={cancelOpen} onClose={() => setCancelOpen(false)} followUp={followUp} onCancelled={(updated) => onChanged?.(updated)} />
    </div>
  )
}
