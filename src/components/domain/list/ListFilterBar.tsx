import { useMemo } from 'react'
import { Input, Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { listMainFranchises, listSubFranchises } from '@/services/admin/orgUnitService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { istDateOffset, istToday } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

export type DatePreset = 'all' | 'this_month' | 'last_month' | 'custom'

export const DATE_PRESET_OPTIONS: { value: DatePreset; label: string }[] = [
  { value: 'all', label: 'All dates' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'custom', label: 'Custom range' },
]

/** IST calendar bounds for a preset -- the same "today" the backend's
 * date filters use (Asia/Kolkata), so a row never falls off the list
 * because of the browser's timezone. */
export function presetToRange(preset: DatePreset, custom: { from: string; to: string }): { from?: string; to?: string } {
  const today = istToday()
  switch (preset) {
    case 'this_month':
      return { from: today.slice(0, 8) + '01', to: today }
    case 'last_month': {
      const [y, m] = today.split('-').map(Number)
      const prevMonth = m === 1 ? 12 : m - 1
      const prevYear = m === 1 ? y - 1 : y
      const lastDay = new Date(prevYear, prevMonth, 0).getDate()
      const mm = String(prevMonth).padStart(2, '0')
      return { from: `${prevYear}-${mm}-01`, to: `${prevYear}-${mm}-${String(lastDay).padStart(2, '0')}` }
    }
    case 'custom':
      return { from: custom.from || istDateOffset(-29), to: custom.to || today }
    default:
      return {}
  }
}

export function DateRangeFilter({
  preset,
  onPresetChange,
  custom,
  onCustomChange,
}: {
  preset: DatePreset
  onPresetChange: (p: DatePreset) => void
  custom: { from: string; to: string }
  onCustomChange: (c: { from: string; to: string }) => void
}) {
  return (
    <>
      <div>
        <Select label="Date" value={preset} onChange={(e) => onPresetChange(e.target.value as DatePreset)} options={DATE_PRESET_OPTIONS} />
      </div>
      {preset === 'custom' && (
        <>
          <div>
            <Input label="From" type="date" value={custom.from} onChange={(e) => onCustomChange({ ...custom, from: e.target.value })} />
          </div>
          <div>
            <Input label="To" type="date" value={custom.to} onChange={(e) => onCustomChange({ ...custom, to: e.target.value })} />
          </div>
        </>
      )}
    </>
  )
}

/** Franchise hierarchy + associate filters. Cascades: picking a Main
 * Franchise narrows the Sub Franchise options to its own children. The
 * option lists come from RLS-scoped RPCs, so a Sub Franchise never sees
 * another Sub Franchise here. */
export function HierarchyFilter({
  mainFranchiseId,
  subFranchiseId,
  associateId,
  onChange,
  showMainFranchise,
  showAssociate = true,
}: {
  mainFranchiseId: string
  subFranchiseId: string
  associateId: string
  onChange: (next: { mainFranchiseId: string; subFranchiseId: string; associateId: string }) => void
  showMainFranchise: boolean
  showAssociate?: boolean
}) {
  const { data: mains } = useAsync(() => (isSupabaseConfigured && showMainFranchise ? listMainFranchises() : Promise.resolve([])), [showMainFranchise])
  const { data: subs } = useAsync(() => (isSupabaseConfigured && showMainFranchise ? listSubFranchises() : Promise.resolve([])), [showMainFranchise])
  const { data: roster } = useAsync(() => (isSupabaseConfigured && showAssociate ? getAssociateRoster() : Promise.resolve([])), [showAssociate])

  const subOptions = useMemo(() => {
    const list = subs ?? []
    const scoped = mainFranchiseId ? list.filter((s) => s.mainFranchiseOrgUnitId === mainFranchiseId) : list
    return scoped.map((s) => ({ value: s.orgUnitId, label: s.name }))
  }, [subs, mainFranchiseId])

  return (
    <>
      {showMainFranchise && (
        <>
          <div>
            <Select
              label="Main Franchise"
              value={mainFranchiseId}
              onChange={(e) => onChange({ mainFranchiseId: e.target.value, subFranchiseId: '', associateId })}
              options={[{ value: '', label: 'All' }, ...(mains ?? []).map((m) => ({ value: m.orgUnitId, label: m.name }))]}
            />
          </div>
          <div>
            <Select
              label="Sub Franchise"
              value={subFranchiseId}
              onChange={(e) => onChange({ mainFranchiseId, subFranchiseId: e.target.value, associateId })}
              options={[{ value: '', label: 'All' }, ...subOptions]}
            />
          </div>
        </>
      )}
      {showAssociate && (
        <div>
          <Select
            label="Associate"
            value={associateId}
            onChange={(e) => onChange({ mainFranchiseId, subFranchiseId, associateId: e.target.value })}
            options={[{ value: '', label: 'All' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]}
          />
        </div>
      )}
    </>
  )
}
