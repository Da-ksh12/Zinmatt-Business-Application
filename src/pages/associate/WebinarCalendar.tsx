import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Copy, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { cn, istToday } from '@/lib/utils'
import { publicOrigin } from '@/lib/publicOrigin'
import {
  deleteWebinarBatch,
  getAssociateCode,
  listWebinarBatchDays,
  listWebinarBatches,
  scheduleWebinarBatch,
  updateWebinarBatchDay,
  type WebinarBatch,
  type WebinarBatchDay,
} from '@/services/home/homeService'

/** The 7 days every batch goes through, each with its own colour. */
export const PROCESS_STEPS = [
  { step: 1, title: 'Webinar', chip: 'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200', dot: 'bg-violet-500' },
  { step: 2, title: 'Canva Day 1', chip: 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200', dot: 'bg-blue-500' },
  { step: 3, title: 'Canva Day 2', chip: 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200', dot: 'bg-sky-500' },
  { step: 4, title: 'Canva Day 3', chip: 'bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-200', dot: 'bg-teal-500' },
  { step: 5, title: 'Website Dev Class + Test', chip: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200', dot: 'bg-emerald-500' },
  { step: 6, title: 'Sale Day 1', chip: 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200', dot: 'bg-rose-500' },
  { step: 7, title: 'Sale Day 2', chip: 'bg-pink-100 text-pink-800 dark:bg-pink-500/20 dark:text-pink-200', dot: 'bg-pink-500' },
] as const

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const pad = (n: number) => String(n).padStart(2, '0')

// Dates are plain YYYY-MM-DD strings; arithmetic goes through UTC so a phone's
// own time zone never moves a session to another day.
function toIso(d: Date) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
function fromIso(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
export function addDays(iso: string, days: number) {
  const d = fromIso(iso)
  d.setUTCDate(d.getUTCDate() + days)
  return toIso(d)
}
function monthGrid(year: number, month: number): string[] {
  const first = new Date(Date.UTC(year, month, 1))
  const start = new Date(Date.UTC(year, month, 1 - first.getUTCDay()))
  return Array.from({ length: 42 }, (_, i) => toIso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i))))
}
const monthTitle = (year: number, month: number) => new Date(Date.UTC(year, month, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDate = (iso: string) => fromIso(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
function clock(time: string | null) {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`
}
const stepOf = (n: number) => PROCESS_STEPS[Math.min(Math.max(n, 1), 7) - 1]

export function WebinarCalendarPage() {
  const basePath = useBasePath()
  const orgRole = useOrgRole()
  const canManage = orgRole === 'admin' || orgRole === 'super_admin'
  const userId = useAuthStore((s) => s.currentAssociateId)
  const isAssociate = orgRole === 'associate'
  const addToast = useUiStore((s) => s.addToast)

  const today = istToday()
  const [view, setView] = useState(() => ({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }))
  const [selected, setSelected] = useState(today)
  const [batchId, setBatchId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [editing, setEditing] = useState<WebinarBatchDay | null>(null)
  const [deleting, setDeleting] = useState<WebinarBatch | null>(null)

  const grid = useMemo(() => monthGrid(view.year, view.month), [view])
  const { data: batches } = useAsync(() => listWebinarBatches(), [refresh])
  const { data: days, loading } = useAsync(() => listWebinarBatchDays(grid[0], grid[41]), [grid, refresh])
  const { data: code } = useAsync(() => (isAssociate && userId ? getAssociateCode(userId) : Promise.resolve(null)), [isAssociate, userId])

  const batchName = useMemo(() => new Map((batches ?? []).map((b) => [b.id, b])), [batches])
  const shown = useMemo(() => (days ?? []).filter((d) => !batchId || d.batchId === batchId), [days, batchId])
  const byDate = useMemo(() => {
    const map = new Map<string, WebinarBatchDay[]>()
    for (const d of shown) map.set(d.date, [...(map.get(d.date) ?? []), d])
    return map
  }, [shown])
  const daySessions = byDate.get(selected) ?? []

  function move(delta: number) {
    const d = new Date(Date.UTC(view.year, view.month + delta, 1))
    setView({ year: d.getUTCFullYear(), month: d.getUTCMonth() })
  }
  function goToday() {
    setView({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 })
    setSelected(today)
  }

  async function copyLink(day: WebinarBatchDay) {
    if (!code) return
    const link = `${publicOrigin()}/join?a=${encodeURIComponent(code)}&b=${day.batchId}`
    try {
      await navigator.clipboard.writeText(link)
      addToast({ title: 'Affiliate link copied', description: 'Anyone who registers through it becomes your lead.', variant: 'success' })
    } catch {
      addToast({ title: 'Could not copy', description: link, variant: 'danger' })
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await deleteWebinarBatch(deleting.id)
      addToast({ title: 'Batch deleted', variant: 'success' })
      setDeleting(null)
      setBatchId('')
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not delete the batch', description: errorMessage(err), variant: 'danger' })
    }
  }

  const selectedBatch = batchId ? batchName.get(batchId) : undefined

  return (
    <>
      <Header
        title="Webinar Calendar"
        actions={
          canManage ? (
            <Button onClick={() => setScheduleOpen(true)} className="max-sm:hidden">
              <Plus className="size-4" /> Schedule Batch
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        <div>
          <nav className="text-xs text-fg-subtle" aria-label="Breadcrumb">
            Workspace / <Link to={`${basePath}/webinars`} className="hover:text-fg">Webinars</Link> / <span className="text-fg-muted">Webinar Calendar</span>
          </nav>
          <p className="mt-1 text-sm text-fg-muted">Track the 7-day webinar process, past batches, and upcoming schedules</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1 rounded-xl border border-border bg-surface p-1">
            <button onClick={() => move(-1)} aria-label="Previous month" className="flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-muted hover:text-fg">
              <ChevronLeft className="size-4" />
            </button>
            <span className="min-w-[8.5rem] px-1 text-center text-sm font-semibold text-fg">{monthTitle(view.year, view.month)}</span>
            <button onClick={() => move(1)} aria-label="Next month" className="flex size-8 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-muted hover:text-fg">
              <ChevronRight className="size-4" />
            </button>
          </div>
          <Button variant="secondary" size="sm" onClick={goToday}>Today</Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canManage && (
              <Button size="sm" onClick={() => setScheduleOpen(true)} className="sm:hidden">
                <Plus className="size-4" /> Schedule Batch
              </Button>
            )}
            <Select
              aria-label="Batch"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              options={[{ value: '', label: 'All Batches' }, ...(batches ?? []).map((b) => ({ value: b.id, label: b.name }))]}
            />
            {canManage && selectedBatch && (
              <Button variant="ghost" size="icon" aria-label="Delete this batch" onClick={() => setDeleting(selectedBatch)}>
                <Trash2 className="size-4 text-danger" />
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 font-semibold text-fg-muted">7-Day Process:</span>
          {PROCESS_STEPS.map((s) => (
            <span key={s.step} className={cn('rounded-full px-2.5 py-1 font-medium', s.chip)}>
              {s.step}. {s.title}
            </span>
          ))}
        </div>

        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b border-border bg-surface-muted text-center text-[11px] font-semibold uppercase tracking-wide text-fg-muted sm:text-xs">
            {WEEKDAYS.map((w) => (
              <div key={w} className="py-2">{w}</div>
            ))}
          </div>
          {loading && !days ? (
            <Skeleton className="h-96 w-full rounded-none" />
          ) : (
            <div className="grid grid-cols-7">
              {grid.map((iso, i) => {
                const inMonth = Number(iso.slice(5, 7)) - 1 === view.month
                const events = byDate.get(iso) ?? []
                const isToday = iso === today
                const isSelected = iso === selected
                return (
                  <button
                    key={iso}
                    onClick={() => setSelected(iso)}
                    aria-label={`${longDate(iso)}${events.length ? `, ${events.length} session${events.length === 1 ? '' : 's'}` : ''}`}
                    aria-pressed={isSelected}
                    className={cn(
                      'relative flex min-h-[3.5rem] min-w-0 flex-col items-stretch gap-1 border-b border-r border-border p-1 text-left transition-colors hover:bg-surface-muted md:min-h-[6.5rem] md:p-1.5',
                      i % 7 === 6 && 'border-r-0',
                      i >= 35 && 'border-b-0',
                      !inMonth && 'bg-surface-muted/50 text-fg-subtle',
                      isToday && 'z-[1] ring-2 ring-inset ring-primary',
                      isSelected && !isToday && 'bg-primary-tint/60',
                    )}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className={cn('text-xs font-semibold md:text-[13px]', isToday ? 'text-primary-700' : inMonth ? 'text-fg' : 'text-fg-subtle')}>{Number(iso.slice(8))}</span>
                      {isToday && <span className="hidden rounded bg-primary px-1 py-px text-[10px] font-semibold text-fg-on-primary md:inline">Today</span>}
                    </span>
                    {/* Phones: one coloured dot per session. Larger screens: the session itself. */}
                    <span className="flex flex-wrap gap-0.5 md:hidden">
                      {events.map((e) => (
                        <span key={e.id} className={cn('flex size-4 items-center justify-center rounded-full text-[9px] font-bold text-white', stepOf(e.step).dot)}>{e.step}</span>
                      ))}
                    </span>
                    <span className="hidden min-w-0 flex-col gap-1 md:flex">
                      {events.slice(0, 3).map((e) => (
                        <span key={e.id} className={cn('truncate rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight', stepOf(e.step).chip)} title={`${e.step}. ${e.title}${e.time ? ` (${clock(e.time)})` : ''} · ${batchName.get(e.batchId)?.name ?? ''}`}>
                          {e.step}. {e.title}{e.time ? ` (${clock(e.time)})` : ''}
                        </span>
                      ))}
                      {events.length > 3 && <span className="px-1 text-[10px] text-fg-muted">+{events.length - 3} more</span>}
                      {isToday && events.length > 0 && <span className="px-1 text-[10px] font-semibold text-primary-700">Live today</span>}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title={`${selected === today ? "Today's Session Details" : 'Session Details'} (${longDate(selected)})`} />
          <CardContent className="space-y-4 pt-3">
            {daySessions.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <CalendarDays className="size-7 text-fg-subtle" />
                <p className="text-sm font-medium text-fg">No session on this day</p>
                <p className="max-w-xs text-xs text-fg-muted">
                  {(batches ?? []).length === 0
                    ? canManage ? 'Schedule a batch to see its 7 days here.' : 'Your admin has not scheduled a batch yet.'
                    : 'Pick a coloured day on the calendar to see its details.'}
                </p>
              </div>
            ) : (
              daySessions.map((s) => {
                const batch = batchName.get(s.batchId)
                const link = s.joinLink ?? batch?.joinLink ?? null
                const meta = stepOf(s.step)
                return (
                  <div key={s.id} className="space-y-3 rounded-xl border border-border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', meta.chip)}>{s.step}. {s.title}</span>
                      {canManage && (
                        <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                          <Pencil className="size-3.5" /> Edit
                        </Button>
                      )}
                    </div>
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                      <Detail label="Batch" value={batch?.name} />
                      <Detail label="Topic" value={s.topic ?? s.title} />
                      <Detail label="Time" value={s.time ? clock(s.time) : undefined} />
                      <Detail label="Speaker" value={batch?.speaker} />
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      {isAssociate && (
                        <Button variant="secondary" onClick={() => copyLink(s)} disabled={!code}>
                          <Copy className="size-4" /> Copy Affiliate Link
                        </Button>
                      )}
                      {link ? (
                        <a
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-primary px-4 text-sm font-medium text-fg-on-primary shadow-sm hover:bg-primary-hover"
                        >
                          <ExternalLink className="size-4" /> Join Session
                        </a>
                      ) : (
                        <Button disabled title="The join link has not been added yet">
                          <ExternalLink className="size-4" /> Join Session
                        </Button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      </PageContainer>

      <ScheduleBatchModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        onSaved={(startDate) => {
          setScheduleOpen(false)
          setRefresh((k) => k + 1)
          setView({ year: Number(startDate.slice(0, 4)), month: Number(startDate.slice(5, 7)) - 1 })
          setSelected(startDate)
        }}
      />
      <EditSessionModal day={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setRefresh((k) => k + 1) }} />
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete this batch?"
        subtitle={deleting?.name}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>Keep it</Button>
            <Button variant="danger" onClick={confirmDelete}>Delete batch</Button>
          </>
        }
      >
        <p className="text-sm text-fg-muted">All 7 days of this batch are removed from the calendar. Leads who registered through it stay as they are.</p>
      </Modal>
    </>
  )
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="break-words font-medium text-fg">{value || '—'}</dd>
    </div>
  )
}

interface DayDraft {
  step: number
  title: string
  topic: string
  date: string
  time: string
}

function ScheduleBatchModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (startDate: string) => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [name, setName] = useState('')
  const [speaker, setSpeaker] = useState('')
  const [joinLink, setJoinLink] = useState('')
  const [start, setStart] = useState(istToday())
  const [days, setDays] = useState<DayDraft[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setSpeaker('')
    setJoinLink('')
    setStart(istToday())
  }, [open])

  // One day after another from the start date; each row can still be changed.
  useEffect(() => {
    setDays(PROCESS_STEPS.map((s, i) => ({ step: s.step, title: s.title, topic: '', date: addDays(start, i), time: '10:00' })))
  }, [start])

  const setDay = (i: number, patch: Partial<DayDraft>) => setDays((all) => all.map((d, idx) => (idx === i ? { ...d, ...patch } : d)))

  async function save() {
    if (!name.trim()) return addToast({ title: 'Enter a batch name', variant: 'danger' })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return addToast({ title: 'Choose the start date', variant: 'danger' })
    if (joinLink.trim() && !/^https?:\/\//i.test(joinLink.trim())) return addToast({ title: 'The join link must start with https://', variant: 'danger' })
    setSaving(true)
    try {
      await scheduleWebinarBatch({
        name: name.trim(),
        speaker: speaker.trim() || undefined,
        joinLink: joinLink.trim() || undefined,
        days: days.map((d) => ({ step: d.step, title: d.title, topic: d.topic.trim() || undefined, date: d.date, time: d.time || undefined })),
      })
      addToast({ title: 'Batch scheduled', description: `${name.trim()} · 7 days added to the calendar`, variant: 'success' })
      onSaved(days[0]?.date ?? start)
    } catch (err) {
      addToast({ title: 'Could not schedule the batch', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule Batch"
      subtitle="Adds all 7 days of the process to the calendar"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Schedule batch</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Batch name" placeholder="Dec Batch A" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Speaker" placeholder="Who takes the sessions" value={speaker} onChange={(e) => setSpeaker(e.target.value)} />
          <Input label="Join link (all days)" placeholder="https://…" value={joinLink} onChange={(e) => setJoinLink(e.target.value)} hint="Zoom, Meet or any link. You can change a single day later." />
          <Input label="Day 1 (Webinar) date" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium text-fg">The 7 days</p>
          {days.map((d, i) => (
            <div key={d.step} className="space-y-2 rounded-xl border border-border p-3">
              <span className={cn('inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold', stepOf(d.step).chip)}>{d.step}. {d.title}</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_2fr]">
                <Input aria-label={`Day ${d.step} date`} type="date" value={d.date} onChange={(e) => setDay(i, { date: e.target.value })} />
                <Input aria-label={`Day ${d.step} time`} type="time" value={d.time} onChange={(e) => setDay(i, { time: e.target.value })} />
                <Input aria-label={`Day ${d.step} topic`} placeholder="Topic (optional)" value={d.topic} onChange={(e) => setDay(i, { topic: e.target.value })} wrapperClassName="col-span-2 sm:col-span-1" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  )
}

function EditSessionModal({ day, onClose, onSaved }: { day: WebinarBatchDay | null; onClose: () => void; onSaved: () => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [topic, setTopic] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [link, setLink] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!day) return
    setTopic(day.topic ?? '')
    setDate(day.date)
    setTime(day.time ? day.time.slice(0, 5) : '')
    setLink(day.joinLink ?? '')
  }, [day])

  async function save() {
    if (!day) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return addToast({ title: 'Choose a date', variant: 'danger' })
    if (link.trim() && !/^https?:\/\//i.test(link.trim())) return addToast({ title: 'The join link must start with https://', variant: 'danger' })
    setSaving(true)
    try {
      await updateWebinarBatchDay(day.id, { topic: topic.trim() || null, date, time: time || null, joinLink: link.trim() || null })
      addToast({ title: 'Session updated', variant: 'success' })
      onSaved()
    } catch (err) {
      addToast({ title: 'Could not save', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(day)}
      onClose={onClose}
      title={day ? `${day.step}. ${day.title}` : 'Edit session'}
      subtitle="Change this one day only"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Input label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <Input label="Join link for this day" placeholder="Leave empty to use the batch link" value={link} onChange={(e) => setLink(e.target.value)} />
      </div>
    </Modal>
  )
}
