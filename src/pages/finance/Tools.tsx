import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { Avatar } from '@/components/ui/Avatar'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ToolsTimeBadge } from '@/components/domain/ToolsTimeBadge'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listToolsStatus, requestTools, type ToolsStatus, type ToolsStatusRow } from '@/services/finance/financeService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

const TABS: { value: ToolsStatus; label: string }[] = [
  { value: 'eligible', label: 'Eligible' },
  { value: 'requested', label: 'Requested' },
  { value: 'provided', label: 'Provided' },
]

export function FinanceTools() {
  const addToast = useUiStore((s) => s.addToast)
  const [tab, setTab] = useState<ToolsStatus>('eligible')
  const [refreshKey, setRefreshKey] = useState(0)
  const [confirmRow, setConfirmRow] = useState<ToolsStatusRow | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const { data: rows, loading } = useAsync(() => (isSupabaseConfigured ? listToolsStatus(tab) : Promise.resolve([])), [tab, refreshKey])

  async function handleConfirmRequest() {
    if (!confirmRow) return
    setSubmitting(true)
    try {
      await requestTools(confirmRow.studentCourseId)
      addToast({ title: 'Tools requested', description: `${confirmRow.studentName} is now REQUESTED -- Tools Department has been notified.`, variant: 'success' })
      setConfirmRow(null)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not request tools', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Header title="Tools Entitlement" subtitle="Confirm eligibility and request tools -- Tools Department fulfills the request" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Sparkles} title="Requires Supabase" description="Tools entitlement needs a real backend connection." />
        ) : (
          <>
            <Tabs value={tab} onChange={(v) => setTab(v as ToolsStatus)} options={TABS} />

            <Card>
              <CardContent className="divide-y divide-border">
                {loading ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Skeleton key={i} className="h-16 w-full" />
                    ))}
                  </div>
                ) : (rows ?? []).length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title={tab === 'eligible' ? 'No students eligible yet' : tab === 'requested' ? 'No pending requests' : 'No tools provided yet'}
                    description={tab === 'eligible' ? 'Students appear here once their paid amount crosses the tools threshold.' : undefined}
                  />
                ) : (
                  (rows ?? []).map((r) => (
                    <div key={r.studentCourseId} className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0">
                      <Avatar name={r.studentName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-medium text-fg">{r.studentName}</p>
                          <ToolsTimeBadge status={r.status} compact />
                        </div>
                        <p className="truncate text-xs text-fg-muted">
                          {r.associateName ?? 'Unassigned'} · {formatCurrency(r.amountPaid, { compact: true })} / {formatCurrency(r.courseFee, { compact: true })}
                          {r.status === 'provided' && r.providedAt
                            ? ` · Provided ${formatDate(r.providedAt)}`
                            : r.status === 'requested' && r.requestedAt
                              ? ` · Requested ${formatDate(r.requestedAt)}`
                              : r.eligibleAt
                                ? ` · Eligible ${formatDate(r.eligibleAt)}`
                                : ''}
                        </p>
                      </div>
                      {r.status === 'eligible' && (
                        <Button size="sm" onClick={() => setConfirmRow(r)}>
                          Request Tools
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
        title="Request Tools"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRow(null)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmRequest} loading={submitting}>
              Confirm Request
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
              <span className="text-fg-muted">Paid</span>
              <span className="font-medium text-success-strong">{formatCurrency(confirmRow.amountPaid)}</span>
            </div>
            <p className="pt-2 text-xs text-fg-subtle">Tools eligibility confirmed. Tools Department will be notified to fulfill this request.</p>
          </div>
        )}
      </Modal>
    </>
  )
}
