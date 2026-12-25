import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { FilterChip } from '@/components/ui/FilterChip'
import { LEAD_SOURCES } from '@/data/mock/generators'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listLeadSources, listLeadTags } from '@/services/leads/leadService'
import { leadStatusMeta } from '@/lib/status'
import type { LeadStatus, LeadTag, Webinar } from '@/data/types'

const STATUS_OPTIONS: { value: LeadStatus; label: string }[] = Object.entries(leadStatusMeta).map(([value, meta]) => ({
  value: value as LeadStatus,
  label: meta.label,
}))

const CREATED_WITHIN_OPTIONS: { value: 7 | 30 | 90; label: string }[] = [
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
]

export interface LeadFilterState {
  statuses: LeadStatus[]
  sources: string[]
  webinarIds: string[]
  tagIds: string[]
  createdWithinDays: 7 | 30 | 90 | null
}

export const EMPTY_LEAD_FILTERS: LeadFilterState = { statuses: [], sources: [], webinarIds: [], tagIds: [], createdWithinDays: null }

interface LeadFilterModalProps {
  open: boolean
  onClose: () => void
  value: LeadFilterState
  onApply: (next: LeadFilterState) => void
  webinars: Webinar[]
}

export function LeadFilterModal({ open, onClose, value, onApply, webinars }: LeadFilterModalProps) {
  const [draft, setDraft] = useState<LeadFilterState>(value)
  const [sources, setSources] = useState<string[]>(LEAD_SOURCES)
  const [tags, setTags] = useState<LeadTag[]>([])

  // Re-seed the draft from the committed value each time the sheet opens.
  useEffect(() => {
    if (open) setDraft(value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!isSupabaseConfigured || !open) return
    listLeadSources()
      .then((names) => names.length > 0 && setSources(names))
      .catch(() => {})
    listLeadTags()
      .then(setTags)
      .catch(() => {})
  }, [open])

  function toggle<T>(list: T[], item: T): T[] {
    return list.includes(item) ? list.filter((x) => x !== item) : [...list, item]
  }

  const totalActive =
    draft.statuses.length + draft.sources.length + draft.webinarIds.length + draft.tagIds.length + (draft.createdWithinDays ? 1 : 0)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Filter Leads"
      subtitle={totalActive > 0 ? `${totalActive} active` : undefined}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setDraft(EMPTY_LEAD_FILTERS)
              onApply(EMPTY_LEAD_FILTERS)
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
          <p className="mb-2 text-sm font-medium text-fg">Status</p>
          <div className="flex flex-wrap gap-2">
            {STATUS_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                active={draft.statuses.includes(opt.value)}
                onClick={() => setDraft((d) => ({ ...d, statuses: toggle(d.statuses, opt.value) }))}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-fg">Source</p>
          <div className="flex flex-wrap gap-2">
            {sources.map((source) => (
              <FilterChip
                key={source}
                active={draft.sources.includes(source)}
                onClick={() => setDraft((d) => ({ ...d, sources: toggle(d.sources, source) }))}
              >
                {source}
              </FilterChip>
            ))}
          </div>
        </div>

        {webinars.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium text-fg">Webinar</p>
            <div className="flex flex-wrap gap-2">
              {webinars.map((w) => (
                <FilterChip
                  key={w.id}
                  active={draft.webinarIds.includes(w.id)}
                  onClick={() => setDraft((d) => ({ ...d, webinarIds: toggle(d.webinarIds, w.id) }))}
                >
                  {w.title}
                </FilterChip>
              ))}
            </div>
          </div>
        )}

        {tags.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium text-fg">Tags</p>
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <FilterChip
                  key={tag.id}
                  active={draft.tagIds.includes(tag.id)}
                  onClick={() => setDraft((d) => ({ ...d, tagIds: toggle(d.tagIds, tag.id) }))}
                >
                  {tag.name}
                </FilterChip>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="mb-2 text-sm font-medium text-fg">Created</p>
          <div className="flex flex-wrap gap-2">
            {CREATED_WITHIN_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                active={draft.createdWithinDays === opt.value}
                onClick={() => setDraft((d) => ({ ...d, createdWithinDays: d.createdWithinDays === opt.value ? null : opt.value }))}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
