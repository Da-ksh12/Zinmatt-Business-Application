import { useCashfreeReady } from '@/hooks/useCashfreeReady'
import { IndianRupee } from 'lucide-react'
import { CashfreeLinkModal } from '@/components/domain/CashfreeLinkModal'
import { Link2 } from 'lucide-react'
import { createRefundLink } from '@/services/operations/clientService'
import { KycDocumentsButton } from '@/components/domain/KycDocumentsButton'
import { useState } from 'react'
import { ArrowLeftRight, BadgePercent, Copy, IdCard, MessageCircle, ReceiptText, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/utils'
import { openWhatsApp } from '@/lib/whatsappShare'
import { buildGstInvoiceHtml, saveHtml } from '@/lib/documents'
import { GST_STATES, stateName } from '@/lib/gst'
import { supabase } from '@/lib/supabaseClient'
import { getStudentRefundProfile } from '@/services/finance/financeService'
import {
  applyDiscount,
  createKycLink,
  getDiscountInfo,
  issueGstInvoice,
  listAllBatches,
  listGstInvoices,
  requestRefund,
  transferBatch,
} from '@/services/operations/operationsService'
import type { Student } from '@/data/types'

type Open = 'discount' | 'batch' | 'refund' | 'kyc' | 'refund-link' | 'gst' | 'cashfree' | null

async function getGstDefaults() {
  const { data } = await supabase!.from('organization_billing_settings').select('state_code, max_discount_percent, discount_enabled').maybeSingle()
  return (data ?? {}) as { state_code?: string | null; max_discount_percent?: number | null; discount_enabled?: boolean | null }
}

const SENT_TO: Partial<Record<string, string>> = {
  pending_associate: 'Sent to the associate for approval',
  pending_admin: 'Sent to the admin for approval',
  pending_transfer: 'Sent to finance to transfer',
}

/** The things that can be done to one enrollment. The database checks every
 * one of them again; this only hides what a role can never do. */
export function StudentActions({ student, onChanged }: { student: Student; onChanged: () => void }) {
  const role = useOrgRole()
  const [open, setOpen] = useState<Open>(null)
  const { data: defaults } = useAsync(getGstDefaults, [])
  const sc = student.studentCourseId
  if (!sc) return null

  const cashfreeReady = useCashfreeReady()
  const money = role === 'admin' || role === 'super_admin' || role === 'finance'
  const field = role === 'associate' || role === 'franchise' || role === 'sub_franchise'
  // Switched off until the client decides how discounts work (Settings turns it on).
  const canDiscount = Boolean(defaults?.discount_enabled) && (money || (field && defaults?.max_discount_percent != null))
  const canMove = role !== 'finance' && role !== 'tools_department'
  const canKyc = role !== 'finance' && role !== 'tools_department'
  const done = () => {
    setOpen(null)
    onChanged()
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canDiscount && (
          <Button size="sm" variant="secondary" onClick={() => setOpen('discount')}>
            <BadgePercent className="size-4" /> Discount
          </Button>
        )}
        {canMove && (
          <Button size="sm" variant="secondary" onClick={() => setOpen('batch')}>
            <ArrowLeftRight className="size-4" /> Move batch
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => setOpen('refund')}>
          <Undo2 className="size-4" /> Request refund
        </Button>
        {canKyc && (
          <Button size="sm" variant="secondary" onClick={() => setOpen('kyc')}>
            <IdCard className="size-4" /> KYC link
          </Button>
        )}
        {canKyc && <KycDocumentsButton studentId={student.id} studentName={student.name} />}
        {canKyc && (
          <Button size="sm" variant="secondary" onClick={() => setOpen('refund-link')}>
            <Link2 className="size-4" /> Refund link
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => setOpen('gst')}>
          <ReceiptText className="size-4" /> GST bill
        </Button>
        {cashfreeReady && role !== 'tools_department' && student.courseFee > student.amountPaid && (
          <Button size="sm" variant="secondary" onClick={() => setOpen('cashfree')}>
            <IndianRupee className="size-4" /> Cashfree link
          </Button>
        )}
      </div>

      {open === 'discount' && <DiscountModal student={student} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'batch' && <BatchModal student={student} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'cashfree' && <CashfreeLinkModal open student={student} onClose={() => setOpen(null)} onPaid={done} />}
      {open === 'refund' && <RefundModal student={student} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'kyc' && <KycLinkModal student={student} onClose={() => setOpen(null)} />}
      {open === 'refund-link' && <RefundLinkModal student={student} onClose={() => setOpen(null)} />}
      {open === 'gst' && <GstModal student={student} money={money} companyState={defaults?.state_code ?? ''} onClose={() => setOpen(null)} onDone={done} />}
    </>
  )
}

/** Runs a save, reports the outcome and keeps the window open on failure. */
function useSubmit() {
  const addToast = useUiStore((s) => s.addToast)
  const [busy, setBusy] = useState(false)
  async function submit(action: () => Promise<string>, failed: string) {
    setBusy(true)
    try {
      addToast({ title: await action(), variant: 'success' })
    } catch (err) {
      addToast({ title: failed, description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return { busy, submit }
}

function DiscountModal({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const { data: info } = useAsync(() => getDiscountInfo(student.studentCourseId!), [student.studentCourseId])
  const [value, setValue] = useState<string | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const { busy, submit } = useSubmit()
  const amount = value ?? String(info?.discount ?? '')
  const why = reason ?? info?.reason ?? ''
  const fee = info ? info.listFee - (Number(amount) || 0) : student.courseFee

  return (
    <Modal
      open
      onClose={onClose}
      title="Discount"
      subtitle={`${student.name} · ${student.courseName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={busy}
            disabled={!info}
            onClick={() =>
              submit(async () => {
                await applyDiscount(student.studentCourseId!, Number(amount) || 0, why)
                onDone()
                return `Fee is now ${formatCurrency(fee)}`
              }, 'Could not save the discount')
            }
          >
            Save discount
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input label="Discount amount (₹)" type="number" min={0} step="0.01" value={amount} onChange={(e) => setValue(e.target.value)} />
        <Input label="Reason" placeholder="Why is this discount given…" value={why} onChange={(e) => setReason(e.target.value)} />
        {info && (
          <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm text-fg-muted">
            <p className="flex justify-between"><span>List price</span><span className="font-medium text-fg">{formatCurrency(info.listFee)}</span></p>
            <p className="mt-1 flex justify-between"><span>Fee after discount</span><span className="font-semibold text-fg">{formatCurrency(fee)}</span></p>
            <p className="mt-1 flex justify-between"><span>Already paid</span><span className="font-medium text-success-strong">{formatCurrency(student.amountPaid)}</span></p>
          </div>
        )}
      </div>
    </Modal>
  )
}

function BatchModal({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const { data: batches } = useAsync(listAllBatches, [])
  const [batchId, setBatchId] = useState('')
  const [reason, setReason] = useState('')
  const { busy, submit } = useSubmit()
  const choices = (batches ?? []).filter((b) => b.courseId === student.courseId && b.name !== student.batch)

  return (
    <Modal
      open
      onClose={onClose}
      title="Move to another batch"
      subtitle={`${student.name} · now in ${student.batch || 'no batch'}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={busy}
            disabled={!batchId}
            onClick={() =>
              submit(async () => {
                const result = await transferBatch(student.studentCourseId!, batchId, reason)
                onDone()
                return `Moved to ${result.batch_name}`
              }, 'Could not move the student')
            }
          >
            Move student
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {batches && choices.length === 0 ? (
          <p className="text-sm text-fg-muted">There is no other batch for this course. An admin can add one under Courses.</p>
        ) : (
          <Select
            label="New batch"
            value={batchId}
            onChange={(e) => setBatchId(e.target.value)}
            options={[{ value: '', label: 'Choose a batch' }, ...choices.map((b) => ({ value: b.id, label: b.timing ? `${b.name} · ${b.timing}` : b.name }))]}
          />
        )}
        <Input label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
    </Modal>
  )
}

function RefundModal({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: () => void }) {
  const role = useOrgRole()
  const admin = role === 'admin' || role === 'super_admin'
  const { data: profile } = useAsync(() => getStudentRefundProfile(student.studentCourseId!), [student.studentCourseId])
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  // Only an admin can refund after the window; it then goes straight to finance.
  const [late, setLate] = useState(false)
  const { busy, submit } = useSubmit()
  const inWindow = profile?.refundable ?? 0
  const afterWindow = profile?.refundableTotal ?? 0
  const useLate = admin && (late || inWindow <= 0)
  const max = useLate ? afterWindow : inWindow

  return (
    <Modal
      open
      onClose={onClose}
      title="Request a refund"
      subtitle={`${student.name} · ${student.courseName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={busy}
            disabled={!profile || max <= 0 || !(Number(amount) > 0) || !reason.trim()}
            onClick={() =>
              submit(async () => {
                const sent = await requestRefund(student.studentCourseId!, Number(amount), reason, useLate)
                onDone()
                return SENT_TO[sent.status] ?? 'Request sent'
              }, 'Could not send the request')
            }
          >
            {useLate ? 'Send to finance' : 'Send for approval'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
          <p className="flex justify-between font-semibold text-fg">
            <span>{useLate ? 'Can be refunded (after the window)' : 'Can be refunded now'}</span>
            <span>{profile ? formatCurrency(max) : '…'}</span>
          </p>
          <p className="mt-1 text-xs text-fg-subtle">
            {!profile
              ? ''
              : useLate
                ? 'You are refunding after the refund window. As an admin you approve it here, and finance transfers the money.'
                : inWindow > 0 && profile.refundableUntil
                  ? `The refund window closes on ${formatDate(profile.refundableUntil, { withTime: true })}.`
                  : 'The refund window has closed for the payments on this course. Only an admin can refund now.'}
          </p>
        </div>
        {admin && inWindow > 0 && afterWindow > inWindow && (
          <label className="flex items-center gap-2 text-sm text-fg">
            <input type="checkbox" checked={late} onChange={(e) => setLate(e.target.checked)} className="size-4 rounded border-border-strong" />
            Include payments past the refund window (admin only)
          </label>
        )}
        <Input label="Refund amount (₹)" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <Textarea label="Reason" placeholder="Why is this being refunded…" value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-fg-subtle">
          {useLate ? 'Finance transfers the money and records it; the refund is marked done then.' : 'The associate approves it, then an admin, then finance transfers the money. It is marked refunded when finance records the transfer.'}
        </p>
      </div>
    </Modal>
  )
}

function RefundLinkModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
  const { busy, submit } = useSubmit()
  const message = (url: string) => `Hi ${student.name}, please send your refund request and bank details here: ${url}`

  return (
    <Modal open onClose={onClose} title="Refund request link" subtitle={student.name} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">The student fills in the amount and bank details on their own phone. It then waits for approval like any refund. The link works for 7 days.</p>
        {!link ? (
          <Button loading={busy} onClick={() => submit(async () => { setLink(await createRefundLink(student.id)); return 'Link ready' }, 'Could not make the link')}>
            Create link
          </Button>
        ) : (
          <>
            <Input label="Link" readOnly value={link.url} onFocus={(e) => e.target.select()} />
            <p className="text-xs text-fg-subtle">Works until {formatDate(link.expiresAt)}.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => openWhatsApp(student.phone, message(link.url))}>
                <MessageCircle className="size-4" /> Send on WhatsApp
              </Button>
              <Button variant="secondary" onClick={() => submit(async () => { await navigator.clipboard.writeText(link.url); return 'Link copied' }, 'Could not copy. Select the link and copy it.')}>
                <Copy className="size-4" /> Copy
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

function KycLinkModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null)
  const { busy, submit } = useSubmit()
  const message = (url: string) => `Hi ${student.name}, please upload your Aadhaar and PAN for your Zinmatt enrollment here: ${url}`

  return (
    <Modal open onClose={onClose} title="KYC upload link" subtitle={student.name} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-fg-muted">The student opens this link on their own phone and uploads their documents. It works for 7 days; making a new one stops the old one.</p>
        {!link ? (
          <Button loading={busy} onClick={() => submit(async () => { setLink(await createKycLink(student.id)); return 'Link ready' }, 'Could not make the link')}>
            Create link
          </Button>
        ) : (
          <>
            <Input label="Link" readOnly value={link.url} onFocus={(e) => e.target.select()} />
            <p className="text-xs text-fg-subtle">Works until {formatDate(link.expiresAt)}.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => openWhatsApp(student.phone, message(link.url))}>
                <MessageCircle className="size-4" /> Send on WhatsApp
              </Button>
              <Button variant="secondary" onClick={() => submit(async () => { await navigator.clipboard.writeText(link.url); return 'Link copied' }, 'Could not copy. Select the link and copy it.')}>
                <Copy className="size-4" /> Copy
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

function GstModal({ student, money, companyState, onClose, onDone }: { student: Student; money: boolean; companyState: string; onClose: () => void; onDone: () => void }) {
  const { data: invoices } = useAsync(() => listGstInvoices(student.studentCourseId!), [student.studentCourseId])
  const [amount, setAmount] = useState<string | null>(null)
  const [name, setName] = useState(student.name)
  const [address, setAddress] = useState('')
  const [gstin, setGstin] = useState('')
  const [state, setState] = useState<string | null>(null)
  const { busy, submit } = useSubmit()
  const invoiced = (invoices ?? []).filter((i) => !i.cancelled_at).reduce((s, i) => s + Number(i.amount_entered), 0)
  const left = Math.max((money ? student.courseFee : student.amountPaid) - invoiced, 0)
  const value = amount ?? String(Math.max(student.amountPaid - invoiced, 0) || '')
  const place = state ?? companyState

  return (
    <Modal
      open
      onClose={onClose}
      title="GST bill"
      subtitle={`${student.name} · ${student.courseName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={busy}
            disabled={!(Number(value) > 0) || !name.trim()}
            onClick={() =>
              submit(async () => {
                const invoice = await issueGstInvoice({
                  studentCourseId: student.studentCourseId!,
                  amount: Number(value),
                  customerName: name,
                  customerAddress: address,
                  customerGstin: gstin,
                  placeStateCode: place,
                  placeStateName: stateName(place),
                })
                saveHtml(buildGstInvoiceHtml(invoice), `${invoice.invoice_number.replace(/\//g, '-')}.html`)
                onDone()
                return `${invoice.invoice_number} issued and downloaded`
              }, 'Could not issue the bill')
            }
          >
            Issue bill
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Input label="Amount (₹)" type="number" min={0} step="0.01" value={value} onChange={(e) => setAmount(e.target.value)} />
        <p className="-mt-2 text-xs text-fg-subtle">
          Up to {formatCurrency(left)} can still be billed{invoiced > 0 ? ` (${formatCurrency(invoiced)} already billed)` : ''}. A bill cannot be edited after it is issued.
        </p>
        <Input label="Customer name" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Address (optional)" value={address} onChange={(e) => setAddress(e.target.value)} />
        <Input label="Customer GSTIN (optional)" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} />
        <Select
          label="Place of supply"
          value={place}
          onChange={(e) => setState(e.target.value)}
          options={[{ value: '', label: 'Same as our state' }, ...GST_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))]}
        />
      </div>
    </Modal>
  )
}
