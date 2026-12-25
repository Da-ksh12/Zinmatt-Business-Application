import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronDown, MessageCircle, Phone } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { RecordPaymentModal } from '@/components/domain/RecordPaymentModal'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { mockApi } from '@/services/mockApi'
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, istToday } from '@/lib/utils'
import { openWhatsApp } from '@/lib/whatsappShare'
import { logWhatsappInitiated } from '@/services/paymentExpectations/paymentExpectationService'
import { addStudentNote } from '@/services/reports/reportService'
import { listDueCollections, type DueItem } from '@/services/operations/operationsService'
import type { Student } from '@/data/types'

/** Everyone who works with students' money sees the day's dues: the pop-up
 * opens only when something is due, so a role with nothing to see never gets it. */
const ASKED = ['associate', 'franchise', 'sub_franchise', 'finance', 'admin', 'super_admin']
const seenKey = (userId: string) => `zinmatt-dues-seen-${userId}`

export function readSeen(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Opens by itself once a day when money is due or overdue, with everything
 * already said to that student. */
export function DueCollectionsPopup() {
  const role = useOrgRole()
  const basePath = useBasePath()
  const navigate = useNavigate()
  const addToast = useUiStore((s) => s.addToast)
  const [items, setItems] = useState<DueItem[]>([])
  const [open, setOpen] = useState(false)
  const [userId, setUserId] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [paying, setPaying] = useState<{ student: Student; amount: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async (show: boolean) => {
    const id = (await supabase!.auth.getUser()).data.user?.id
    if (!id) return
    setUserId(id)
    if (show && readSeen(seenKey(id)) === istToday()) return
    const due = await listDueCollections()
    setItems(due)
    if (show && due.length > 0) setOpen(true)
  }, [])

  useEffect(() => {
    if (!isSupabaseConfigured || !ASKED.includes(role)) return
    // A failure here must never get in the way of the app itself.
    const check = () => void load(true).catch(() => {})
    check()
    // The app is often left open overnight.
    const onVisible = () => document.visibilityState === 'visible' && check()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [role, load])

  function dismiss() {
    setOpen(false)
    try {
      window.localStorage.setItem(seenKey(userId), istToday())
    } catch {
      // It will simply ask again next time.
    }
  }

  function remind(item: DueItem) {
    openWhatsApp(item.phone, `Hi ${item.student_name}, a reminder: ${formatCurrency(item.amount)} for ${item.course_name} ${item.days_overdue > 0 ? 'was due on' : 'is due on'} ${formatDate(item.due_date)}. - Zinmatt`)
    logWhatsappInitiated({ studentId: item.student_id }).catch(() => {})
  }

  async function record(item: DueItem) {
    setBusy(item.ref_id)
    try {
      const student = await mockApi.getStudent(item.student_id, item.student_course_id)
      if (!student) throw new Error('That student is no longer available.')
      setPaying({ student, amount: item.amount })
    } catch (err) {
      addToast({ title: 'Could not open the student', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function saveNote(item: DueItem) {
    const text = notes[item.ref_id]?.trim()
    if (!text) return
    setBusy(item.ref_id)
    try {
      const { data, error } = await supabase!.from('students').select('organization_id').eq('id', item.student_id).single()
      if (error) throw error
      await addStudentNote(item.student_id, (data as { organization_id: string }).organization_id, userId, text)
      setNotes((n) => ({ ...n, [item.ref_id]: '' }))
      addToast({ title: 'Note saved', variant: 'success' })
      await load(false)
    } catch (err) {
      addToast({ title: 'Could not save the note', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  if (!ASKED.includes(role)) return null
  const total = items.reduce((s, i) => s + Number(i.amount), 0)

  return (
    <>
      <Modal
        open={open && !paying}
        onClose={dismiss}
        title={`Collections due · ${items.length}`}
        subtitle={`${formatCurrency(total)} due today or overdue`}
        footer={<Button variant="secondary" onClick={dismiss}>Close for today</Button>}
      >
        <div className="divide-y divide-border">
          {items.map((item) => (
            <div key={item.ref_id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    onClick={() => {
                      dismiss()
                      navigate(`${basePath}/students/${item.student_id}`)
                    }}
                    className="truncate text-left text-sm font-semibold text-fg hover:underline"
                  >
                    {item.student_name}
                  </button>
                  <p className="truncate text-xs text-fg-muted">
                    {item.course_name} · {item.kind === 'emi' ? 'EMI' : 'Promised'} {formatDate(item.due_date)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-semibold text-fg">{formatCurrency(item.amount)}</p>
                  <Badge tone={item.days_overdue > 0 ? 'danger' : 'warning'}>{item.days_overdue > 0 ? `${item.days_overdue} day${item.days_overdue === 1 ? '' : 's'} late` : 'Due today'}</Badge>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={`tel:${item.phone.replace(/\s+/g, '')}`} className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-border bg-surface-muted px-3 text-[13px] font-medium text-fg">
                  <Phone className="size-3.5" /> Call
                </a>
                <Button size="sm" variant="secondary" onClick={() => remind(item)}>
                  <MessageCircle className="size-3.5" /> Remind
                </Button>
                <Button size="sm" loading={busy === item.ref_id} onClick={() => record(item)}>Record payment</Button>
                <Button size="sm" variant="ghost" onClick={() => setExpanded(expanded === item.ref_id ? null : item.ref_id)}>
                  Past discussion ({item.history.length}) <ChevronDown className={`size-3.5 ${expanded === item.ref_id ? 'rotate-180' : ''}`} />
                </Button>
              </div>
              {expanded === item.ref_id && (
                <div className="space-y-2 rounded-xl bg-surface-muted p-3">
                  {item.history.length === 0 ? (
                    <p className="text-xs text-fg-muted">Nothing recorded yet.</p>
                  ) : (
                    item.history.map((h, i) => (
                      <p key={i} className="text-xs text-fg">
                        <span className="text-fg-subtle">{formatDate(h.at)} · {h.kind}{h.by ? ` · ${h.by}` : ''}</span>
                        <br />
                        {h.text}
                      </p>
                    ))
                  )}
                  <div className="flex gap-2 pt-1">
                    <input
                      aria-label={`Note for ${item.student_name}`}
                      placeholder="What was said today…"
                      value={notes[item.ref_id] ?? ''}
                      maxLength={2000}
                      onChange={(e) => setNotes((n) => ({ ...n, [item.ref_id]: e.target.value }))}
                      className="h-9 min-w-0 flex-1 rounded-[10px] border border-border bg-surface px-3 text-sm text-fg"
                    />
                    <Button size="sm" disabled={!notes[item.ref_id]?.trim() || busy === item.ref_id} onClick={() => saveNote(item)}>Save</Button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>
      {paying && (
        <RecordPaymentModal
          open
          student={paying.student}
          suggested={paying.amount}
          onClose={() => setPaying(null)}
          onRecorded={() => void load(false).catch(() => {})}
        />
      )}
    </>
  )
}
