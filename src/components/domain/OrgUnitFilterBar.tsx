import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { X } from 'lucide-react'
import { Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useOrgScope } from '@/hooks/useOrgScope'
import { listMainFranchises, listSubFranchises } from '@/services/admin/orgUnitService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { cn } from '@/lib/utils'

interface OrgUnitFilterBarProps {
  /** undefined = no restriction (show everything the caller is allowed to see). */
  onAssociateIdsChange: (associateIds: string[] | undefined) => void
  className?: string
}

/** Admin-side "drill into one franchise/sub-franchise/associate" filter for
 * the shared Leads/Students/Payments/Follow-ups/Calls/Reports/Analytics
 * screens. Every option is already pre-scoped server-side (a Main Franchise
 * never sees another Main Franchise's sub-franchises here), so this is a
 * narrowing convenience on top of access control that already holds --
 * never a substitute for it. Renders nothing for a plain associate.
 *
 * Contextual drill-down: reads ?main=/?sub=/?associate= from the URL as its
 * starting selection, so a "View Leads" link from a Main Franchise, Sub
 * Franchise or Associate detail page arrives already scoped -- this is the
 * one place that URL contract is read, every page using this bar gets it
 * for free. */
export function OrgUnitFilterBar({ onAssociateIdsChange, className }: OrgUnitFilterBarProps) {
  const scope = useOrgScope()
  const [params] = useSearchParams()
  const [mainFranchiseId, setMainFranchiseId] = useState(() => params.get('main') ?? '')
  const [subFranchiseId, setSubFranchiseId] = useState(() => params.get('sub') ?? '')
  const [associateId, setAssociateId] = useState(() => params.get('associate') ?? '')

  const showMainFranchiseSelect = isSupabaseConfigured && scope.isAdmin
  const showSubFranchiseSelect = isSupabaseConfigured && (scope.isAdmin || scope.isMainFranchise)

  const { data: mainFranchises } = useAsync(() => (showMainFranchiseSelect ? listMainFranchises() : Promise.resolve([])), [showMainFranchiseSelect])
  const { data: subFranchises } = useAsync(
    () => (showSubFranchiseSelect ? listSubFranchises(mainFranchiseId || undefined) : Promise.resolve([])),
    [showSubFranchiseSelect, mainFranchiseId],
  )

  // Arrived via ?sub=... with no ?main= of its own (e.g. a bookmark, or a
  // link that only knew the sub-franchise) -- fill in its parent once we
  // know it, so the Main Franchise select isn't left looking empty/wrong.
  useEffect(() => {
    if (!mainFranchiseId && subFranchiseId && subFranchises?.length) {
      const match = subFranchises.find((s) => s.orgUnitId === subFranchiseId)
      if (match) setMainFranchiseId(match.mainFranchiseOrgUnitId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subFranchises])

  // Only ever set by an admin/Main-Franchise's own selections above --
  // a Sub-Franchise has nothing to pick here, so this stays undefined and
  // getAssociateRoster() below falls back to exactly what RLS already
  // scopes them to.
  const scopedOrgUnitId = subFranchiseId || mainFranchiseId || undefined
  const { data: associates } = useAsync(() => (isSupabaseConfigured ? getAssociateRoster(scopedOrgUnitId) : Promise.resolve([])), [scopedOrgUnitId])

  useEffect(() => {
    if (associateId) {
      onAssociateIdsChange([associateId])
    } else if (scopedOrgUnitId) {
      onAssociateIdsChange((associates ?? []).map((a) => a.associateId))
    } else {
      onAssociateIdsChange(undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [associateId, scopedOrgUnitId, associates])

  const hasSelection = Boolean(mainFranchiseId || subFranchiseId || associateId)

  function reset() {
    setMainFranchiseId('')
    setSubFranchiseId('')
    setAssociateId('')
  }

  const associateOptions = useMemo(
    () => [{ label: 'All associates', value: '' }, ...(associates ?? []).map((a) => ({ label: a.name, value: a.associateId }))],
    [associates],
  )

  if (!isSupabaseConfigured || scope.role === 'associate') return null

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {showMainFranchiseSelect && (
        <Select
          value={mainFranchiseId}
          onChange={(e) => {
            setMainFranchiseId(e.target.value)
            setSubFranchiseId('')
            setAssociateId('')
          }}
          className="w-44"
          options={[{ label: 'All Main Franchises', value: '' }, ...(mainFranchises ?? []).map((m) => ({ label: m.name, value: m.orgUnitId }))]}
        />
      )}
      {showSubFranchiseSelect && (
        <Select
          value={subFranchiseId}
          onChange={(e) => {
            setSubFranchiseId(e.target.value)
            setAssociateId('')
          }}
          className="w-44"
          options={[{ label: 'All Sub-Franchises', value: '' }, ...(subFranchises ?? []).map((s) => ({ label: s.name, value: s.orgUnitId }))]}
        />
      )}
      <Select value={associateId} onChange={(e) => setAssociateId(e.target.value)} className="w-40" options={associateOptions} />
      {hasSelection && (
        <button onClick={reset} className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-fg-muted hover:text-fg">
          <X className="size-3.5" /> Clear
        </button>
      )}
    </div>
  )
}
