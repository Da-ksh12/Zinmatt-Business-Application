import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { getCommissionSummary } from '@/services/finance/financeService'
import { getTdsPercent, payCommission, PAYOUT_METHODS, tdsRateFor, type PayoutMethod } from '@/services/operations/operationsService'
import { downloadSlip } from '@/components/domain/CommissionRecords'
import { getBankDetails } from '@/services/reports/reportService'
import { formatCurrency } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

/** Record a commission payout (finance and admin): shows what is pending and
 * where to send it, then writes it to the ledger. */
export function TransferCommissionModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone?: () => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [associateId, setAssociateId] = useState('')
  const [amount, setAmount] = useState('')
  // Once the person has typed an amount, loading figures must never replace it.
  const [typed, setTyped] = useState(false)
  const [reference, setReference] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [method, setMethod] = useState<PayoutMethod>('bank_transfer')
  const { data: standardRate } = useAsync(getTdsPercent, [open])
  // The associate's own rate if an admin set one, otherwise the standard rate.
  const { data: ownRate } = useAsync(() => (associateId ? tdsRateFor(associateId) : Promise.resolve(null)), [associateId, open])
  const tdsRate = ownRate ?? standardRate

  const { data: roster } = useAsync(() => (open ? getAssociateRoster() : Promise.resolve([])), [open])
  const selected = (roster ?? []).find((a) => a.associateId === associateId)
  const { data: summary } = useAsync(() => (associateId ? getCommissionSummary(associateId) : Promise.resolve(null)), [associateId, refresh])
  const { data: bank } = useAsync(() => (associateId ? getBankDetails(associateId) : Promise.resolve(null)), [associateId, refresh])

  // Starts at everything pending; change it to pay part.
  useEffect(() => {
    if (!typed && summary && summary.associateId === associateId) setAmount(summary.pending > 0 ? String(summary.pending) : '')
  }, [summary, associateId, typed])

  function close() {
    onClose()
    setAssociateId('')
    setAmount('')
    setTyped(false)
    setReference('')
  }

  async function handleTransfer() {
    if (!selected || !summary) return
    const amountNum = Number(amount)
    if (!amountNum || amountNum <= 0) {
      addToast({ title: 'Enter a valid amount', variant: 'danger' })
      return
    }
    if (amountNum > summary.pending) {
      addToast({ title: 'Amount exceeds pending commission', description: `Only ${formatCurrency(summary.pending)} is pending for ${selected.name}.`, variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const paid = await payCommission(selected.associateId, amountNum, reference, method)
      addToast({ title: `Commission paid · slip ${paid.slip_number}`, description: `${formatCurrency(paid.net_amount)} to ${selected.name} after TDS ${formatCurrency(paid.tds_amount)}.`, variant: 'success' })
      close()
      // The payment is recorded; a failed download must not suggest otherwise.
      await downloadSlip(paid.payout_id).catch(() => addToast({ title: 'Slip not downloaded', description: 'It is under Payouts and slips.', variant: 'danger' }))
      setRefresh((k) => k + 1)
      onDone?.()
    } catch (err) {
      addToast({ title: 'Could not transfer commission', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  const tds = Math.round(Math.max(Number(amount) || 0, 0) * (tdsRate ?? 2)) / 100

  return (
    <Modal
      open={open}
      onClose={close}
      title="Transfer commission"
      subtitle="Record a payout -- partial or full"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button onClick={handleTransfer} loading={submitting} disabled={!summary || summary.pending <= 0}>
            Record payment
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Select
          label="Associate"
          value={associateId}
          onChange={(e) => {
            setAssociateId(e.target.value)
            setTyped(false)
            setAmount('')
          }}
          options={[{ value: '', label: 'Select an associate' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]}
        />
        {summary && selected && (
          <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
            <div className="flex justify-between text-fg-muted">
              <span>Pending for {selected.name}</span>
              <span className="font-semibold text-warning-strong">{formatCurrency(summary.pending)}</span>
            </div>
            <div className="mt-2 border-t border-border pt-2 text-fg">
              {bank?.accountNumber ? (
                <>
                  <p className="font-medium">{bank.accountHolder}</p>
                  <p className="text-fg-muted">
                    {bank.bankName ?? 'Bank'} · A/c {bank.accountNumber} · IFSC {bank.ifsc}
                  </p>
                </>
              ) : null}
              {bank?.upiId ? <p className="text-fg-muted">UPI {bank.upiId}</p> : null}
              {!bank?.accountNumber && !bank?.upiId ? <p className="text-danger-strong">No bank details saved for this associate.</p> : null}
              {bank?.pan ? <p className="text-fg-muted">PAN {bank.pan}</p> : null}
            </div>
          </div>
        )}
        <Input label="Commission amount (₹)" type="number" step="0.01" placeholder="0" value={amount} onChange={(e) => { setTyped(true); setAmount(e.target.value) }} />
        {tds > 0 && (
          <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm text-fg">
            <p className="flex justify-between text-fg-muted"><span>Less TDS {tdsRate ?? 2}%</span><span>{formatCurrency(tds)}</span></p>
            <p className="flex justify-between font-semibold"><span>To send to the associate</span><span>{formatCurrency(Math.round((Number(amount) - tds) * 100) / 100)}</span></p>
          </div>
        )}
        <Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)} options={PAYOUT_METHODS} />
        <Textarea label="Reference / remark (optional)" placeholder="UTR / bank ref…" value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
    </Modal>
  )
}
