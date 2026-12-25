import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { FilterChip } from '@/components/ui/FilterChip'
import { followUpPriorityMeta, followUpTypeMeta } from '@/lib/status'
import type { FollowUpPriority, FollowUpType } from '@/data/types'

const PRIORITY_OPTIONS = Object.entries(followUpPriorityMeta)
  .filter(([value]) => value !== 'overdue')
  .map(([value, meta]) => ({ value: value as FollowUpPriority, label: meta.label }))

const TYPE_OPTIONS: { value: FollowUpType; label: string }[] = Object.entries(followUpTypeMeta).map(([value, meta]) => ({
  value: value as FollowUpType,
  label: meta.label,
}))

export interface FollowUpFilterState {
  priorities: FollowUpPriority[]
  types: FollowUpType[]
}

export const EMPTY_FOLLOWUP_FILTERS: FollowUpFilterState = { priorities: [], types: [] }

interface FollowUpFilterModalProps {
  open: boolean
  onClose: () => void
  value: FollowUpFilterState
  onApply: (next: FollowUpFilterState) => void
}

export function FollowUpFilterModal({ open, onClose, value, onApply }: FollowUpFilterModalProps) {
  const [draft, setDraft] = useState<FollowUpFilterState>(value)

  useEffect(() => {
    if (open) setDraft(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  function toggle<T>(list: T[], item: T): T[] {
    return list.includes(item) ? list.filter((x) => x !== item) : [...list, item]
  }

  const totalActive = draft.priorities.length + draft.types.length

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Filter Follow-ups"
      subtitle={totalActive > 0 ? `${totalActive} active` : undefined}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setDraft(EMPTY_FOLLOWUP_FILTERS)
              onApply(EMPTY_FOLLOWUP_FILTERS)
            }}
          >
            Clear All
          </Button>
          <Button
            onClick={() => {
              onApply(draft)
              onClose()
            }}
          >
            Show Results
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-sm font-medium text-fg">Priority</p>
          <div className="flex flex-wrap gap-2">
            {PRIORITY_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                active={draft.priorities.includes(opt.value)}
                onClick={() => setDraft((d) => ({ ...d, priorities: toggle(d.priorities, opt.value) }))}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-fg">Type</p>
          <div className="flex flex-wrap gap-2">
            {TYPE_OPTIONS.map((opt) => (
              <FilterChip key={opt.value} active={draft.types.includes(opt.value)} onClick={() => setDraft((d) => ({ ...d, types: toggle(d.types, opt.value) }))}>
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
