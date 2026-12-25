import { useState } from 'react'
import { Download, ReceiptText } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { section, type ExportColumn } from '@/lib/export'
import { buildGstInvoiceHtml, saveHtml } from '@/lib/documents'
import { cancelGstInvoice, getStudentLedger, listGstInvoices, type GstInvoice, type LedgerRow } from '@/services/operations/operationsService'

const COLUMNS: ExportColumn<LedgerRow>[] = [
  { header: 'Date', value: (r) => formatDate(r.at), width: 12 },
  { header: 'Course', value: (r) => r.course_name, width: 22 },
  { header: 'Particulars', value: (r) => r.particulars, width: 30 },
  { header: 'Mode', value: (r) => paymentModeLabel(r.method), width: 12 },
  { header: 'Reference', value: (r) => r.reference, width: 18 },
  { header: 'Fee', value: (r) => Number(r.charge), total: true },
  { header: 'Discount', value: (r) => Number(r.discount), total: true },
  { header: 'Received', value: (r) => Number(r.received), total: true },
  { header: 'Refunded', value: (r) => Number(r.refunded), total: true },
  { header: 'Balance', value: (r) => Number(r.balance) },
]

/** Everything that changed what this student owes, in order, with the running
 * balance of each course. */
export function StudentLedger({ studentId, refreshKey }: { studentId: string; refreshKey: number }) {
  const { data: ledger, loading, error } = useAsync(() => getStudentLedger(studentId), [studentId, refreshKey])
  if (loading && !ledger) return <Skeleton className="h-48 w-full rounded-2xl" />
  if (!ledger) return <EmptyState icon={ReceiptText} title="Ledger not available" description={error ? errorMessage(error) : 'There is nothing to show.'} />

  const sum = [
    ['Fee', ledger.totals.charged],
    ['Discount', ledger.totals.discount],
    ['Received', ledger.totals.received],
    ['Refunded', ledger.totals.refunded],
    ['Balance', ledger.totals.balance],
  ] as const

  return (
    <Card>
      <CardHeader
        title="Payment ledger"
        action={
          <ExportButtons
            fileName={`ledger-${ledger.student.name.replace(/[^\p{L}\p{N}]+/gu, '-')}`}
            title={`Payment ledger - ${ledger.student.name}`}
            build={async () => ({ info: [`Phone: ${ledger.student.phone}`, `Balance: ${formatCurrency(ledger.totals.balance)}`], sections: [section(COLUMNS, ledger.rows)] })}
          />
        }
      />
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {sum.map(([label, value]) => (
            <div key={label} className="rounded-xl bg-surface-muted px-3 py-2">
              <p className="text-xs text-fg-muted">{label}</p>
              <p className="text-sm font-semibold text-fg">{formatCurrency(value)}</p>
            </div>
          ))}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-fg-subtle">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Particulars</th>
                <th className="py-2 pr-3 text-right font-medium">Due (+)</th>
                <th className="py-2 pr-3 text-right font-medium">Paid (−)</th>
                <th className="py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {ledger.rows.map((r, i) => {
                const plus = Number(r.charge) + Number(r.refunded)
                const minus = Number(r.received) + Number(r.discount)
                return (
                  <tr key={i} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap text-fg-muted">{formatDate(r.at)}</td>
                    <td className="py-2 pr-3">
                      <p className="text-fg">{r.particulars}</p>
                      <p className="text-xs text-fg-subtle">{[r.course_name, paymentModeLabel(r.method), r.reference].filter(Boolean).join(' · ')}</p>
                    </td>
                    <td className="py-2 pr-3 text-right text-fg">{plus ? formatCurrency(plus) : ''}</td>
                    <td className="py-2 pr-3 text-right text-success-strong">{minus ? formatCurrency(minus) : ''}</td>
                    <td className="py-2 text-right font-medium text-fg">{formatCurrency(r.balance)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

/** GST bills already issued for one course. An admin can cancel one; the
 * number is kept and never used again. */
export function GstInvoiceList({ studentCourseId, refreshKey }: { studentCourseId: string; refreshKey: number }) {
  const role = useOrgRole()
  const addToast = useUiStore((s) => s.addToast)
  const [own, setOwn] = useState(0)
  const [cancelling, setCancelling] = useState<GstInvoice | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: invoices } = useAsync(() => listGstInvoices(studentCourseId), [studentCourseId, refreshKey, own])
  if (!invoices?.length) return null

  async function cancel() {
    setBusy(true)
    try {
      await cancelGstInvoice(cancelling!.id, reason)
      addToast({ title: `${cancelling!.invoice_number} cancelled`, variant: 'success' })
      setCancelling(null)
      setReason('')
      setOwn((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not cancel the bill', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="GST bills" />
      <CardContent className="divide-y divide-border">
        {invoices.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
            <div>
              <p className="text-sm font-medium text-fg">{g.invoice_number}</p>
              <p className="text-xs text-fg-muted">
                {formatDate(g.invoice_date)} · {formatCurrency(g.total)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {g.cancelled_at && <Badge tone="danger">CANCELLED</Badge>}
              <Button size="sm" variant="secondary" onClick={() => saveHtml(buildGstInvoiceHtml(g), `${g.invoice_number.replace(/\//g, '-')}.html`)}>
                <Download className="size-3.5" /> Download
              </Button>
              {!g.cancelled_at && (role === 'admin' || role === 'super_admin') && (
                <Button size="sm" variant="ghost" onClick={() => setCancelling(g)}>
                  Cancel bill
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
      <Modal
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        title="Cancel GST bill"
        subtitle={cancelling?.invoice_number}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelling(null)}>Keep it</Button>
            <Button variant="danger" disabled={!reason.trim()} loading={busy} onClick={cancel}>Cancel the bill</Button>
          </>
        }
      >
        <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </Card>
  )
}
