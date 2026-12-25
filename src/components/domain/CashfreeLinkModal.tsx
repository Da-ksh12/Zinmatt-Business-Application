import { useCashfreeReady } from '@/hooks/useCashfreeReady'
import { useState } from 'react'
import { Copy, MessageCircle, RefreshCw } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input, Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { openWhatsApp } from '@/lib/whatsappShare'
import { formatCurrency, formatDate } from '@/lib/utils'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import type { Student } from '@/data/types'

interface Row {
  link_id: string
  url: string | null
  amount: number
  status: 'creating' | 'active' | 'paid' | 'expired' | 'cancelled' | 'failed'
  payer_name: string
  payer_phone: string
  created_at: string
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('cashfree-link', { body })
  if (error) {
    const detail = await (error as { context?: Response }).context?.json().catch(() => null)
    throw new Error((detail as { error?: string } | null)?.error ?? 'Could not reach the server.')
  }
  return data as T
}

const TONE = { creating: 'neutral', active: 'warning', paid: 'success', expired: 'neutral', cancelled: 'neutral', failed: 'danger' } as const
const LABEL = { creating: 'Not made', active: 'Waiting for payment', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled', failed: 'Failed' }

/** A Cashfree payment link: for an enrolled student (the money goes straight
 * onto their course), or for someone about to enroll (it appears under New
 * Payments). */
export function CashfreeLinkModal({ open, onClose, student, onPaid }: { open: boolean; onClose: () => void; student?: Student; onPaid?: () => void }) {
  const role = useOrgRole()
  const addToast = useUiStore((s) => s.addToast)
  const mustPick = !student && role !== 'associate'
  const [amount, setAmount] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [associateId, setAssociateId] = useState('')
  const [busy, setBusy] = useState('')
  const [refresh, setRefresh] = useState(0)

  const due = student ? Math.max(student.courseFee - student.amountPaid, 0) : 0
  const value = amount ?? (due > 0 ? String(due) : '')

  const { data: roster } = useAsync(() => (open && mustPick ? getAssociateRoster() : Promise.resolve([])), [open, mustPick])
  const { data: links } = useAsync(async () => {
    if (!open) return []
    let query = supabase!.from('gateway_links').select('link_id, url, amount, status, payer_name, payer_phone, created_at').order('created_at', { ascending: false }).limit(8)
    if (student?.studentCourseId) query = query.eq('student_course_id', student.studentCourseId)
    const { data, error } = await query
    if (error) throw error
    return (data ?? []) as unknown as Row[]
  }, [open, student?.studentCourseId, refresh])

  async function create() {
    setBusy('create')
    try {
      await call({
        action: 'create',
        studentCourseId: student?.studentCourseId,
        associateId: associateId || undefined,
        name: name.trim() || undefined,
        phone: phone.trim() || undefined,
        amount: Number(value),
      })
      addToast({ title: 'Payment link ready', description: 'Send it to the student.', variant: 'success' })
      setName('')
      setPhone('')
      setAmount(null)
    } catch (err) {
      addToast({ title: 'Could not make the link', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy('')
      setRefresh((n) => n + 1)
    }
  }

  async function check(row: Row) {
    setBusy(row.link_id)
    try {
      const result = await call<{ status: string; recorded: number }>({ action: 'check', linkId: row.link_id })
      addToast(result.recorded > 0 ? { title: 'Payment received and recorded', variant: 'success' } : { title: result.status === 'PAID' ? 'Already recorded' : 'Not paid yet', variant: 'success' })
      if (result.recorded > 0) onPaid?.()
    } catch (err) {
      addToast({ title: 'Could not check', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy('')
      setRefresh((n) => n + 1)
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      addToast({ title: 'Link copied', variant: 'success' })
    } catch {
      addToast({ title: 'Could not copy. Select the link and copy it.', variant: 'danger' })
    }
  }

  const ready = Number(value) >= 1 && (student ? Number(value) <= due : Boolean(name.trim() && phone.replace(/\D/g, '').length >= 10 && (!mustPick || associateId)))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cashfree payment link"
      subtitle={student ? `${student.name} · ${formatCurrency(due)} due` : 'For someone who has not enrolled yet'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={create} loading={busy === 'create'} disabled={!ready || Boolean(busy)}>
            Create link
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {mustPick && (
          <Select label="Associate" value={associateId} onChange={(e) => setAssociateId(e.target.value)} options={[{ value: '', label: 'Choose the associate' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]} />
        )}
        {!student && (
          <>
            <Input label="Student Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Mobile Number" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </>
        )}
        {(!student || due > 0) && <Input label="Amount (₹)" type="number" min={1} value={value} onChange={(e) => setAmount(e.target.value)} />}
        {student && due <= 0 && <p className="text-sm text-fg-muted">Nothing is due on this course.</p>}
        <p className="text-xs text-fg-subtle">The student opens a Zinmatt page and pays exactly this amount through Cashfree. It works for 7 days and is recorded here by itself.</p>

        {(links ?? []).length > 0 && (
          <div className="divide-y divide-border border-t border-border pt-1">
            {(links ?? []).map((row) => (
              <div key={row.link_id} className="space-y-1.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-semibold text-fg">
                    {formatCurrency(row.amount)} <span className="font-normal text-fg-muted">· {row.payer_name} · {formatDate(row.created_at)}</span>
                  </p>
                  <Badge tone={TONE[row.status]}>{LABEL[row.status]}</Badge>
                </div>
                {row.status === 'active' && row.url && (
                  <>
                    <a href={row.url} target="_blank" rel="noreferrer" className="block break-all text-xs text-primary hover:underline">{row.url}</a>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => openWhatsApp(row.payer_phone, `Hi ${row.payer_name}, please pay ${formatCurrency(row.amount)} here: ${row.url}`)}>
                        <MessageCircle className="size-4" /> WhatsApp
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => copy(row.url!)}>
                        <Copy className="size-4" /> Copy
                      </Button>
                      <Button size="sm" variant="secondary" loading={busy === row.link_id} disabled={Boolean(busy)} onClick={() => check(row)}>
                        <RefreshCw className="size-4" /> Check payment
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function CashfreeButton({ onPaid }: { onPaid?: () => void }) {
  const [open, setOpen] = useState(false)
  const ready = useCashfreeReady()
  if (!ready) return null
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Cashfree link
      </Button>
      <CashfreeLinkModal open={open} onClose={() => setOpen(false)} onPaid={onPaid} />
    </>
  )
}
