import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  ArrowUp,
  ChevronRight,
  Flame,
  Pause,
  Phone,
  PhoneCall,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  Timer,
  Trash2,
  Users,
  Zap,
} from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { FilterChip } from '@/components/ui/FilterChip'
import { Badge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { TemperatureIcon } from '@/components/ui/TemperatureIcon'
import { Textarea, Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { Switch } from '@/components/ui/Switch'
import { useAsync } from '@/hooks/useAsync'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useDialerStore } from '@/store/dialerStore'
import { useUiStore } from '@/store/uiStore'
import { useBasePath } from '@/hooks/useBasePath'
import { temperatureMeta, followUpOutcomesByType } from '@/lib/status'
import { formatRelativeTime, istDateOffset } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getLeadById } from '@/services/leads/leadService'
import { getCallingProvider } from '@/services/calling/callingProvider'
import { directDial, directDialGranted, isDirectDialSupported, requestDirectDialAccess, watchCallState } from '@/native/dialer'
import {
  getCurrentCallSession,
  startCallSession,
  pauseCallSession,
  resumeCallSession,
  endCallSession,
  skipCallQueueItem,
  removeCallQueueItem,
  initiateCall,
  saveCallOutcome,
  reorderCallQueue,
  bulkAddFilteredLeadsToCallQueue,
} from '@/services/calling/callingService'
import type { CallLogEntry, CallOutcome, CallQueueItem, CallSessionSnapshot, FollowUpPriority, FollowUpType, Lead, LeadStatus } from '@/data/types'
import { errorMessage } from '@/lib/errors'

type Segment = 'queue' | 'all' | 'hot' | 'interested' | 'follow_up' | 'no_answer' | 'webinar_attended' | 'payment_pending'

const SEGMENTS: { value: Segment; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'hot', label: 'Hot' },
  { value: 'interested', label: 'Interested' },
  { value: 'follow_up', label: 'Follow-up' },
  { value: 'no_answer', label: 'No Answer' },
  { value: 'webinar_attended', label: 'Webinar Attended' },
  { value: 'payment_pending', label: 'Payment Pending' },
]

const CALL_OUTCOMES = followUpOutcomesByType.call as { code: CallOutcome; label: string }[]

const NEXT_TYPE_OPTIONS: { value: FollowUpType; label: string }[] = [
  { value: 'call_back', label: 'Call Back' },
  { value: 'call', label: 'Call' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'payment_reminder', label: 'Payment Reminder' },
  { value: 'webinar_reminder', label: 'Attend Webinar' },
]

const PRIORITY_OPTIONS: { value: FollowUpPriority; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
]

function defaultNextType(outcome: CallOutcome): FollowUpType {
  if (outcome === 'call_back') return 'call_back'
  if (outcome === 'interested') return 'call'
  return 'call_back'
}

/** Shared outcome-capture form (brief section 17). Used by both the real
 * queue workspace and the standalone "Call Now" flow -- one place this UI
 * lives, not a copy per entry point. */
function OutcomeForm({
  onSave,
  onSaveAndNext,
  saving,
  showSaveAndNext,
  nextLabel = 'Save & Next',
}: {
  onSave: (value: OutcomeValue) => void
  onSaveAndNext?: (value: OutcomeValue) => void
  saving: boolean
  showSaveAndNext: boolean
  nextLabel?: string
}) {
  const [outcome, setOutcome] = useState<CallOutcome | null>(null)
  const [notes, setNotes] = useState('')
  const [scheduleFollowup, setScheduleFollowup] = useState(false)
  const [nextType, setNextType] = useState<FollowUpType>('call_back')
  const [nextDate, setNextDate] = useState('')
  const [nextTime, setNextTime] = useState('11:00')
  const [priority, setPriority] = useState<FollowUpPriority>('medium')

  function pick(o: CallOutcome) {
    setOutcome(o)
    const wants = o === 'call_back'
    setScheduleFollowup(wants)
    if (wants && !nextDate) setNextDate(istDateOffset(1))
    setNextType(defaultNextType(o))
  }

  function value(): OutcomeValue | null {
    if (!outcome) return null
    return {
      outcome,
      notes,
      // A ticked "Schedule a follow-up" is never silently dropped: no date
      // chosen means tomorrow, not "no follow-up".
      // Sent with its time zone: a bare "2026-01-01T11:00" is read by the
      // database as UTC, which put the follow-up 5½ hours late.
      followup: scheduleFollowup
        ? { type: nextType, scheduledAt: new Date(`${nextDate || istDateOffset(1)}T${nextTime || '11:00'}:00`).toISOString(), priority }
        : null,
    }
  }

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <p className="text-sm font-semibold text-fg">Call Result</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {CALL_OUTCOMES.map((o) => (
          <button
            key={o.code}
            onClick={() => pick(o.code)}
            className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${
              outcome === o.code ? 'border-primary bg-primary-tint text-primary' : 'border-border text-fg-muted hover:bg-surface-muted'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>

      <Textarea placeholder="Remark…" value={notes} onChange={(e) => setNotes(e.target.value)} />

      {outcome === 'converted' && (
        <div className="rounded-xl bg-primary-tint px-3.5 py-2.5 text-sm text-primary">
          Selecting Converted here does not enroll this lead. Enroll from Payments once the money is received.
        </div>
      )}

      <label className="flex items-center gap-2 text-sm font-medium text-fg">
        <input
          type="checkbox"
          checked={scheduleFollowup}
          onChange={(e) => {
            setScheduleFollowup(e.target.checked)
            if (e.target.checked && !nextDate) setNextDate(istDateOffset(1))
          }}
          className="size-4 rounded border-border-strong"
        />
        Schedule a follow-up
      </label>

      {scheduleFollowup && (
        <div className="grid grid-cols-2 gap-3">
          <Input type="date" label="Date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
          <Input type="time" label="Time" value={nextTime} onChange={(e) => setNextTime(e.target.value)} />
          <Select label="Next action" options={NEXT_TYPE_OPTIONS} value={nextType} onChange={(e) => setNextType(e.target.value as FollowUpType)} />
          <Select label="Priority" options={PRIORITY_OPTIONS} value={priority} onChange={(e) => setPriority(e.target.value as FollowUpPriority)} />
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => { const v = value(); if (v) onSave(v) }} disabled={!outcome || saving}>
          Save
        </Button>
        {showSaveAndNext && onSaveAndNext && (
          <Button className="flex-1" onClick={() => { const v = value(); if (v) onSaveAndNext(v) }} disabled={!outcome || saving} loading={saving}>
            {nextLabel} <ChevronRight className="size-4" />
          </Button>
        )}
      </div>
    </div>
  )
}

interface OutcomeValue {
  outcome: CallOutcome
  notes: string
  followup: { type: FollowUpType; scheduledAt: string; priority: FollowUpPriority } | null
}

function CurrentLeadCard({
  name,
  phone,
  temperature,
  leadStatus,
  callAttempts,
  lastContactAt,
  webinarTitle,
  nextFollowUpAt,
  callState,
  onCall,
  countdown,
  onCancelCountdown,
  dialElapsed,
  onRedial,
  welcomeBack,
  callEnded,
  children,
}: {
  name: string
  phone: string
  temperature: Lead['temperature']
  leadStatus?: string
  callAttempts: number
  lastContactAt?: string | null
  webinarTitle?: string | null
  nextFollowUpAt?: string | null
  callState: 'idle' | 'initiated'
  onCall: () => void
  /** Auto-dial: seconds until the call is placed automatically. */
  countdown?: number | null
  onCancelCountdown?: () => void
  /** Time since the dialer was opened (device-side; NOT call duration). */
  dialElapsed?: string
  onRedial?: () => void
  welcomeBack?: boolean
  /** Direct dial: the device confirmed the call has ended. */
  callEnded?: boolean
  children?: ReactNode
}) {
  const temp = temperatureMeta[temperature]
  return (
    <Card>
      <CardContent className="space-y-5">
        <div className="flex items-center gap-4">
          <Avatar name={name} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-lg font-semibold text-fg">{name}</p>
              <TemperatureIcon value={temperature} />
            </div>
            <p className="text-sm text-fg-muted">{phone}</p>
            {webinarTitle && <p className="text-xs text-fg-subtle">Webinar · {webinarTitle}</p>}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge tone="neutral">Attempt #{callAttempts + 1}</Badge>
          <Badge tone="neutral">Last contact: {lastContactAt ? formatRelativeTime(lastContactAt) : 'Never'}</Badge>
          {leadStatus && <Badge tone={temp.tone}>{leadStatus}</Badge>}
          {nextFollowUpAt && <Badge tone="info">Next: {formatRelativeTime(nextFollowUpAt)}</Badge>}
        </div>

        {callState === 'idle' && countdown !== null && countdown !== undefined && (
          <div className="space-y-2.5 rounded-2xl border border-primary/30 bg-primary-tint p-4 text-center">
            <p className="text-sm font-medium text-primary">Auto-dialing {name.split(' ')[0]} in</p>
            <p className="text-5xl font-semibold leading-none text-primary">{Math.max(countdown, 0)}</p>
            <div className="flex gap-2 pt-1">
              <Button size="lg" className="flex-1" onClick={onCall}>
                <Phone className="size-4" /> Call now
              </Button>
              <Button size="lg" variant="secondary" className="flex-1" onClick={onCancelCountdown}>
                Stop
              </Button>
            </div>
          </div>
        )}
        {callState === 'idle' && (countdown === null || countdown === undefined) && (
          <Button size="lg" className="w-full" onClick={onCall}>
            <Phone className="size-4" /> Call
          </Button>
        )}
        {callState === 'initiated' && (
          <div className="space-y-2">
            {welcomeBack ? (
              <div className="rounded-xl bg-success-tint px-3.5 py-3 text-sm font-medium text-success-strong">
                {callEnded ? 'Call ended' : 'Welcome back'} — how did the call with {name.split(' ')[0]} go? Pick a result below.
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-xl bg-info-tint py-3 text-sm font-medium text-info-strong">
                <PhoneCall className="size-4" /> Dialer opened — return here when you're done
              </div>
            )}
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span className="inline-flex items-center gap-1">
                <Timer className="size-3.5" /> {dialElapsed ?? '0:00'} since dialing
              </span>
              {onRedial && (
                <button onClick={onRedial} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                  <RotateCcw className="size-3.5" /> Call again
                </button>
              )}
            </div>
          </div>
        )}

        {children}
      </CardContent>
    </Card>
  )
}

/** Lead Profile's "Call Now" -- becomes the current call immediately, no
 * queue/session required (brief section 4). */
function QuickCallWorkspace({ leadId }: { leadId: string }) {
  const navigate = useNavigate()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const { data: lead, loading } = useAsync(() => getLeadById(leadId), [leadId])
  const [callState, setCallState] = useState<'idle' | 'initiated'>('idle')
  const [callId, setCallId] = useState<string | null>(null)
  const [showOutcome, setShowOutcome] = useState(false)
  const [saving, setSaving] = useState(false)

  function handleCall() {
    if (!lead) return
    const provider = getCallingProvider()
    initiateCall(leadId)
      .then((call) => setCallId(call.id))
      .catch(() => {})
    provider.initiateCall(lead.phone)
    setCallState('initiated')
    setShowOutcome(true)
  }

  async function handleSave(value: OutcomeValue) {
    if (!lead) return
    setSaving(true)
    try {
      const result = await saveCallOutcome({
        leadId,
        outcome: value.outcome,
        notes: value.notes || undefined,
        callId,
        createFollowup: Boolean(value.followup),
        nextType: value.followup?.type,
        nextScheduledAt: value.followup?.scheduledAt,
        priority: value.followup?.priority,
      })
      addToast({ title: 'Call outcome saved', variant: 'success' })
      if (result.proceedToEnrollment) {
        addToast({ title: 'Enroll when the money is received', description: 'Use Payments to enroll this person.' })
      }
      navigate(`${basePath}/leads/${leadId}`)
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Header title="Call Now" subtitle={lead?.name} />
      <PageContainer className="space-y-4">
        {loading || !lead ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <CurrentLeadCard
            name={lead.name}
            phone={lead.phone}
            temperature={lead.temperature}
            leadStatus={lead.status}
            callAttempts={lead.callAttempts}
            lastContactAt={lead.lastContact}
            callState={callState}
            onCall={handleCall}
          >
            {showOutcome && <OutcomeForm onSave={handleSave} saving={saving} showSaveAndNext={false} />}
          </CurrentLeadCard>
        )}
      </PageContainer>
    </>
  )
}

const AUTODIAL_KEY = 'zinmatt.autodial'
const COUNTDOWN_SECONDS = 3
const WORKABLE_STATUSES: LeadStatus[] = ['new', 'contacted', 'interested', 'webinar_assigned', 'webinar_attended', 'payment_pending']

function readAutoDial(): boolean {
  try {
    const v = window.localStorage.getItem(AUTODIAL_KEY)
    return v === null ? true : v === '1'
  } catch {
    return true
  }
}

const DIRECTDIAL_KEY = 'zinmatt.directdial'

function readDirectDial(): boolean {
  try {
    return window.localStorage.getItem(DIRECTDIAL_KEY) === '1'
  } catch {
    return false
  }
}

function formatElapsed(ms: number): string {
  const total = Math.max(Math.floor(ms / 1000), 0)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** The real, backend-driven auto-dialer (power dialer). One lead at a time:
 * the associate saves a result, the next lead loads and -- if auto-dial is on
 * -- is dialed after a short, cancellable countdown. The phone's own dialer
 * places the call (no telephony provider is integrated), so the app cannot
 * see ringing/connected/hang-up: it shows time-since-dialing (never a fake
 * call duration) and asks for the result when the associate returns. */
function RealCallsWorkspace() {
  const navigate = useNavigate()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [callState, setCallState] = useState<'idle' | 'initiated'>('idle')
  const [callId, setCallId] = useState<string | null>(null)
  const [showOutcome, setShowOutcome] = useState(false)
  const [saving, setSaving] = useState(false)
  const [ending, setEnding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [autoDial, setAutoDial] = useState(readAutoDial)
  const [armed, setArmed] = useState(false)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [dialedAt, setDialedAt] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [welcomeBack, setWelcomeBack] = useState(false)
  const [callEnded, setCallEnded] = useState(false)
  const directSupported = isDirectDialSupported()
  const [directOn, setDirectOn] = useState(() => directSupported && readDirectDial())
  const outcomeRef = useRef<HTMLDivElement>(null)
  const dialGuard = useRef(false)

  const { data: snapshot, loading } = useAsync<CallSessionSnapshot>(() => getCurrentCallSession(), [refreshKey])

  // Permission can be revoked in Android settings: drop back to the normal dialer.
  useEffect(() => {
    if (!directOn) return
    void directDialGranted().then((granted) => {
      if (!granted) setDirectOn(false)
    })
  }, [directOn])

  const session = snapshot?.session
  const queue = snapshot?.queue ?? []
  const inProgress = queue.find((q) => q.status === 'in_progress') ?? null
  const pending = queue.filter((q) => q.status === 'pending')
  // The lead to work on: the one already dialed (in progress), otherwise the
  // first pending one. (The backend only marks an item in-progress once a
  // call is placed, so relying on `snapshot.current` alone left a fresh queue
  // with nothing to call -- the "Calls tab does nothing" bug.)
  const current: CallQueueItem | null = snapshot?.current ?? inProgress ?? pending[0] ?? null
  const upcoming = pending.filter((q) => q.id !== current?.id)
  const nextUp = upcoming[0] ?? null

  const refresh = () => setRefreshKey((k) => k + 1)

  function resetCallUi() {
    setCallState('idle')
    setCallId(null)
    setShowOutcome(false)
    setDialedAt(null)
    setWelcomeBack(false)
    setCallEnded(false)
    dialGuard.current = false
  }

  function toggleAutoDial(value: boolean) {
    setAutoDial(value)
    try {
      window.localStorage.setItem(AUTODIAL_KEY, value ? '1' : '0')
    } catch {
      // preference just won't persist
    }
    if (!value) {
      setArmed(false)
      setCountdown(null)
    }
  }

  async function toggleDirectDial(value: boolean) {
    if (!value) {
      setDirectOn(false)
      try {
        window.localStorage.setItem(DIRECTDIAL_KEY, '0')
      } catch {
        // not persisted
      }
      return
    }
    const granted = await requestDirectDialAccess()
    if (!granted) {
      addToast({ title: 'Phone permission needed', description: 'Allow "Phone" access to place calls without the extra tap.', variant: 'danger' })
      return
    }
    setDirectOn(true)
    try {
      window.localStorage.setItem(DIRECTDIAL_KEY, '1')
    } catch {
      // not persisted
    }
  }

  const handleCall = useCallback(async () => {
    if (!current || !session || dialGuard.current) return
    dialGuard.current = true
    setArmed(false)
    setCountdown(null)
    setCallState('initiated')
    setShowOutcome(true)
    setWelcomeBack(false)
    setDialedAt(Date.now())
    try {
      const call = await initiateCall(current.leadId, session.id, current.id)
      setCallId(call.id)
    } catch (err) {
      addToast({
        title: "Couldn't record this call",
        description: errorMessage(err) ?? 'You can still dial and save the result.',
        variant: 'danger',
      })
    }
    let placed = false
    if (directOn) placed = await directDial(current.phone)
    if (!placed) {
      if (directOn) addToast({ title: 'Opened the phone dialer instead', description: 'Direct dial was not available for this call.' })
      getCallingProvider().initiateCall(current.phone)
    }
  }, [current, session, addToast, directOn])

  const handleCallRef = useRef(handleCall)
  useEffect(() => {
    handleCallRef.current = handleCall
  }, [handleCall])

  function handleRedial() {
    if (!current) return
    getCallingProvider().initiateCall(current.phone)
    setDialedAt(Date.now())
    setWelcomeBack(false)
  }

  // Auto-dial countdown: only for an active session, once data has settled,
  // with nothing being dialed and no result form open.
  useEffect(() => {
    const canAuto = armed && autoDial && !loading && session?.status === 'active' && current && callState === 'idle' && !showOutcome
    if (!canAuto) {
      setCountdown(null)
      return
    }
    if (countdown === null) {
      setCountdown(COUNTDOWN_SECONDS)
      return
    }
    if (countdown <= 0) {
      void handleCallRef.current()
      return
    }
    const t = setTimeout(() => setCountdown((c) => (c === null ? c : c - 1)), 1000)
    return () => clearTimeout(t)
  }, [armed, autoDial, loading, session?.status, current, callState, showOutcome, countdown])

  useEffect(() => {
    if (callState !== 'initiated') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [callState])

  // Detect the associate coming back from the phone app.
  useEffect(() => {
    if (callState !== 'initiated') return
    let cancelled = false
    let removeNative: (() => void) | undefined
    const onVisible = () => {
      if (document.visibilityState === 'visible') setWelcomeBack(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    void (async () => {
      try {
        const { Capacitor } = await import('@capacitor/core')
        if (!Capacitor.isNativePlatform()) return
        const { App } = await import('@capacitor/app')
        const handle = await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) setWelcomeBack(true)
        })
        if (cancelled) void handle.remove()
        else removeNative = () => void handle.remove()
      } catch {
        // plain browser
      }
    })()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      removeNative?.()
    }
  }, [callState])

  // Direct dial only: the device reports when the call ends, so the result
  // form can be offered the instant the associate is back.
  useEffect(() => {
    if (!directOn || callState !== 'initiated') return
    let cancelled = false
    let stop: (() => void) | undefined
    let sawOffhook = false
    void watchCallState((state) => {
      if (state === 'offhook') sawOffhook = true
      if (state === 'idle' && sawOffhook) {
        setCallEnded(true)
        setWelcomeBack(true)
      }
    }).then((stopFn) => {
      if (cancelled) stopFn()
      else stop = stopFn
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [directOn, callState])

  useEffect(() => {
    if (welcomeBack) outcomeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [welcomeBack])

  async function runAction(fn: () => Promise<unknown>, opts?: { rearm?: boolean; done?: string }) {
    setBusy(true)
    try {
      await fn()
      resetCallUi()
      if (opts?.rearm) setArmed(true)
      if (opts?.done) addToast({ title: opts.done, variant: 'success' })
      refresh()
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function handleStart() {
    setBusy(true)
    try {
      const snap = await startCallSession()
      if (!snap.session || snap.queue.length === 0) {
        addToast({ title: 'No leads queued', description: 'Add leads below or from the Leads page first.' })
      } else {
        setArmed(true)
      }
      refresh()
    } catch (err) {
      addToast({ title: 'Could not start calling', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function handleAddPreset(kind: 'new' | 'hot' | 'all') {
    setBusy(true)
    try {
      const res = await bulkAddFilteredLeadsToCallQueue(
        kind === 'new'
          ? { statuses: ['new'], limit: 200 }
          : kind === 'hot'
            ? { temperatures: ['hot'], statuses: WORKABLE_STATUSES, limit: 200 }
            : { statuses: WORKABLE_STATUSES, limit: 200 },
      )
      if (res.successCount === 0) {
        addToast({ title: 'Nothing to add', description: 'No matching leads (or they are already in your dialer).' })
        return
      }
      addToast({ title: `Added ${res.successCount} lead${res.successCount === 1 ? '' : 's'} to the dialer`, variant: 'success' })
      const snap = await startCallSession()
      if (snap.session) setArmed(true)
      refresh()
    } catch (err) {
      addToast({ title: 'Could not add leads', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function handleSave(value: OutcomeValue, advance: boolean) {
    if (!current) return
    setSaving(true)
    try {
      const result = await saveCallOutcome({
        leadId: current.leadId,
        outcome: value.outcome,
        notes: value.notes || undefined,
        callId,
        queueItemId: current.id,
        createFollowup: Boolean(value.followup),
        nextType: value.followup?.type,
        nextScheduledAt: value.followup?.scheduledAt,
        priority: value.followup?.priority,
      })
      if (result.proceedToEnrollment) {
        addToast({ title: 'Enroll when the money is received', description: 'Use Payments to enroll this person.', variant: 'success' })
      } else {
        addToast({ title: advance ? 'Saved — next lead' : 'Result saved', variant: 'success' })
      }
      resetCallUi()
      if (advance) setArmed(true)
      refresh()
    } catch (err) {
      addToast({ title: 'Could not save the result', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const stopAuto = () => {
    setArmed(false)
    setCountdown(null)
  }

  if (loading && !snapshot) {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer>
          <Skeleton className="h-72 w-full" />
        </PageContainer>
      </>
    )
  }

  if (!session) {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer className="space-y-5">
          <Card>
            <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-primary-tint text-primary">
                <PhoneCall className="size-7" />
              </div>
              <div>
                <p className="text-[15px] font-semibold text-fg">Ready to start calling</p>
                <p className="mt-1 text-sm text-fg-muted">
                  Add leads to your dialer, then start. Each lead is dialed one after another — you only save the result.
                </p>
              </div>
              <div className="flex w-full max-w-sm flex-col gap-2">
                <Button size="lg" onClick={() => handleAddPreset('new')} loading={busy}>
                  <Zap className="size-4" /> Call all new leads
                </Button>
                <Button size="lg" variant="secondary" onClick={() => handleAddPreset('hot')} disabled={busy}>
                  <Flame className="size-4" /> Call hot leads
                </Button>
                <Button size="lg" variant="secondary" onClick={() => handleAddPreset('all')} disabled={busy}>
                  <Users className="size-4" /> Call all open leads
                </Button>
              </div>
              <div className="flex flex-col items-center gap-2 border-t border-border pt-4">
                <p className="text-xs text-fg-muted">Already added leads from the Leads page?</p>
                <Button variant="ghost" onClick={handleStart} disabled={busy}>
                  <Phone className="size-4" /> Start Calling
                </Button>
                <button onClick={() => navigate(`${basePath}/leads`)} className="text-sm font-medium text-fg-muted hover:text-fg">
                  Pick specific leads on the Leads page
                </button>
              </div>
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  if (session.status === 'paused') {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer>
          <Card>
            <CardContent className="flex flex-col items-center gap-4 py-14 text-center">
              <Pause className="size-8 text-fg-muted" />
              <p className="text-[15px] font-semibold text-fg">Session paused</p>
              <p className="text-sm text-fg-muted">
                {session.totalCompleted} completed of {session.totalQueued} · your place in the queue is kept
              </p>
              <Button size="lg" loading={busy} onClick={() => runAction(() => resumeCallSession(session.id), { rearm: true })}>
                <Play className="size-4" /> Resume
              </Button>
              <Button variant="ghost" onClick={() => runAction(() => endCallSession(session.id), { done: 'Calling session ended' })}>
                End session
              </Button>
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  if (!current) {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer>
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-success-tint text-success-strong">
                <Square className="size-7" />
              </div>
              <p className="text-[15px] font-semibold text-fg">Queue complete</p>
              <p className="text-sm text-fg-muted">
                {session.totalCompleted} called · {session.totalSkipped} skipped · {session.totalQueued} in this session
              </p>
              <div className="mt-2 flex w-full max-w-xs flex-col gap-2">
                <Button onClick={() => handleAddPreset('new')} loading={busy}>
                  <Zap className="size-4" /> Add new leads & keep going
                </Button>
                <Button variant="secondary" onClick={() => navigate(`${basePath}/leads`)}>
                  Pick leads on the Leads page
                </Button>
                <Button
                  variant="ghost"
                  loading={ending}
                  onClick={async () => {
                    setEnding(true)
                    await runAction(() => endCallSession(session.id), { done: 'Calling session ended' })
                    setEnding(false)
                  }}
                >
                  End session
                </Button>
              </div>
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  const progressPct = (session.totalCompleted / Math.max(session.totalQueued, 1)) * 100
  const dialElapsed = dialedAt ? formatElapsed(now - dialedAt) : undefined

  return (
    <>
      <Header title="Calls" subtitle="Auto-Dialer" />
      <PageContainer className="space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-fg">
            {session.totalCompleted} / {session.totalQueued} done
          </span>
          <span className="text-fg-muted">{pending.length} left</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <motion.div className="h-full rounded-full bg-primary" animate={{ width: `${progressPct}%` }} />
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Zap className="size-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">Auto-dial next lead</p>
              <p className="text-xs text-fg-muted">Calls the next lead {COUNTDOWN_SECONDS}s after you save a result</p>
            </div>
          </div>
          <Switch checked={autoDial} onChange={toggleAutoDial} />
        </div>

        {directSupported && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <PhoneCall className="size-4 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">Direct dial</p>
                <p className="text-xs text-fg-muted">Places calls without the extra tap in the phone dialer</p>
              </div>
            </div>
            <Switch checked={directOn} onChange={(v) => void toggleDirectDial(v)} />
          </div>
        )}

        <CurrentLeadCard
          name={current.name}
          phone={current.phone}
          temperature={current.temperature}
          leadStatus={current.leadStatus}
          callAttempts={current.callAttempts}
          lastContactAt={current.lastContactAt}
          webinarTitle={current.webinarTitle}
          nextFollowUpAt={current.nextFollowUpAt}
          callState={callState}
          onCall={handleCall}
          countdown={countdown}
          onCancelCountdown={stopAuto}
          dialElapsed={dialElapsed}
          onRedial={handleRedial}
          welcomeBack={welcomeBack}
          callEnded={callEnded}
        >
          {!showOutcome && callState === 'idle' && (
            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => runAction(() => skipCallQueueItem(current.id), { rearm: true })}>
                  <SkipForward className="size-3.5" /> Skip
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => runAction(() => removeCallQueueItem(current.id), { rearm: true })}>
                  <Trash2 className="size-3.5" /> Remove
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowOutcome(true)}>
                  Log result without calling
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    stopAuto()
                    void runAction(() => pauseCallSession(session.id))
                  }}
                >
                  <Pause className="size-3.5" /> Pause
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  loading={ending}
                  onClick={async () => {
                    stopAuto()
                    setEnding(true)
                    await runAction(() => endCallSession(session.id), { done: 'Calling session ended' })
                    setEnding(false)
                  }}
                >
                  <Square className="size-3.5" /> End Session
                </Button>
              </div>
            </div>
          )}
          {showOutcome && (
            <div ref={outcomeRef}>
              <OutcomeForm
                onSave={(v) => handleSave(v, false)}
                onSaveAndNext={(v) => handleSave(v, true)}
                saving={saving}
                showSaveAndNext
                nextLabel={autoDial && nextUp ? 'Save & call next' : 'Save & Next'}
              />
            </div>
          )}
        </CurrentLeadCard>

        {upcoming.length > 0 && (
          <Card>
            <CardContent className="space-y-1">
              <p className="px-1 pb-1 text-sm font-semibold text-fg">Up next · {upcoming.length}</p>
              {upcoming.slice(0, 8).map((q, i) => (
                <div key={q.id} className="flex items-center gap-3 rounded-xl px-1 py-2">
                  <span className="w-4 shrink-0 text-xs text-fg-subtle">{i + 1}</span>
                  <Avatar name={q.name} size="xs" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-fg">{q.name}</p>
                    <p className="truncate text-xs text-fg-muted">{q.phone}</p>
                  </div>
                  <TemperatureIcon value={q.temperature} />
                  <button
                    title="Move to top"
                    disabled={busy || callState === 'initiated'}
                    onClick={() => runAction(() => reorderCallQueue(session.id, [q.id, ...pending.filter((p) => p.id !== q.id).map((p) => p.id)]))}
                    className="flex size-8 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-muted hover:text-fg disabled:opacity-40"
                  >
                    <ArrowUp className="size-4" />
                  </button>
                  <button
                    title="Remove from dialer"
                    disabled={busy || callState === 'initiated'}
                    onClick={() => runAction(() => removeCallQueueItem(q.id))}
                    className="flex size-8 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-muted hover:text-danger disabled:opacity-40"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
              {upcoming.length > 8 && <p className="px-1 pt-1 text-xs text-fg-muted">+ {upcoming.length - 8} more in the queue</p>}
            </CardContent>
          </Card>
        )}
      </PageContainer>
    </>
  )
}

/** Mock-mode fallback (no Supabase configured) -- the pre-existing local
 * dialerStore-backed queue, kept honest: no fake ringing/connected timer,
 * the real 6-outcome vocabulary, and 'converted' never sets lead status. */
function MockCallsWorkspace() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const navigate = useNavigate()
  const basePath = useBasePath()
  const dialerQueue = useDialerStore((s) => s.queue)
  const removeFromDialerQueue = useDialerStore((s) => s.removeFromQueue)
  const [segment, setSegment] = useState<Segment>(dialerQueue.length > 0 ? 'queue' : 'all')
  const { data: allLeads, loading } = useAsync(() => mockApi.listLeads({ associateId }), [associateId])

  const queueSource = useMemo(() => {
    const pool = (allLeads ?? []).filter((l) => l.status !== 'converted' && l.status !== 'not_interested')
    if (segment === 'queue') return dialerQueue.map((id) => pool.find((l) => l.id === id)).filter((l): l is Lead => Boolean(l))
    if (segment === 'all') return pool
    if (segment === 'hot') return pool.filter((l) => l.temperature === 'hot')
    return pool.filter((l) => l.status === segment)
  }, [allLeads, segment, dialerQueue])

  const [queue, setQueue] = useState<Lead[] | null>(null)
  const [index, setIndex] = useState(0)
  const [callState, setCallState] = useState<'idle' | 'initiated'>('idle')
  const [showOutcome, setShowOutcome] = useState(false)
  const [done, setDone] = useState(0)
  const [converted, setConverted] = useState(0)
  const [saving, setSaving] = useState(false)

  const current = queue?.[index]
  const upNext = queue?.[index + 1]

  function startCalling() {
    setQueue(queueSource)
    setIndex(0)
    setDone(0)
    setConverted(0)
    setCallState('idle')
    setShowOutcome(false)
  }

  function callNow() {
    if (!current) return
    getCallingProvider().initiateCall(current.phone)
    setCallState('initiated')
    setShowOutcome(true)
  }

  async function handleSave(value: OutcomeValue) {
    if (!current) return
    setSaving(true)
    try {
      const entry: Omit<CallLogEntry, 'id' | 'leadId' | 'timestamp'> = { associateId, outcome: value.outcome, notes: value.notes || undefined }
      await mockApi.logCall(current.id, entry)

      if (value.followup) {
        await mockApi.addFollowUp({
          personName: current.name,
          phone: current.phone,
          reason: CALL_OUTCOMES.find((o) => o.code === value.outcome)?.label ?? 'Follow-up',
          notes: value.notes || undefined,
          type: value.followup.type,
          date: value.followup.scheduledAt.slice(0, 10),
          time: value.followup.scheduledAt.slice(11, 16),
          priority: value.followup.priority,
          associateId,
          leadId: current.id,
        })
      }

      if (segment === 'queue') removeFromDialerQueue(current.id)
      setDone((d) => d + 1)

      if (value.outcome === 'converted') {
        setConverted((c) => c + 1)
        navigate(`${basePath}/leads/${current.id}`)
        return
      }

      setCallState('idle')
      setShowOutcome(false)
      setIndex((i) => i + 1)
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  function skip() {
    setCallState('idle')
    setShowOutcome(false)
    setIndex((i) => i + 1)
  }

  if (!queue) {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer className="space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-fg">Pick a segment to call through</h2>
            <p className="mt-1 text-sm text-fg-muted">Log the outcome after each call and move to the next.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {dialerQueue.length > 0 && (
              <FilterChip active={segment === 'queue'} onClick={() => setSegment('queue')}>
                My Queue ({dialerQueue.length})
              </FilterChip>
            )}
            {SEGMENTS.map((s) => (
              <FilterChip key={s.value} active={segment === s.value} onClick={() => setSegment(s.value)}>
                {s.label}
              </FilterChip>
            ))}
          </div>
          <Card>
            <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
              <div className="flex size-14 items-center justify-center rounded-full bg-primary-tint text-primary">
                <PhoneCall className="size-7" />
              </div>
              <p className="text-[15px] font-semibold text-fg">{loading ? 'Loading leads…' : `${queueSource.length} leads in this segment`}</p>
              <Button size="lg" onClick={startCalling} disabled={loading || queueSource.length === 0}>
                <Phone className="size-4" /> Start Calling
              </Button>
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  if (!current) {
    return (
      <>
        <Header title="Calls" subtitle="Auto-Dialer" />
        <PageContainer>
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
              <p className="text-[15px] font-semibold text-fg">Queue complete</p>
              <p className="text-sm text-fg-muted">
                {done} calls made · {converted} converted
              </p>
              <Button className="mt-2" onClick={() => setQueue(null)}>
                Choose Another Segment
              </Button>
            </CardContent>
          </Card>
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <Header title="Calls" subtitle="Auto-Dialer" />
      <PageContainer className="space-y-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-fg">
            Queue ({index + 1}/{queue.length})
          </span>
          <span className="text-fg-muted">{done} done</span>
        </div>

        <CurrentLeadCard
          name={current.name}
          phone={current.phone}
          temperature={current.temperature}
          leadStatus={current.status}
          callAttempts={current.callAttempts}
          lastContactAt={current.lastContact}
          callState={callState}
          onCall={callNow}
        >
          {!showOutcome && callState === 'idle' && (
            <button onClick={skip} className="flex items-center gap-1 border-t border-border pt-4 text-sm font-medium text-fg-muted hover:text-fg">
              <SkipForward className="size-3.5" /> Skip
            </button>
          )}
          {showOutcome && <OutcomeForm onSave={handleSave} saving={saving} showSaveAndNext={false} />}
        </CurrentLeadCard>

        {upNext && !showOutcome && (
          <div className="rounded-2xl border border-border bg-surface p-3">
            <p className="mb-1.5 px-1 text-sm font-semibold text-fg">Next</p>
            <div className="flex items-center gap-3 px-1 py-2">
              <Avatar name={upNext.name} size="xs" />
              <span className="truncate text-sm text-fg-muted">{upNext.name}</span>
              <TemperatureIcon value={upNext.temperature} className="ml-auto" />
            </div>
          </div>
        )}

        <button onClick={() => setQueue(null)} className="text-sm font-medium text-fg-muted hover:text-fg">
          <Users className="mr-1 inline size-3.5" /> Choose a different segment
        </button>
      </PageContainer>
    </>
  )
}

export function CallsPage() {
  const [searchParams] = useSearchParams()
  const quickCallLeadId = searchParams.get('callNow')

  if (quickCallLeadId && isSupabaseConfigured) {
    return <QuickCallWorkspace leadId={quickCallLeadId} />
  }
  if (!isSupabaseConfigured) {
    return <MockCallsWorkspace />
  }
  return <RealCallsWorkspace />
}
