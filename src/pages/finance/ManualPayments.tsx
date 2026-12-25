import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, ReceiptText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { FilterChip } from '@/components/ui/FilterChip'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

const TABS = [
  { value: 'all', label: 'All manual' },
  { value: 'pending', label: 'Pending enrollment' },
  { value: 'enrolled', label: 'Enrolled' },
] as const

/** Manual payments list: every payment Finance or an associate recorded by
 * hand, opening straight onto the list. "Student details pending" means the
 * payment is attributed to the associate but has no enrollment yet -- the
 * associate completes it from their own panel. */
export function FinanceManualPayments() {
  const [tab, setTab] = useState<(typeof TABS)[number]['value']>('all')
  return (
    <>
      <Header
        title="Manual Payments"
        subtitle="Payments recorded by hand -- no student search needed to record one"
        actions={
          <Link to="/finance/manual-payments/new">
            <Button>
              <Plus className="size-4" /> Add Manual Payment
            </Button>
          </Link>
        }
      />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={ReceiptText} title="Requires Supabase" description="Manual payments need a real backend connection." />
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {TABS.map((t) => (
                <FilterChip key={t.value} active={tab === t.value} onClick={() => setTab(t.value)}>
                  {t.label}
                </FilterChip>
              ))}
            </div>
            <PaymentLedgerList
              key={tab}
              fixed={{ source: 'manual', studentDetailsPending: tab === 'pending' ? true : tab === 'enrolled' ? false : undefined }}
              showHierarchy={false}
              showSourceFilter={false}
              showRefundFilter
              rowBasePath="/finance"
            />
          </>
        )}
      </PageContainer>
    </>
  )
}
