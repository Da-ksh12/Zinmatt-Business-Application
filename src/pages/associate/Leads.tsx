import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Download, Filter, PhoneCall, Tag, Upload, UserPlus, Users, X } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { SearchInput } from '@/components/ui/SearchInput'
import { FilterChip } from '@/components/ui/FilterChip'
import { Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { LeadRow } from '@/components/domain/LeadRow'
import { AddLeadModal } from '@/components/domain/AddLeadModal'
import { ImportLeadsModal } from '@/components/domain/ImportLeadsModal'
import { LeadFilterModal, EMPTY_LEAD_FILTERS, type LeadFilterState } from '@/components/domain/LeadFilterModal'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useDialerStore } from '@/store/dialerStore'
import { useUiStore } from '@/store/uiStore'
import { exportToCsv } from '@/lib/utils'
import { leadStatusMeta } from '@/lib/status'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { bulkUpdateLeadStatus } from '@/services/leads/leadService'
import { bulkAddToCallQueue, bulkAddFilteredLeadsToCallQueue } from '@/services/calling/callingService'
import type { LeadSort } from '@/services/api'
import type { Lead, LeadStatus, LeadTemperature } from '@/data/types'

const STATUS_LABEL: Record<LeadStatus, string> = Object.fromEntries(
  Object.entries(leadStatusMeta).map(([k, v]) => [k, v.label]),
) as Record<LeadStatus, string>

const TEMP_FILTERS: { value: LeadTemperature | 'all'; label: string }[] = [
  { value: 'all', label: 'All Temp' },
  { value: 'hot', label: 'Hot' },
  { value: 'warm', label: 'Warm' },
  { value: 'cold', label: 'Cold' },
]

// Matches public.search_leads()'s p_sort values exactly (supabase/migrations/
// 20260101000029_lead_next_action_and_search.sql) -- server-side sorting,
// not a client array .sort() pretending to be a backend feature.
const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'recently_contacted', label: 'Recently Contacted' },
  { value: 'least_recently_contacted', label: 'Least Recently Contacted' },
  { value: 'next_followup', label: 'Next Follow-up' },
  { value: 'name_asc', label: 'Name A-Z' },
  { value: 'name_desc', label: 'Name Z-A' },
] as const
type SortValue = (typeof SORT_OPTIONS)[number]['value']

const PAGE_SIZE = 20

export function LeadsPage() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const addToQueueMany = useDialerStore((s) => s.addManyToQueue)
  const addToast = useUiStore((s) => s.addToast)
  const [params] = useSearchParams()
  const [search, setSearch] = useState('')
  const [temperature, setTemperature] = useState<LeadTemperature | 'all'>((params.get('temp') as LeadTemperature | null) ?? 'all')
  const [filters, setFilters] = useState<LeadFilterState>(() => {
    const status = params.get('status') as LeadStatus | null
    return { ...EMPTY_LEAD_FILTERS, statuses: status ? [status] : [] }
  })
  const [filterOpen, setFilterOpen] = useState(false)
  const [sort, setSort] = useState<SortValue>('newest')
  const [addOpen, setAddOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [extraLeads, setExtraLeads] = useState<Lead[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const createdAfter = useMemo(() => {
    if (!filters.createdWithinDays) return undefined
    const d = new Date()
    d.setDate(d.getDate() - filters.createdWithinDays)
    return d.toISOString()
  }, [filters.createdWithinDays])

  const { data: leads, loading } = useAsync(
    () =>
      mockApi.listLeads({
        associateId: isAdmin ? undefined : associateId,
        associateIds: isAdmin ? orgAssociateIds : undefined,
        search,
        temperature,
        statuses: filters.statuses,
        sources: filters.sources,
        webinarIds: filters.webinarIds,
        tagIds: filters.tagIds,
        createdAfter,
        sort: sort as LeadSort,
      }),
    [associateId, isAdmin, orgAssociateIds, search, temperature, filters, createdAfter, sort, refreshKey],
  )
  const { data: webinars } = useAsync(() => mockApi.listWebinars(), [])

  const filtered = useMemo(() => {
    const all = [...(leads ?? []), ...extraLeads.filter((l) => !leads?.some((x) => x.id === l.id))]
    return all.filter((l) => {
      if (filters.statuses.length > 0 && !filters.statuses.includes(l.status)) return false
      if (filters.sources.length > 0 && !filters.sources.includes(l.source)) return false
      if (filters.webinarIds.length > 0 && (!l.webinarId || !filters.webinarIds.includes(l.webinarId))) return false
      if (filters.tagIds.length > 0 && !l.tags?.some((t) => filters.tagIds.includes(t.id))) return false
      if (createdAfter && new Date(l.createdDate).getTime() < new Date(createdAfter).getTime()) return false
      return true
    })
  }, [leads, extraLeads, filters, createdAfter])

  // Real backend requests are already sorted server-side (public.search_leads);
  // this is the mock-data fallback so the disconnected demo still sorts too.
  const sorted = useMemo(() => {
    const list = [...filtered]
    switch (sort) {
      case 'oldest':
        return list.sort((a, b) => new Date(a.createdDate).getTime() - new Date(b.createdDate).getTime())
      case 'recently_contacted':
        return list.sort((a, b) => new Date(b.lastContact ?? 0).getTime() - new Date(a.lastContact ?? 0).getTime())
      case 'least_recently_contacted':
        return list.sort((a, b) => {
          if (!a.lastContact && !b.lastContact) return 0
          if (!a.lastContact) return -1
          if (!b.lastContact) return 1
          return new Date(a.lastContact).getTime() - new Date(b.lastContact).getTime()
        })
      case 'next_followup':
        return list.sort((a, b) => {
          if (!a.nextFollowUp && !b.nextFollowUp) return 0
          if (!a.nextFollowUp) return 1
          if (!b.nextFollowUp) return -1
          return new Date(a.nextFollowUp).getTime() - new Date(b.nextFollowUp).getTime()
        })
      case 'name_asc':
        return list.sort((a, b) => a.name.localeCompare(b.name))
      case 'name_desc':
        return list.sort((a, b) => b.name.localeCompare(a.name))
      case 'newest':
      default:
        return list.sort((a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime())
    }
  }, [filtered, sort])

  const visible = useMemo(() => sorted.slice(0, visibleCount), [sorted, visibleCount])

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [search, temperature, filters])

  const activeFilterPills = useMemo(() => {
    const pills: { key: string; label: string; onRemove: () => void }[] = []
    for (const s of filters.statuses) {
      pills.push({
        key: `status-${s}`,
        label: STATUS_LABEL[s],
        onRemove: () => setFilters((f) => ({ ...f, statuses: f.statuses.filter((x) => x !== s) })),
      })
    }
    for (const s of filters.sources) {
      pills.push({ key: `source-${s}`, label: s, onRemove: () => setFilters((f) => ({ ...f, sources: f.sources.filter((x) => x !== s) })) })
    }
    for (const wid of filters.webinarIds) {
      const w = webinars?.find((x) => x.id === wid)
      pills.push({
        key: `webinar-${wid}`,
        label: w?.title ?? 'Webinar',
        onRemove: () => setFilters((f) => ({ ...f, webinarIds: f.webinarIds.filter((x) => x !== wid) })),
      })
    }
    for (const tid of filters.tagIds) {
      pills.push({ key: `tag-${tid}`, label: 'Tag', onRemove: () => setFilters((f) => ({ ...f, tagIds: f.tagIds.filter((x) => x !== tid) })) })
    }
    if (filters.createdWithinDays) {
      pills.push({
        key: 'created',
        label: `Last ${filters.createdWithinDays} days`,
        onRemove: () => setFilters((f) => ({ ...f, createdWithinDays: null })),
      })
    }
    return pills
  }, [filters, webinars])

  const totalActiveFilters = activeFilterPills.length

  function handleCreated(lead: Lead) {
    setExtraLeads((prev) => [lead, ...prev])
    setRefreshKey((k) => k + 1)
  }

  function toggleOne(id: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function clearSelection() {
    setSelected(new Set())
  }

  async function handleBulkDialer() {
    if (isSupabaseConfigured) {
      const result = await bulkAddToCallQueue(Array.from(selected))
      addToast({
        title: `${result.successCount} lead${result.successCount === 1 ? '' : 's'} added to calling queue`,
        description: result.skippedCount > 0 ? `${result.skippedCount} already queued.` : undefined,
        variant: 'success',
      })
    } else {
      const added = addToQueueMany(Array.from(selected))
      addToast({ title: `${added} lead${added === 1 ? '' : 's'} added to calling queue`, variant: 'success' })
    }
    clearSelection()
  }

  async function handleAddAllFilteredToDialer() {
    if (!isSupabaseConfigured) {
      const added = addToQueueMany(sorted.map((l) => l.id))
      addToast({ title: `${added} lead${added === 1 ? '' : 's'} added to calling queue`, variant: 'success' })
      return
    }
    const result = await bulkAddFilteredLeadsToCallQueue({
      query: search || undefined,
      statuses: filters.statuses,
      sourceIds: filters.sources,
      webinarIds: filters.webinarIds,
      tagIds: filters.tagIds,
      temperatures: temperature === 'all' ? undefined : [temperature],
    })
    addToast({
      title: `${result.successCount} lead${result.successCount === 1 ? '' : 's'} added to calling queue`,
      description: result.capped ? 'Only the first 500 matching leads were added.' : undefined,
      variant: 'success',
    })
  }

  async function handleBulkStatus(newStatus: LeadStatus) {
    if (isSupabaseConfigured) {
      // One real bulk RPC call, not a frontend loop -- see
      // supabase/migrations/20260101000031_lead_bulk_operations.sql.
      const result = await bulkUpdateLeadStatus(Array.from(selected), newStatus)
      if (result.failure_count > 0 || result.skipped_count > 0) {
        addToast({
          title: `Updated ${result.success_count} of ${selected.size} leads`,
          description: result.failure_count > 0 ? `${result.failure_count} had an invalid status transition.` : undefined,
          variant: result.success_count > 0 ? 'default' : 'danger',
        })
      } else {
        addToast({ title: `Updated ${result.success_count} lead${result.success_count === 1 ? '' : 's'}`, variant: 'success' })
      }
    } else {
      await Promise.all(Array.from(selected).map((id) => mockApi.updateLeadStatus(id, newStatus)))
      addToast({ title: `Updated ${selected.size} lead${selected.size === 1 ? '' : 's'}`, variant: 'success' })
    }
    setRefreshKey((k) => k + 1)
    clearSelection()
  }

  function handleBulkExport() {
    const rows = sorted
      .filter((l) => selected.has(l.id))
      .map((l) => ({ Name: l.name, Phone: l.phone, Email: l.email, Source: l.source, Status: l.status, Temperature: l.temperature }))
    exportToCsv('zinmatt-leads-export.csv', rows)
    addToast({ title: `Exported ${rows.length} leads`, variant: 'success' })
  }

  return (
    <>
      <Header title="Leads" subtitle={isAdmin ? 'Across all associates' : undefined} />
      <PageContainer className="space-y-4 pb-24">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search leads by name, phone, email…" className="sm:flex-1" />
          <div className="flex gap-2">
            <Select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortValue)}
              options={SORT_OPTIONS as unknown as { label: string; value: string }[]}
              className="w-44"
            />
            <Button variant="secondary" onClick={() => setFilterOpen(true)} className="relative">
              <Filter className="size-4" />
              <span className="hidden sm:inline">Filters</span>
              {totalActiveFilters > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-fg-on-primary">
                  {totalActiveFilters}
                </span>
              )}
            </Button>
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <Upload className="size-4" />
              <span className="hidden sm:inline">Import CSV</span>
            </Button>
            <Button onClick={() => setAddOpen(true)}>
              <UserPlus className="size-4" />
              Add Lead
            </Button>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1">
          {TEMP_FILTERS.map((f) => (
            <FilterChip key={f.value} active={temperature === f.value} onClick={() => setTemperature(f.value)}>
              {f.label}
            </FilterChip>
          ))}
        </div>

        {isAdmin && <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />}

        {activeFilterPills.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {activeFilterPills.map((pill) => (
              <button
                key={pill.key}
                onClick={pill.onRemove}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary-tint px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary hover:text-fg-on-primary"
              >
                {pill.label}
                <X className="size-3" />
              </button>
            ))}
            <button onClick={() => setFilters(EMPTY_LEAD_FILTERS)} className="text-xs font-medium text-fg-muted underline hover:text-fg">
              Clear all
            </button>
          </div>
        )}

        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="text-sm text-fg-muted">{sorted.length} leads</p>
            {sorted.length > 0 && (
              <button onClick={handleAddAllFilteredToDialer} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                <PhoneCall className="size-3.5" /> Add all {sorted.length} to Dialer
              </button>
            )}
          </div>
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No leads match these filters"
              description="Try clearing a filter, or add your first lead to get started."
              action={<Button onClick={() => setAddOpen(true)}>Add Lead</Button>}
            />
          ) : (
            <div>
              {visible.map((lead) => (
                <LeadRow key={lead.id} lead={lead} showAssociate={isAdmin} checked={selected.has(lead.id)} onCheck={toggleOne} />
              ))}
              {visibleCount < sorted.length && (
                <div className="flex justify-center pt-4">
                  <Button variant="secondary" onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}>
                    Load {Math.min(PAGE_SIZE, sorted.length - visibleCount)} more
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      </PageContainer>

      <AddLeadModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={handleCreated} />
      <ImportLeadsModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(imported) => {
          setExtraLeads((prev) => [...imported, ...prev])
          setRefreshKey((k) => k + 1)
        }}
      />
      <LeadFilterModal
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        value={filters}
        onApply={setFilters}
        webinars={webinars ?? []}
      />

      <AnimatePresence>
        {selected.size > 0 && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
            className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-4 lg:bottom-4 lg:pb-0"
          >
            <div className="flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-2xl border border-border bg-fg px-4 py-3 shadow-lg sm:flex-nowrap">
              <span className="shrink-0 text-sm font-medium text-bg">{selected.size} selected</span>
              <div className="h-5 w-px shrink-0 bg-bg/25" />
              <button
                onClick={handleBulkDialer}
                className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15"
              >
                <PhoneCall className="size-[15px]" /> Add to Dialer
              </button>
              <div className="relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15">
                <Tag className="size-[15px]" />
                <select
                  onChange={(e) => e.target.value && handleBulkStatus(e.target.value as LeadStatus)}
                  defaultValue=""
                  className="appearance-none bg-transparent pr-1 focus:outline-none [&>option]:text-fg"
                >
                  <option value="" disabled>
                    Change Status
                  </option>
                  {Object.entries(STATUS_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                onClick={handleBulkExport}
                className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15"
              >
                <Download className="size-[15px]" /> Export
              </button>
              <div className="ml-auto shrink-0">
                <button onClick={clearSelection} className="flex size-8 items-center justify-center rounded-full text-bg transition-colors hover:bg-bg/15">
                  <X className="size-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
