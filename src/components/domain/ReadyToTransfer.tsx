import { useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { BulkPayoutModal } from '@/components/domain/BulkPayoutModal'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { errorMessage } from '@/lib/errors'
import { formatCurrency } from '@/lib/utils'
import { getCommissionStatement } from '@/services/reports/reportService'

/** The checklist of associates who have commission waiting to be sent, with
 * the TDS taken off and the amount to transfer. */
export function ReadyToTransfer({ onPaid }: { onPaid?: () => void }) {
  const [refresh, setRefresh] = useState(0)
  const [ticked, setTicked] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  usePaymentRealtime(() => setRefresh((k) => k + 1), null)
  const { data, loading, error } = useAsync(() => getCommissionStatement({}), [refresh])
  const due = (data?.rows ?? []).filter((r) => r.pending > 0)
  const net = (pending: number, rate: number) => Math.round((pending - Math.round(pending * rate) / 100) * 100) / 100
  const chosen = due.filter((r) => ticked.includes(r.associateId))

  return (
    <Card>
      <CardHeader
        title="Ready to transfer"
        subtitle="Associates with commission waiting. Tick them, then record the transfer"
        action={
          <Button size="sm" disabled={chosen.length === 0} onClick={() => setOpen(true)}>
            Transfer selected{chosen.length ? ` (${chosen.length})` : ''}
          </Button>
        }
      />
      <CardContent>
        {loading && !data ? (
          <Skeleton className="h-16 w-full" />
        ) : error && !data ? (
          <p className="text-sm text-danger-strong">Could not load: {errorMessage(error)}</p>
        ) : due.length === 0 ? (
          <p className="text-sm text-fg-muted">No commission is waiting to be transferred.</p>
        ) : (
          <div className="divide-y divide-border">
            <label className="flex items-center gap-3 pb-2 text-sm text-fg-muted">
              <input type="checkbox" className="size-4" checked={chosen.length === due.length} onChange={(e) => setTicked(e.target.checked ? due.map((r) => r.associateId) : [])} />
              Select all ({due.length})
            </label>
            {due.map((r) => (
              <label key={r.associateId} className="flex cursor-pointer items-center gap-3 py-2.5">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={ticked.includes(r.associateId)}
                  onChange={(e) => setTicked((t) => (e.target.checked ? [...t, r.associateId] : t.filter((id) => id !== r.associateId)))}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-fg">{r.name}</span>
                  <span className="block text-xs text-fg-muted">
                    Pending {formatCurrency(r.pending)} · TDS {r.tdsRate}%
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-sm font-semibold text-fg">{formatCurrency(net(r.pending, r.tdsRate))}</span>
                  <span className="block text-xs text-fg-subtle">net payable</span>
                </span>
              </label>
            ))}
          </div>
        )}
      </CardContent>
      <BulkPayoutModal
        open={open}
        preselected={ticked}
        onClose={() => setOpen(false)}
        onDone={() => {
          setTicked([])
          setRefresh((k) => k + 1)
          onPaid?.()
        }}
      />
    </Card>
  )
}
