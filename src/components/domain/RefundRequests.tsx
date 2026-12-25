import { ExportButtons } from '@/components/domain/ExportButtons'
import { section, type ExportColumn } from '@/lib/export'
import { refundBankDetails } from '@/services/operations/clientService'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Banknote, Check, Undo2, X } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { Input, Textarea } from '@/components/ui/Input'
import { Tabs } from '@/components/ui/Tabs'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate } from '@/lib/utils'
import { supabase } from '@/lib/supabaseClient'
import {
  cancelRefundRequest,
  completeRefundTransfer,
  decideRefund,
  listRefundRequests,
  REFUND_STATUS_LABEL,
  type RefundRequest,
} from '@/services/operations/operationsService'

const tone = (s: RefundRequest['status']) =>
  s === 'transferred' ? 'success' : s === 'rejected' || s === 'expired' ? 'danger' : s === 'cancelled' ? 'neutral' : 'warning'

const myId = async () => (await supabase!.auth.getUser()).data.user?.id ?? ''

type Dialog = { kind: 'reject' | 'transfer'; request: RefundRequest } | null

/** Refund requests. Two approvals, the student's associate and then an admin,
 * after which finance sends the money and records the transfer. Used on the Refunds screens (all
 * requests) and on a student's page (that course only). */
export function RefundRequests({ studentCourseId, onChanged }: { studentCourseId?: string; onChanged?: () => void }) {
  const role = useOrgRole()
  const basePath = useBasePath()
  const addToast = useUiStore((s) => s.addToast)
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const admin = role === 'admin' || role === 'super_admin'
  const finance = role === 'finance'
  const isAssociate = role === 'associate'
  // Each role opens on what is waiting for them.
  const [tab, setTab] = useState(studentCourseId ? 'all' : finance ? 'pending_transfer' : 'pending')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  usePaymentRealtime(() => setRefresh((k) => k + 1), role === 'associate' ? associateId : null)

  const { data: me } = useAsync(myId, [])
  const staff = admin || finance
  const { data: bank } = useAsync(() => (staff ? refundBankDetails() : Promise.resolve([])), [staff, refresh])
  const bankById = new Map((bank ?? []).map((b) => [b.request_id, b]))
  const { data: requests, loading, error } = useAsync(() => listRefundRequests(tab === 'all' ? undefined : tab, studentCourseId), [tab, studentCourseId, refresh])

  function close() {
    setDialog(null)
    setNote('')
    setReference('')
  }

  async function act(request: RefundRequest, action: () => Promise<unknown>, done: string) {
    setBusy(request.id)
    try {
      await action()
      addToast({ title: done, description: `${formatCurrency(request.amount)} · ${request.student_name}`, variant: 'success' })
      close()
      setRefresh((k) => k + 1)
      onChanged?.()
    } catch (err) {
      addToast({ title: 'Could not do that', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const exportColumns: ExportColumn<RefundRequest>[] = [
    { header: 'Request ID', value: (r) => r.ref_code ?? '', width: 11 },
    { header: 'Requested on', value: (r) => formatDate(r.requested_at), width: 13 },
    { header: 'Student', value: (r) => r.student_name, width: 22 },
    { header: 'Mobile', value: (r) => bankById.get(r.id)?.contact_phone ?? r.student_phone, width: 14 },
    { header: 'Course', value: (r) => r.course_name, width: 22 },
    { header: 'Amount', value: (r) => Number(r.amount), total: true },
    { header: 'Status', value: (r) => REFUND_STATUS_LABEL[r.status], width: 24 },
    { header: 'Account holder', value: (r) => bankById.get(r.id)?.holder ?? '', width: 22 },
    { header: 'Account number', value: (r) => bankById.get(r.id)?.account ?? '', width: 20 },
    { header: 'IFSC', value: (r) => bankById.get(r.id)?.ifsc ?? '', width: 13 },
    { header: 'Bank', value: (r) => bankById.get(r.id)?.bank ?? '', width: 18 },
    { header: 'UPI', value: (r) => bankById.get(r.id)?.upi ?? '', width: 18 },
    { header: 'Reason', value: (r) => r.reason, width: 30 },
    { header: 'Transfer reference', value: (r) => r.transfer_reference ?? '', width: 18 },
  ]

  // On a student's page nothing is shown until there is something to show.
  if (studentCourseId && (requests ?? []).length === 0) return null

  return (
    <Card>
      <CardHeader
        title="Refund requests"
        subtitle="1. The associate approves  2. An admin approves  3. Finance transfers the money"
        action={
          staff && !studentCourseId ? (
            <ExportButtons fileName="zinmatt-refunds" title="Zinmatt - Refund requests" build={async () => ({ info: [`${(requests ?? []).length} requests`], sections: [section(exportColumns, requests ?? [])] })} />
          ) : undefined
        }
      />
      <CardContent className="space-y-3">
        {!studentCourseId && (
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'pending', label: 'Open' },
              ...(isAssociate || admin ? [{ value: 'pending_associate', label: isAssociate ? 'My approval' : 'With associate' }] : []),
              ...(admin ? [{ value: 'pending_admin', label: 'Admin approval' }] : []),
              { value: 'pending_transfer', label: 'To transfer' },
              { value: 'transferred', label: 'Done' },
              { value: 'rejected', label: 'Rejected' },
              { value: 'all', label: 'All' },
            ]}
          />
        )}
        {loading && !requests ? (
          <Skeleton className="h-20 w-full" />
        ) : error && !requests ? (
          <EmptyState
            icon={Undo2}
            title="Could not load the refund requests"
            description={errorMessage(error) ?? 'Please try again.'}
            action={<Button onClick={() => setRefresh((k) => k + 1)}>Try again</Button>}
          />
        ) : (requests ?? []).length === 0 ? (
          <EmptyState icon={Undo2} title="No refund requests" description={tab.startsWith('pending') ? 'Nothing is waiting.' : 'None in this list.'} />
        ) : (
          <div className="divide-y divide-border">
            {(requests ?? []).map((r) => {
              // The first approval belongs to the student's associate, the second to an admin.
              const first = r.status === 'pending_associate' && r.student_associate_id === me
              const second = r.status === 'pending_admin' && admin
              const approve = first || second
              const transfer = r.status === 'pending_transfer' && (finance || admin)
              // An admin may close a request that is still with the associate, not approve it for them.
              const closeForAssociate = r.status === 'pending_associate' && admin && !first
              const open = r.status === 'pending_associate' || r.status === 'pending_admin'
              const withdraw = open && r.requested_by === me
              return (
                <div key={r.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-fg">
                      {r.ref_code && <span className="mr-1.5 text-xs font-normal text-fg-subtle">{r.ref_code}</span>}
                      {formatCurrency(r.amount)}{' '}
                      {!studentCourseId && (
                        <Link to={`${basePath}/students/${r.student_id}`} className="font-medium hover:underline">
                          · {r.student_name}
                        </Link>
                      )}
                      {r.late && <Badge tone="info" className="ml-2">After the window</Badge>}
                    </p>
                    <p className="text-xs text-fg-muted">
                      {r.course_name} · asked by {r.requested_by_name ?? 'the student, through the refund link'} on {formatDate(r.requested_at)}
                    </p>
                    <p className="mt-0.5 text-xs text-fg">{r.reason}</p>
                    {bankById.get(r.id) && (
                      <p className="mt-0.5 break-all text-xs text-fg-muted">
                        Pay to: {bankById.get(r.id)!.holder} · A/c {bankById.get(r.id)!.account} · IFSC {bankById.get(r.id)!.ifsc} · {bankById.get(r.id)!.bank}
                        {bankById.get(r.id)!.upi ? ` · UPI ${bankById.get(r.id)!.upi}` : ''} · Mobile {bankById.get(r.id)!.contact_phone}
                      </p>
                    )}
                    <p className="mt-0.5 text-xs text-fg-subtle">
                      {r.associate_by_name ? `1st approval: ${r.associate_by_name}${r.associate_at ? `, ${formatDate(r.associate_at)}` : ''} · ` : ''}
                      {r.admin_by_name ? `${r.late ? 'Raised' : '2nd approval'}: ${r.admin_by_name}${r.admin_at ? `, ${formatDate(r.admin_at)}` : ''}${r.admin_note ? ` (${r.admin_note})` : ''}` : ''}
                      {r.transfer_by_name ? ` · Transferred by ${r.transfer_by_name}${r.transfer_at ? `, ${formatDate(r.transfer_at)}` : ''}${r.transfer_reference ? `, ref ${r.transfer_reference}` : ''}` : ''}
                      {r.close_note ? ` · ${r.closed_by_name ?? ''} ${r.close_note}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Badge tone={tone(r.status)}>{REFUND_STATUS_LABEL[r.status]}</Badge>
                    {approve && (
                      <Button size="sm" loading={busy === r.id} onClick={() => act(r, () => decideRefund(r.id, true), first ? 'Approved, sent to the admin' : 'Approved, sent to finance')}>
                        <Check className="size-4" /> Approve
                      </Button>
                    )}
                    {transfer && (
                      <Button size="sm" disabled={busy === r.id} onClick={() => setDialog({ kind: 'transfer', request: r })}>
                        <Banknote className="size-4" /> Record transfer
                      </Button>
                    )}
                    {(approve || transfer || closeForAssociate) && (
                      <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => setDialog({ kind: 'reject', request: r })}>
                        <X className="size-4" /> {transfer ? 'Send back' : closeForAssociate ? 'Close' : 'Reject'}
                      </Button>
                    )}
                    {withdraw && !approve && !transfer && (
                      <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => act(r, () => cancelRefundRequest(r.id), 'Request withdrawn')}>
                        Withdraw
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>

      <Modal
        open={dialog?.kind === 'reject'}
        onClose={close}
        title={dialog?.request.status === 'pending_transfer' ? 'Send the refund back' : 'Reject refund'}
        subtitle={dialog ? `${formatCurrency(dialog.request.amount)} · ${dialog.request.student_name}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button
              variant="danger"
              disabled={!note.trim()}
              loading={busy === dialog?.request.id}
              onClick={() => dialog && act(dialog.request, () => decideRefund(dialog.request.id, false, note), dialog.request.status === 'pending_transfer' ? 'Refund sent back' : 'Refund rejected')}
            >
              {dialog?.request.status === 'pending_transfer' ? 'Send back' : 'Reject'}
            </Button>
          </>
        }
      >
        <Textarea label="Why?" value={note} onChange={(e) => setNote(e.target.value)} />
      </Modal>

      <Modal
        open={dialog?.kind === 'transfer'}
        onClose={close}
        title="Record the refund transfer"
        subtitle={dialog ? `${formatCurrency(dialog.request.amount)} · ${dialog.request.student_name}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button
              disabled={!reference.trim()}
              loading={busy === dialog?.request.id}
              onClick={() => dialog && act(dialog.request, () => completeRefundTransfer(dialog.request.id, reference, note), 'Refund transferred')}
            >
              Mark transferred
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-fg-muted">Do this after the money has been sent to the student. The student's paid amount and the associate's commission reduce at this point.</p>
          <Input label="Transfer reference (UTR or note)" value={reference} onChange={(e) => setReference(e.target.value)} />
          <Input label="Remark (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </Modal>
    </Card>
  )
}
