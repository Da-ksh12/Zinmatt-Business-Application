import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatCurrency } from '@/lib/utils'
import { getCommissionStatement } from '@/services/reports/reportService'
import { payCommissionBulk, PAYOUT_METHODS, type PayoutMethod } from '@/services/operations/operationsService'

interface Entry {
  on: boolean
  amount: string
  reference: string
}

/** Several associates paid in one entry. All are recorded or none. */
export function BulkPayoutModal({ open, onClose, onDone, preselected }: { open: boolean; onClose: () => void; onDone?: () => void; preselected?: string[] }) {
  const addToast = useUiStore((s) => s.addToast)
  const [entries, setEntries] = useState<Record<string, Entry>>({})
  const [method, setMethod] = useState<PayoutMethod>('bank_transfer')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const { data: statement, loading } = useAsync(() => (open ? getCommissionStatement({}) : Promise.resolve(null)), [open, refresh])
  const due = (statement?.rows ?? []).filter((r) => r.pending > 0)
  const entry = (id: string, pending: number): Entry => entries[id] ?? { on: Boolean(preselected?.includes(id)), amount: String(pending), reference: '' }
  const set = (id: string, pending: number, change: Partial<Entry>) => setEntries((all) => ({ ...all, [id]: { ...entry(id, pending), ...change } }))

  const chosen = due.filter((r) => entry(r.associateId, r.pending).on)
  const gross = chosen.reduce((s, r) => s + (Number(entry(r.associateId, r.pending).amount) || 0), 0)
  // Each associate's own rate, as the statement reports it.
  const tds = chosen.reduce((s, r) => s + Math.round((Number(entry(r.associateId, r.pending).amount) || 0) * r.tdsRate) / 100, 0)
  const invalid = chosen.some((r) => {
    const value = Number(entry(r.associateId, r.pending).amount)
    return !(value > 0) || value > r.pending
  })

  function close() {
    setEntries({})
    onClose()
  }

  async function pay() {
    setBusy(true)
    try {
      const result = await payCommissionBulk(
        chosen.map((r) => {
          const e = entry(r.associateId, r.pending)
          return { associate_id: r.associateId, amount: Number(e.amount), reference: e.reference || undefined }
        }),
        method,
      )
      addToast({ title: `${result.payouts.length} payouts recorded`, description: 'Their slips are under Payouts and slips.', variant: 'success' })
      close()
      setRefresh((k) => k + 1)
      onDone?.()
    } catch (err) {
      addToast({ title: 'Nothing was recorded', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Pay several associates"
      subtitle="Tick who was paid and check the amounts"
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button onClick={pay} loading={busy} disabled={chosen.length === 0 || invalid}>
            Record {chosen.length || ''} payout{chosen.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)} options={PAYOUT_METHODS} />
        {loading && !statement ? (
          <p className="text-sm text-fg-muted">Loading…</p>
        ) : due.length === 0 ? (
          <p className="text-sm text-fg-muted">No commission is pending for anyone.</p>
        ) : (
          <>
            <label className="flex items-center gap-2 text-sm font-medium text-fg">
              <input
                type="checkbox"
                checked={chosen.length === due.length}
                onChange={(e) => setEntries(Object.fromEntries(due.map((r) => [r.associateId, { ...entry(r.associateId, r.pending), on: e.target.checked }])))}
                className="size-4 rounded border-border-strong"
              />
              Select all ({due.length})
            </label>
            <div className="divide-y divide-border rounded-xl border border-border">
              {due.map((r) => {
                const e = entry(r.associateId, r.pending)
                return (
                  <div key={r.associateId} className="space-y-2 p-3">
                    <label className="flex items-start gap-2.5">
                      <input type="checkbox" checked={e.on} onChange={(ev) => set(r.associateId, r.pending, { on: ev.target.checked })} className="mt-1 size-4 rounded border-border-strong" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">{r.name}</span>
                        <span className="block text-xs text-fg-muted">
                          Pending {formatCurrency(r.pending)} · TDS {r.tdsRate}% · {r.accountNumber ? `A/c ····${r.accountNumber.slice(-4)}` : r.upiId ? `UPI ${r.upiId}` : 'no bank details'}
                        </span>
                      </span>
                    </label>
                    {e.on && (
                      <div className="grid grid-cols-2 gap-2 pl-6">
                        <input aria-label={`Amount for ${r.name}`} type="number" step="0.01" value={e.amount} onChange={(ev) => set(r.associateId, r.pending, { amount: ev.target.value })} className="h-9 rounded-[10px] border border-border bg-surface px-3 text-sm text-fg" />
                        <input aria-label={`Reference for ${r.name}`} placeholder="Reference" value={e.reference} onChange={(ev) => set(r.associateId, r.pending, { reference: ev.target.value })} className="h-9 rounded-[10px] border border-border bg-surface px-3 text-sm text-fg" />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
        {chosen.length > 0 && (
          <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm text-fg">
            <p className="flex justify-between"><span>Commission</span><span>{formatCurrency(gross)}</span></p>
            <p className="flex justify-between text-fg-muted"><span>Less TDS</span><span>{formatCurrency(tds)}</span></p>
            <p className="flex justify-between font-semibold"><span>To send</span><span>{formatCurrency(gross - tds)}</span></p>
          </div>
        )}
      </div>
    </Modal>
  )
}
