import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarClock, Filter, Plus, UserCog, X } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { Modal } from '@/components/ui/Modal'
import { Input, Textarea } from '@/components/ui/Input'
import { FollowUpRow } from '@/components/domain/FollowUpRow'
import { ScheduleFollowUpModal } from '@/components/domain/ScheduleFollowUpModal'
import { FollowUpFilterModal, EMPTY_FOLLOWUP_FILTERS, type FollowUpFilterState } from '@/components/domain/FollowUpFilterModal'
import { OrgUnitFilterBar } from '@/components/domain/OrgUnitFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { mockApi, mockBulkAssignFollowUps } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import * as followupService from '@/services/followups/followupService'
import type { FollowUpFilters } from '@/services/api'
import { errorMessage } from '@/lib/errors'
import { istToday } from '@/lib/utils'

const TABS: { value: NonNullable<FollowUpFilters['bucket']>; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
]

export function FollowUpsPage() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const addToast = useUiStore((s) => s.addToast)
  const [bucket, setBucket] = useState<NonNullable<FollowUpFilters['bucket']>>('today')
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<FollowUpFilterState>(EMPTY_FOLLOWUP_FILTERS)
  const [filterOpen, setFilterOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkRescheduleOpen, setBulkRescheduleOpen] = useState(false)
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false)
  const [orgAssociateIds, setOrgAssociateIds] = useState<string[] | undefined>(undefined)

  const scopeAssociateId = isAdmin ? undefined : associateId
  const scopeAssociateIds = isAdmin ? orgAssociateIds : undefined

  const { data: followUps, loading } = useAsync(
    () =>
      mockApi.listFollowUps({
        bucket,
        associateId: scopeAssociateId,
        associateIds: scopeAssociateIds,
        search,
        priorities: filters.priorities,
        types: filters.types,
      }),
    [bucket, scopeAssociateId, scopeAssociateIds, search, filters, refreshKey],
  )

  const counts = useAsync(
    () =>
      Promise.all(TABS.map((t) => mockApi.listFollowUps({ bucket: t.value, associateId: scopeAssociateId, associateIds: scopeAssociateIds }))).then(
        (results) => Object.fromEntries(TABS.map((t, i) => [t.value, results[i].length])),
      ),
    [scopeAssociateId, scopeAssociateIds, refreshKey],
  )

  const { data: associates } = useAsync(() => (isAdmin ? mockApi.listAssociates() : Promise.resolve([])), [isAdmin])

  const totalActiveFilters = filters.priorities.length + filters.types.length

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

  function handleRefresh() {
    setRefreshKey((k) => k + 1)
  }

  async function handleBulkAssign(newAssociateId: string) {
    const ids = Array.from(selected)
    const result = isSupabaseConfigured
      ? await followupService.bulkAssignFollowUps(ids, newAssociateId)
      : await mockBulkAssignFollowUps(ids, newAssociateId)
    addToast({
      title: `Assigned ${result.success_count} of ${ids.length} follow-up${ids.length === 1 ? '' : 's'}`,
      variant: result.success_count > 0 ? 'success' : 'danger',
    })
    handleRefresh()
    clearSelection()
  }

  async function handleBulkReschedule(date: string, time: string) {
    const ids = Array.from(selected)
    let successCount = ids.length
    if (isSupabaseConfigured) {
      const result = await followupService.bulkRescheduleFollowUps(ids, new Date(`${date}T${time}:00`).toISOString())
      successCount = result.success_count
    } else {
      const results = await Promise.allSettled(ids.map((id) => mockApi.rescheduleFollowUp(id, date, time)))
      successCount = results.filter((r) => r.status === 'fulfilled').length
    }
    addToast({ title: `Rescheduled ${successCount} of ${ids.length}`, variant: successCount > 0 ? 'success' : 'danger' })
    setBulkRescheduleOpen(false)
    handleRefresh()
    clearSelection()
  }

  async function handleBulkCancel(reason: string) {
    const ids = Array.from(selected)
    let successCount = ids.length
    if (isSupabaseConfigured) {
      const result = await followupService.bulkCancelFollowUps(ids, reason || undefined)
      successCount = result.success_count
    } else {
      const results = await Promise.allSettled(ids.map((id) => mockApi.cancelFollowUp(id, reason || undefined)))
      successCount = results.filter((r) => r.status === 'fulfilled').length
    }
    addToast({ title: `Cancelled ${successCount} of ${ids.length}`, variant: 'default' })
    setBulkCancelOpen(false)
    handleRefresh()
    clearSelection()
  }

  return (
    <>
      <Header
        title="Follow-ups"
        subtitle={isAdmin ? 'Across all associates' : undefined}
        actions={
          <Button onClick={() => setScheduleOpen(true)}>
            <Plus className="size-4" /> Schedule
          </Button>
        }
      />
      <PageContainer className="space-y-5 pb-24">
        <div className="grid grid-cols-4 gap-3">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setBucket(t.value)}
              className={`rounded-2xl border p-3 text-center transition-colors sm:p-4 ${
                bucket === t.value ? 'border-primary bg-primary-tint' : 'border-border bg-surface hover:bg-surface-muted'
              }`}
            >
              <p className={`text-xl font-semibold sm:text-2xl ${bucket === t.value ? 'text-primary' : 'text-fg'}`}>
                {counts.data?.[t.value] ?? '–'}
              </p>
              <p className="mt-0.5 text-xs text-fg-muted">{t.label}</p>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder="Search by name, phone, reason…" className="sm:flex-1" />
          <div className="flex gap-2">
            <Tabs value={bucket} onChange={(v) => setBucket(v as typeof bucket)} options={TABS} />
            <Button variant="secondary" onClick={() => setFilterOpen(true)} className="relative">
              <Filter className="size-4" />
              <span className="hidden sm:inline">Filters</span>
              {totalActiveFilters > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-fg-on-primary">
                  {totalActiveFilters}
                </span>
              )}
            </Button>
            <Button onClick={() => setScheduleOpen(true)} className="sm:hidden">
              + Schedule
            </Button>
          </div>
        </div>

        {isAdmin && <OrgUnitFilterBar onAssociateIdsChange={setOrgAssociateIds} />}

        <Card>
          <CardContent className="divide-y divide-border">
            {loading ? (
              <div className="space-y-3 py-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-16 w-full" />
                ))}
              </div>
            ) : (followUps ?? []).length === 0 ? (
              <EmptyState icon={CalendarClock} title={`Nothing ${bucket}`} description="You're all caught up here." />
            ) : (
              (followUps ?? []).map((f) => (
                <div key={f.id} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={selected.has(f.id)}
                    onChange={(e) => toggleOne(f.id, e.target.checked)}
                    className="mt-4 size-4 shrink-0 rounded border-border-strong accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <FollowUpRow followUp={f} onChanged={handleRefresh} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>

      <ScheduleFollowUpModal open={scheduleOpen} onClose={() => setScheduleOpen(false)} onScheduled={handleRefresh} />
      <FollowUpFilterModal open={filterOpen} onClose={() => setFilterOpen(false)} value={filters} onApply={setFilters} />
      <BulkRescheduleModal open={bulkRescheduleOpen} count={selected.size} onClose={() => setBulkRescheduleOpen(false)} onSubmit={handleBulkReschedule} />
      <BulkCancelModal open={bulkCancelOpen} count={selected.size} onClose={() => setBulkCancelOpen(false)} onSubmit={handleBulkCancel} />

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
              {isAdmin && (
                <div className="relative flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15">
                  <UserCog className="size-[15px]" />
                  <select
                    onChange={(e) => e.target.value && handleBulkAssign(e.target.value)}
                    defaultValue=""
                    className="appearance-none bg-transparent pr-1 focus:outline-none [&>option]:text-fg"
                  >
                    <option value="" disabled>
                      Assign to…
                    </option>
                    {(associates ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                onClick={() => setBulkRescheduleOpen(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15"
              >
                Reschedule
              </button>
              <button
                onClick={() => setBulkCancelOpen(true)}
                className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-bg transition-colors hover:bg-bg/15"
              >
                Cancel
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

function BulkRescheduleModal({ open, count, onClose, onSubmit }: { open: boolean; count: number; onClose: () => void; onSubmit: (date: string, time: string) => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [date, setDate] = useState(istToday())
  const [time, setTime] = useState('10:00')
  const [submitting, setSubmitting] = useState(false)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reschedule Follow-ups"
      subtitle={`${count} selected`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={submitting}
            onClick={async () => {
              setSubmitting(true)
              try {
                await onSubmit(date, time)
              } catch (err) {
                addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
              } finally {
                setSubmitting(false)
              }
            }}
          >
            Reschedule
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

function BulkCancelModal({ open, count, onClose, onSubmit }: { open: boolean; count: number; onClose: () => void; onSubmit: (reason: string) => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cancel Follow-ups"
      subtitle={`${count} selected`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Back
          </Button>
          <Button
            variant="danger"
            loading={submitting}
            onClick={async () => {
              setSubmitting(true)
              try {
                await onSubmit(reason)
              } catch (err) {
                addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
              } finally {
                setSubmitting(false)
              }
            }}
          >
            Cancel Follow-ups
          </Button>
        </>
      }
    >
      <Textarea label="Reason (optional)" placeholder="Why are these being cancelled?" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  )
}
