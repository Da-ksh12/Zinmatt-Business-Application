import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Tabs } from '@/components/ui/Tabs'
import { Avatar } from '@/components/ui/Avatar'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listToolsStatus, markToolsProvided, type ToolsStatus, type ToolsStatusRow } from '@/services/finance/financeService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

export function ToolsDepartmentRequests() {
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState<ToolsStatus>('requested')
  const [refreshKey, setRefreshKey] = useState(0)
  const [confirmRow, setConfirmRow] = useState<ToolsStatusRow | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [items, setItems] = useState('')
  const [serial, setSerial] = useState('')

  const { data: rows, loading } = useAsync(() => (isSupabaseConfigured ? listToolsStatus(tab) : Promise.resolve([])), [tab, refreshKey])

  async function handleConfirmProvided() {
    if (!confirmRow) return
    setSubmitting(true)
    try {
      await markToolsProvided(confirmRow.studentCourseId, items, serial)
      addToast({ title: 'Tools issued', description: `Recorded for ${confirmRow.studentName}.`, variant: 'success' })
      setConfirmRow(null)
      setItems('')
      setSerial('')
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not mark tools provided', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Header title="Tool Requests" subtitle="Requests confirmed by Finance, waiting on fulfillment" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Sparkles} title="Requires Supabase" description="Tool requests need a real backend connection." />
        ) : (
          <>
            <Tabs
              value={tab}
              onChange={(v) => setTab(v as ToolsStatus)}
              options={[
                { value: 'requested', label: 'Requested' },
                { value: 'provided', label: 'Provided' },
              ]}
            />

            <Card>
              <CardContent className="divide-y divide-border">
                {loading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-20 w-full" />
                    ))}
                  </div>
                ) : (rows ?? []).length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title={tab === 'requested' ? 'No pending requests' : 'Nothing provided yet'}
                    description={tab === 'requested' ? 'Requests appear here the moment Finance confirms one.' : 'Fulfilled requests will show up here.'}
                  />
                ) : (
                  (rows ?? []).map((r) => (
                    <div key={r.studentCourseId} className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                      <Avatar name={r.studentName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-medium text-fg">{r.studentName}</p>
                          <Badge tone={r.status === 'provided' ? 'success' : 'warning'}>
                            {r.status === 'provided' ? 'PROVIDED' : 'REQUESTED'}
                          </Badge>
                        </div>
                        <p className="truncate text-xs text-fg-muted">
                          {r.studentPhone ?? '—'} · {r.associateName ?? 'Unassigned'} · {formatCurrency(r.amountPaid, { compact: true })} / {formatCurrency(r.courseFee, { compact: true })}
                        </p>
                        {r.issuedItems && <p className="truncate text-xs text-fg">{r.issuedItems}{r.issueReference ? ` · ${r.issueReference}` : ''}</p>}
                        <p className="truncate text-xs text-fg-subtle">
                          {r.status === 'provided' && r.providedAt
                            ? `Provided ${formatDate(r.providedAt, { withTime: true })}`
                            : r.requestedAt
                              ? `Requested ${formatDate(r.requestedAt, { withTime: true })}`
                              : ''}
                        </p>
                      </div>
                      {r.status === 'requested' && (
                        <Button size="sm" onClick={() => setConfirmRow(r)} className="shrink-0">
                          Issue tools
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </>
        )}
      </PageContainer>

      <Modal
        open={Boolean(confirmRow)}
        onClose={() => setConfirmRow(null)}
        title="Issue tools"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRow(null)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmProvided} loading={submitting} disabled={!items.trim()}>
              Issue
            </Button>
          </>
        }
      >
        {confirmRow && (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-fg-muted">Student</span>
              <span className="font-medium text-fg">{confirmRow.studentName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Associate</span>
              <span className="font-medium text-fg">{confirmRow.associateName ?? 'Unassigned'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-fg-muted">Amount Paid</span>
              <span className="font-medium text-fg">{formatCurrency(confirmRow.amountPaid)}</span>
            </div>
            <div className="space-y-3 pt-2">
              <Input label="What is being given" placeholder="Laptop bag, course kit…" value={items} onChange={(e) => setItems(e.target.value)} />
              <Input label="Serial / reference (optional)" value={serial} onChange={(e) => setSerial(e.target.value)} />
            </div>
            <p className="pt-2 text-xs text-fg-subtle">This records the issue and notifies Finance. It cannot be undone.</p>
          </div>
        )}
      </Modal>
    </>
  )
}
