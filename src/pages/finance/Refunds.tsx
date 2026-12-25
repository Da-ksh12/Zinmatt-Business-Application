import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Undo2 } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { FilterChip } from '@/components/ui/FilterChip'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { RefundRequests } from '@/components/domain/RefundRequests'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import type { RefundStatusValue } from '@/services/lists/listService'

const TABS: { value: Exclude<RefundStatusValue, 'none'>; label: string }[] = [
  { value: 'refunded', label: 'Fully refunded' },
  { value: 'partially_refunded', label: 'Partially refunded' },
]

/** Refunds list-first: every refunded payment, opening straight onto the
 * records. "Mark refund" is the one action that needs a student picked, so
 * it lives on its own route. */
export function FinanceRefunds() {
  const navigate = useNavigate()
  const [tab, setTab] = useState<Exclude<RefundStatusValue, 'none'>>('refunded')
  return (
    <>
      <Header
        title="Refunds"
        subtitle="Refunded payments first -- every refund is an added record; original payments are never changed"
        actions={
          <Button onClick={() => navigate('/finance/refunds/new')}>
            <Undo2 className="size-4" /> New refund request
          </Button>
        }
      />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Undo2} title="Requires Supabase" description="Refunds need a real backend connection." />
        ) : (
          <>
            <RefundRequests />
            <div className="flex gap-2 overflow-x-auto pb-1">
              {TABS.map((t) => (
                <FilterChip key={t.value} active={tab === t.value} onClick={() => setTab(t.value)}>
                  {t.label}
                </FilterChip>
              ))}
            </div>
            <PaymentLedgerList key={tab} fixed={{ refundStatus: tab }} showHierarchy={false} showSourceFilter={false} showRefundFilter={false} rowBasePath="/finance" />
          </>
        )}
      </PageContainer>
    </>
  )
}
