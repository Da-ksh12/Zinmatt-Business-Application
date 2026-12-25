import { useState } from 'react'
import { AlertCircle, IndianRupee, Landmark, Percent, ReceiptText, Sparkles, Undo2, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Metric } from '@/components/ui/Metric'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { formatCurrency } from '@/lib/utils'
import { getFinanceDashboardSummary } from '@/services/finance/financeService'

export function FinanceDashboard() {
  const [refreshKey, setRefreshKey] = useState(0)
  usePaymentRealtime(() => setRefreshKey((k) => k + 1), null)
  const { data: summary, loading } = useAsync(() => (isSupabaseConfigured ? getFinanceDashboardSummary() : Promise.resolve(null)), [refreshKey])

  return (
    <>
      <Header title="Finance Dashboard" subtitle="Command center for payments, refunds, commission, and tools" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Wallet} title="Requires Supabase" description="The finance dashboard needs a real backend connection." />
        ) : loading || !summary ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-[110px] rounded-2xl" />
            ))}
          </div>
        ) : (
          <>
            <section className="space-y-2.5">
              <p className="px-1 text-[15px] font-semibold text-fg">Collections</p>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <Metric label="Total Collected" value={formatCurrency(summary.totalCollected)} icon={IndianRupee} tone="success" />
                <Metric label="Collected Today" value={formatCurrency(summary.collectedToday)} icon={Wallet} tone="primary" />
                <Metric label="Outstanding" value={formatCurrency(summary.outstanding)} icon={Landmark} tone="warning" />
                <Metric label="Pending Collections" value={formatCurrency(summary.pendingCollections)} icon={ReceiptText} tone="info" />
              </div>
            </section>

            <section className="space-y-2.5">
              <p className="px-1 text-[15px] font-semibold text-fg">Refunds &amp; Commission</p>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <Metric label="Total Refunds" value={formatCurrency(summary.totalRefunds)} icon={Undo2} tone="danger" />
                <Metric label="Pending Refunds" value={formatCurrency(summary.pendingRefunds)} icon={AlertCircle} tone="warning" />
                <Metric label="Commission Pending" value={formatCurrency(summary.commissionPending)} icon={Percent} tone="warning" />
                <Metric label="Commission Transferred" value={formatCurrency(summary.commissionTransferred)} icon={Percent} tone="success" />
              </div>
            </section>

            <section className="space-y-2.5">
              <p className="px-1 text-[15px] font-semibold text-fg">Tools Entitlement</p>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
                <Metric label="Eligible for Tools" value={String(summary.studentsToolsEligible)} icon={Sparkles} tone="success" />
                <Metric label="Tools Provided" value={String(summary.studentsToolsProvided)} icon={Sparkles} tone="primary" />
              </div>
            </section>
          </>
        )}
      </PageContainer>
    </>
  )
}
