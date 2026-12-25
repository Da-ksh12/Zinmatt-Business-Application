import { useRefCodes } from '@/hooks/useRefCodes'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Calendar,
  CalendarClock,
  Check,
  FileText,
  MessageCircle,
  Phone,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  UserPlus2,
  Video,
} from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { TemperatureIcon } from '@/components/ui/TemperatureIcon'
import { BackLink } from '@/components/ui/BackLink'
import { Tabs } from '@/components/ui/Tabs'
import { Textarea } from '@/components/ui/Input'
import { ScheduleFollowUpModal } from '@/components/domain/ScheduleFollowUpModal'
import { EnrollStudentModal } from '@/components/domain/EnrollStudentModal'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import { leadStatusMeta, temperatureMeta } from '@/lib/status'
import { formatDate, formatRelativeTime, formatTime12h, toLocalDateAndTime, istToday } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { addLeadNote, listLeadActivity, listLeadNotes } from '@/services/leads/leadService'
import { logWhatsappInitiated } from '@/services/paymentExpectations/paymentExpectationService'
import { getLeadNextAction, type NextActionResult } from '@/services/followups/followupService'
import type { FollowUp, Lead, LeadStatus, LeadTemperature } from '@/data/types'
import { errorMessage } from '@/lib/errors'

const JOURNEY_STEPS = ['Lead Added', 'Webinar', 'Called', 'Interested', 'Follow-up', 'Payment', 'Student'] as const
const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'activity', label: 'Activity' },
  { value: 'notes', label: 'Notes' },
  // Demo only: there is no store for lead documents, so a real upload would
  // be lost on reload.
  ...(isSupabaseConfigured ? [] : [{ value: 'documents', label: 'Documents' }]),
]

interface Note {
  id: string
  text: string
  date: string
}

interface Doc {
  id: string
  name: string
  size: number
  date: string
}

interface ActivityRow {
  id: string
  label: string
  detail?: string
  date: string
  kind: 'lead' | 'status' | 'note' | 'followup' | 'call' | 'whatsapp'
}

const ACTIVITY_META: Record<ActivityRow['kind'], { icon: typeof Phone; tone: 'danger' | 'info' | 'success' | 'warning' }> = {
  lead: { icon: UserPlus2, tone: 'danger' },
  status: { icon: Tag, tone: 'info' },
  note: { icon: FileText, tone: 'warning' },
  followup: { icon: CalendarClock, tone: 'info' },
  call: { icon: Phone, tone: 'info' },
  whatsapp: { icon: MessageCircle, tone: 'success' },
}

export function LeadProfile() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const orgRole = useOrgRole()
  const leadCodes = useRefCodes('leads', [id])
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState('overview')
  const [followUpOpen, setFollowUpOpen] = useState(false)
  const [convertOpen, setConvertOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [notes, setNotes] = useState<Note[] | null>(null)
  const [draftNote, setDraftNote] = useState('')
  const [extraActivity, setExtraActivity] = useState<ActivityRow[]>([])
  const [docs, setDocs] = useState<Doc[]>([])

  const [statusSaving, setStatusSaving] = useState(false)
  const [temperatureSaving, setTemperatureSaving] = useState(false)

  const { data: lead, loading } = useAsync(() => mockApi.getLead(id), [id, refreshKey])
  const { data: webinar } = useAsync(() => (lead?.webinarId ? mockApi.getWebinar(lead.webinarId) : Promise.resolve(undefined)), [lead?.webinarId])
  const { data: followUps } = useAsync(() => mockApi.listFollowUps({ leadId: id }), [id, refreshKey])
  const { data: activity } = useAsync(() => mockApi.listActivity(50), [refreshKey])
  const { data: remoteNotes } = useAsync(() => (isSupabaseConfigured ? listLeadNotes(id) : Promise.resolve(null)), [id, refreshKey])
  const { data: remoteActivity } = useAsync(() => (isSupabaseConfigured ? listLeadActivity(id) : Promise.resolve(null)), [id, refreshKey])
  // The backend's own next-action computation (app.compute_lead_next_action,
  // supabase/migrations/20260101000048_next_action_engine.sql) -- the single
  // source of truth once Supabase is configured. The client-side
  // computeNextAction() below only ever runs for the disconnected mock demo.
  const { data: remoteNextAction } = useAsync(() => (isSupabaseConfigured ? getLeadNextAction(id) : Promise.resolve(null)), [id, refreshKey])

  if (loading || !lead) {
    return (
      <>
        <Header title="Lead" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-32 w-full rounded-2xl" />
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  const status = leadStatusMeta[lead.status]
  const leadFollowUps = (followUps ?? []).filter((f) => f.leadId === lead.id)
  // remoteActivity (real activity_logs rows for this exact lead) is used when
  // Supabase is configured -- the mock path's name-matching against a global
  // activity feed was always a fragile stand-in for real per-lead history.
  const leadActivity = remoteActivity ?? (activity ?? []).filter((a) => a.entityName === lead.name)
  const nextAction = remoteNextAction ? mapBackendNextAction(remoteNextAction, lead) : computeNextAction(lead, leadFollowUps)
  const noteList: Note[] =
    remoteNotes?.map((n) => ({ id: n.id, text: n.body, date: toLocalDateAndTime(n.createdAt).date })) ??
    notes ??
    (lead.notes ? [{ id: 'seed', text: lead.notes, date: lead.lastContact ?? lead.createdDate }] : [])

  const stepDone = [
    true,
    Boolean(lead.webinarId),
    lead.callAttempts > 0,
    ['interested', 'webinar_attended', 'payment_pending', 'converted'].includes(lead.status),
    leadFollowUps.length > 0 || Boolean(lead.nextFollowUp),
    ['payment_pending', 'converted'].includes(lead.status),
    lead.status === 'converted',
  ]
  const activeStep = stepDone.lastIndexOf(true)

  const activityRows: ActivityRow[] = [
    { id: 'created', kind: 'lead' as const, label: 'Lead Added', detail: `Sourced from ${lead.source}`, date: lead.createdDate },
    ...leadActivity.map((a) => ({
      id: a.id,
      kind: (a.action.startsWith('call_') ? 'call' : a.action === 'whatsapp_initiated' ? 'whatsapp' : 'status') as ActivityRow['kind'],
      label: a.detail ?? a.action.replace(/_/g, ' '),
      date: a.timestamp,
    })),
    ...leadFollowUps.map((f) => ({
      id: f.id,
      kind: 'followup' as const,
      label: `${f.reason}${f.status === 'completed' ? ' (completed)' : ''}`,
      detail: f.notes,
      date: f.date,
    })),
    ...extraActivity,
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

  const activityGroups = groupByDate(activityRows)

  async function addNote() {
    if (!draftNote.trim()) return
    const text = draftNote.trim()
    setDraftNote('')

    if (isSupabaseConfigured) {
      try {
        await addLeadNote(lead!.id, text)
        setRefreshKey((k) => k + 1)
        addToast({ title: 'Note added', variant: 'success' })
      } catch (err) {
        addToast({ title: 'Could not add note', description: errorMessage(err), variant: 'danger' })
      }
      return
    }

    const today = istToday()
    setNotes([{ id: `note-${Date.now()}`, text, date: today }, ...noteList])
    setExtraActivity((prev) => [{ id: `act-note-${Date.now()}`, kind: 'note', label: 'Note Added', detail: text, date: today }, ...prev])
    addToast({ title: 'Note added', variant: 'success' })
  }

  async function handleStatusChange(next: LeadStatus) {
    if (next === lead!.status) return
    setStatusSaving(true)
    try {
      await mockApi.updateLeadStatus(lead!.id, next)
      setRefreshKey((k) => k + 1)
      addToast({ title: 'Status updated', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not update status', description: errorMessage(err), variant: 'danger' })
    } finally {
      setStatusSaving(false)
    }
  }

  async function handleTemperatureChange(next: LeadTemperature) {
    if (next === lead!.temperature) return
    setTemperatureSaving(true)
    try {
      await mockApi.updateLeadTemperature(lead!.id, next)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not update temperature', description: errorMessage(err), variant: 'danger' })
    } finally {
      setTemperatureSaving(false)
    }
  }

  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setDocs((prev) => [{ id: `doc-${Date.now()}`, name: file.name, size: file.size, date: istToday() }, ...prev])
    e.target.value = ''
  }

  return (
    <>
      <Header title={lead.name} subtitle={`Lead · ${status.label}`} />
      <PageContainer className="space-y-5">
        <BackLink label="Back to Leads" onClick={() => navigate(`${basePath}/leads`)} />

        <Card>
          <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <Avatar name={lead.name} size="lg" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{lead.name}</h2>
                  <TemperatureIcon value={lead.temperature} />
                  <Badge tone={status.tone}>{status.label}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={lead.temperature}
                    disabled={temperatureSaving}
                    onChange={(e) => void handleTemperatureChange(e.target.value as LeadTemperature)}
                    className="rounded-full border border-border-strong bg-surface px-2.5 py-1 font-medium text-fg-muted focus:outline-none disabled:opacity-50"
                    aria-label="Change temperature"
                  >
                    {Object.entries(temperatureMeta).map(([value, meta]) => (
                      <option key={value} value={value}>
                        Temperature: {meta.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={lead.status}
                    disabled={statusSaving}
                    onChange={(e) => void handleStatusChange(e.target.value as LeadStatus)}
                    className="rounded-full border border-border-strong bg-surface px-2.5 py-1 font-medium text-fg-muted focus:outline-none disabled:opacity-50"
                    aria-label="Change status"
                  >
                    {Object.entries(leadStatusMeta).map(([value, meta]) => (
                      <option key={value} value={value}>
                        Status: {meta.label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-1 text-sm text-fg-muted">
                  {lead.phone} · {lead.email}
                </p>
                <p className="mt-0.5 text-xs text-fg-subtle">
                  {lead.source} · {lead.campaign} · Added {formatDate(lead.createdDate)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {isSupabaseConfigured ? (
                <Button variant="secondary" onClick={() => navigate(`${basePath}/calls?callNow=${lead.id}`)}>
                  <Phone className="size-4" /> Call
                </Button>
              ) : (
                <a href={`tel:${lead.phone.replace(/\s+/g, '')}`}>
                  <Button variant="secondary">
                    <Phone className="size-4" /> Call
                  </Button>
                </a>
              )}
              <a
                href={`https://wa.me/${lead.phone.replace(/\D/g, '')}`}
                target="_blank"
                rel="noreferrer"
                onClick={() => {
                  if (isSupabaseConfigured) logWhatsappInitiated({ leadId: lead.id }).catch(() => {})
                }}
              >
                <Button variant="secondary">
                  <MessageCircle className="size-4" /> WhatsApp
                </Button>
              </a>
              <Button variant="secondary" onClick={() => setFollowUpOpen(true)}>
                <Calendar className="size-4" /> Follow-up
              </Button>
              {lead.status !== 'converted' && orgRole !== 'associate' && (
                <Button onClick={() => setConvertOpen(true)}>
                  <Sparkles className="size-4" /> Convert
                </Button>
              )}
              {lead.status !== 'converted' && orgRole === 'associate' && (
                <Button onClick={() => navigate(`${basePath}/payments`)}>
                  <Sparkles className="size-4" /> Enroll from Payments
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {nextAction && (
          <div className="flex flex-col gap-4 rounded-2xl border border-primary/20 bg-primary-tint px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-primary">Next action</p>
              <p className="mt-0.5 truncate text-xl font-semibold tracking-tight text-fg sm:text-2xl">{nextAction.headline}</p>
              {nextAction.detail && <p className="mt-0.5 text-sm text-fg-muted">{nextAction.detail}</p>}
            </div>
            {isSupabaseConfigured ? (
              <Button size="lg" className="w-full sm:w-auto" onClick={() => navigate(`${basePath}/calls?callNow=${lead.id}`)}>
                <Phone className="size-4" /> Call Now
              </Button>
            ) : (
              <a href={`tel:${lead.phone.replace(/\s+/g, '')}`}>
                <Button size="lg" className="w-full sm:w-auto">
                  <Phone className="size-4" /> Call Now
                </Button>
              </a>
            )}
          </div>
        )}

        <Card>
          <CardHeader title="Sales Journey" />
          <CardContent>
            <div className="flex items-center overflow-x-auto pb-1">
              {JOURNEY_STEPS.map((step, i) => (
                <div key={step} className="flex min-w-[84px] flex-1 flex-col items-center">
                  <div className="flex w-full items-center">
                    <div className={cn('h-0.5 flex-1', i === 0 ? 'invisible' : stepDone[i] ? 'bg-primary' : 'bg-border')} />
                    <div
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                        i <= activeStep ? 'bg-primary text-fg-on-primary' : 'bg-surface-muted text-fg-subtle',
                      )}
                    >
                      {stepDone[i] ? <Check className="size-4" /> : i + 1}
                    </div>
                    <div className={cn('h-0.5 flex-1', i === JOURNEY_STEPS.length - 1 ? 'invisible' : stepDone[i + 1] ? 'bg-primary' : 'bg-border')} />
                  </div>
                  <span className="mt-2 text-center text-[11px] font-medium text-fg-muted">{step}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Tabs options={TABS} value={tab} onChange={setTab} />

        {tab === 'overview' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <Card>
                <CardHeader title="Details" />
                <CardContent className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
                  <Field label="Name" value={lead.name} />
                  <Field label="Phone" value={lead.phone} />
                  <Field label="Email" value={lead.email} />
                  <Field label="Source" value={lead.source} />
                  <Field label="Lead ID" value={leadCodes.get(lead.id) ?? '—'} />
                  <Field label="Added On" value={formatDate(lead.createdDate)} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader
                  title="Recent Activity"
                  action={
                    <button onClick={() => setTab('activity')} className="text-sm font-medium text-primary hover:underline">
                      View all
                    </button>
                  }
                />
                <CardContent className="divide-y divide-border">
                  {activityRows.slice(0, 3).map((row) => (
                    <TimelineEntry key={row.id} label={row.label} detail={row.detail} date={row.date} />
                  ))}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              {webinar && (
                <Card>
                  <CardHeader title="Webinar" />
                  <CardContent className="space-y-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-fg">
                      <Video className="size-4 text-primary" /> {webinar.title}
                    </div>
                    <p className="text-sm text-fg-muted">{webinar.topic}</p>
                    <p className="text-xs text-fg-subtle">
                      {formatDate(webinar.date)} · {formatTime12h(webinar.time)} · {webinar.batch}
                    </p>
                  </CardContent>
                </Card>
              )}

              <Card>
                <CardHeader
                  title="Notes"
                  action={
                    <button onClick={() => setTab('notes')} className="text-sm font-medium text-primary hover:underline">
                      Add Note
                    </button>
                  }
                />
                <CardContent>
                  {noteList.length === 0 ? (
                    <p className="text-sm text-fg-muted">No notes yet.</p>
                  ) : (
                    <div className="rounded-xl bg-surface-muted p-3.5">
                      <p className="text-sm text-fg">{noteList[0].text}</p>
                      <p className="mt-1 text-xs text-fg-subtle">Added {formatDate(noteList[0].date)}</p>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader title="Follow-ups" />
                <CardContent className="divide-y divide-border">
                  {leadFollowUps.length === 0 ? (
                    <EmptyState icon={Calendar} title="No follow-ups yet" description="Schedule one to stay on top of this lead." />
                  ) : (
                    leadFollowUps.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                        <div>
                          <p className="text-sm font-medium text-fg">{f.reason}</p>
                          <p className="text-xs text-fg-muted">
                            {formatDate(f.date)} · {formatTime12h(f.time)}
                          </p>
                        </div>
                        <Badge tone={f.status === 'completed' ? 'success' : f.status === 'overdue' ? 'danger' : 'warning'}>{f.status}</Badge>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {tab === 'activity' && (
          <Card>
            <CardHeader
              title="Activity"
              action={
                // Demo only -- in live mode a typed entry had nowhere to be
                // saved. Use Add Note, which is stored.
                isSupabaseConfigured ? undefined : <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const text = window.prompt('Log an activity for this lead')
                    if (text?.trim()) {
                      setExtraActivity((prev) => [
                        { id: `act-${Date.now()}`, kind: 'status', label: text.trim(), date: istToday() },
                        ...prev,
                      ])
                    }
                  }}
                >
                  <Plus className="size-3.5" /> Add Activity
                </Button>
              }
            />
            <CardContent className="space-y-5">
              {activityGroups.map((group) => (
                <div key={group.label}>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{group.label}</p>
                  <div className="space-y-1">
                    {group.rows.map((row) => {
                      const meta = ACTIVITY_META[row.kind]
                      const Icon = meta.icon
                      return (
                        <div key={row.id} className="flex items-start gap-3 py-2">
                          <span
                            className={cn(
                              'flex size-8 shrink-0 items-center justify-center rounded-full',
                              meta.tone === 'danger' && 'bg-danger-tint text-danger-strong',
                              meta.tone === 'info' && 'bg-info-tint text-info-strong',
                              meta.tone === 'success' && 'bg-success-tint text-success-strong',
                              meta.tone === 'warning' && 'bg-warning-tint text-warning-strong',
                            )}
                          >
                            <Icon className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1 pt-1">
                            <p className="truncate text-sm font-medium capitalize text-fg">{row.label}</p>
                            {row.detail && <p className="mt-0.5 truncate text-xs text-fg-muted">{row.detail}</p>}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {tab === 'notes' && (
          <div className="space-y-4">
            <Card>
              <CardContent className="space-y-3">
                <Textarea placeholder="Add a note about this lead…" value={draftNote} onChange={(e) => setDraftNote(e.target.value)} rows={3} />
                <Button onClick={addNote} disabled={!draftNote.trim()}>
                  <Plus className="size-4" /> Add Note
                </Button>
              </CardContent>
            </Card>
            {noteList.length === 0 ? (
              <EmptyState icon={FileText} title="No notes yet" description="Add the first note about this lead." />
            ) : (
              <div className="space-y-3">
                {noteList.map((note) => (
                  <Card key={note.id}>
                    <CardContent>
                      <p className="text-sm text-fg">{note.text}</p>
                      <p className="mt-1.5 text-xs text-fg-subtle">Added {formatDate(note.date)}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'documents' && (
          <Card>
            <CardHeader
              title="Documents"
              action={
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] bg-primary px-3 py-1.5 text-[13px] font-medium text-fg-on-primary hover:bg-primary-hover">
                  <Upload className="size-3.5" /> Upload
                  <input type="file" className="hidden" onChange={handleUpload} />
                </label>
              }
            />
            <CardContent>
              {docs.length === 0 ? (
                <EmptyState icon={FileText} title="No documents yet" description="Upload ID proofs, payment screenshots, or agreements for this lead." />
              ) : (
                <div className="divide-y divide-border">
                  {docs.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileText className="size-4 shrink-0 text-fg-subtle" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{doc.name}</p>
                          <p className="text-xs text-fg-muted">
                            {(doc.size / 1024).toFixed(0)} KB · {formatDate(doc.date)}
                          </p>
                        </div>
                      </div>
                      <button onClick={() => setDocs((prev) => prev.filter((d) => d.id !== doc.id))} className="shrink-0 text-fg-subtle hover:text-danger">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </PageContainer>

      <ScheduleFollowUpModal
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onScheduled={() => setRefreshKey((k) => k + 1)}
        prefill={{ personName: lead.name, phone: lead.phone, leadId: lead.id, reason: `Follow-up with ${lead.name}` }}
      />
      <EnrollStudentModal
        open={convertOpen}
        onClose={() => setConvertOpen(false)}
        onEnrolled={() => {
          setRefreshKey((k) => k + 1)
          navigate(`${basePath}/students`)
        }}
        prefill={{ name: lead.name, phone: lead.phone, email: lead.email, leadId: lead.id }}
      />
    </>
  )
}

function groupByDate(rows: ActivityRow[]): { label: string; rows: ActivityRow[] }[] {
  const today = istToday()
  const groups = new Map<string, ActivityRow[]>()
  for (const row of rows) {
    // Timestamps are grouped by the day they happened here, not in UTC.
    const day = row.date.includes('T') ? toLocalDateAndTime(row.date).date : row.date.slice(0, 10)
    const list = groups.get(day) ?? []
    list.push(row)
    groups.set(day, list)
  }
  return Array.from(groups.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, list]) => ({ label: day === today ? `Today · ${formatDate(day)}` : formatDate(day), rows: list }))
}

/** Maps the backend's real next_action enum + active follow-up (from
 * app.compute_lead_next_action, migration 0048) into the same
 * {headline, detail} shape computeNextAction() below produces for the mock
 * path -- one rendering, two sources, so there's still exactly one
 * *computation* of what the next action is (the backend's), just two ways
 * of getting it depending on whether Supabase is configured. */
function mapBackendNextAction(result: NextActionResult, lead: Lead): { headline: string; detail?: string } | null {
  const firstName = lead.name.split(' ')[0]
  const af = result.activeFollowUp
  const detail = af ? `${formatTime12h(toLocalDateAndTime(af.scheduledAt).time)} — ${af.reason}` : undefined

  switch (result.nextAction) {
    case 'NO_ACTION':
    case 'WAIT':
      return null
    case 'CALL':
      return { headline: `Call ${firstName}`, detail: detail ?? 'Reach out now' }
    case 'FOLLOW_UP':
      return { headline: `Follow up with ${firstName}`, detail }
    case 'ATTEND_WEBINAR':
      return { headline: `${firstName} is assigned to a webinar`, detail: detail ?? 'Confirm attendance' }
    case 'WEBINAR_FOLLOWUP':
      return { headline: `Follow up after the webinar with ${firstName}`, detail }
    case 'COLLECT_PAYMENT':
      return { headline: `Collect payment from ${firstName}`, detail: detail ?? 'Payment is pending' }
    case 'SEND_PAYMENT_REMINDER':
      return { headline: `Send a payment reminder to ${firstName}`, detail }
    default:
      return { headline: `Reach out to ${firstName}`, detail }
  }
}

function computeNextAction(
  lead: { status: string; temperature: string; name: string },
  leadFollowUps: FollowUp[],
): { headline: string; detail?: string } | null {
  if (lead.status === 'converted' || lead.status === 'not_interested') return null

  const firstName = lead.name.split(' ')[0]
  const pending = leadFollowUps
    .filter((f) => f.status === 'pending' || f.status === 'overdue')
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0]

  if (pending) {
    if (pending.status === 'overdue') {
      return { headline: `Call ${firstName} — overdue`, detail: `Was due ${formatDate(pending.date)}. ${pending.reason}` }
    }
    const today = istToday()
    const when = pending.date === today ? 'today' : formatRelativeTime(pending.date)
    return { headline: `Call ${firstName} ${when}`, detail: `${formatTime12h(pending.time)} — ${pending.reason}` }
  }

  if (lead.temperature === 'hot') return { headline: `Call ${firstName} now`, detail: 'Hot lead — before they cool off' }
  if (lead.status === 'payment_pending') return { headline: `Follow up with ${firstName}`, detail: 'Payment is pending' }
  if (lead.status === 'new') return { headline: `Call ${firstName}`, detail: 'New lead — make first contact' }
  return { headline: `Reach out to ${firstName}`, detail: 'Keep this lead warm' }
}

function TimelineEntry({ label, detail, date }: { label: string; detail?: string; date: string }) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium capitalize text-fg">{label}</p>
          {detail && <p className="mt-0.5 truncate text-xs text-fg-muted">{detail}</p>}
        </div>
        <span className="shrink-0 text-xs text-fg-subtle">{formatDate(date)}</span>
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-fg-subtle">{label}</p>
      <p className="mt-0.5 truncate font-medium text-fg">{value}</p>
    </div>
  )
}
