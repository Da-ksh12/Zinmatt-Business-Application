import { CalendarClock, CheckCircle2, ListChecks, Sparkles } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Metric } from '@/components/ui/Metric'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getToolsDepartmentDashboardSummary } from '@/services/finance/financeService'

export function ToolsDepartmentDashboard() {
  const { data: summary, loading } = useAsync(() => (isSupabaseConfigured ? getToolsDepartmentDashboardSummary() : Promise.resolve(null)), [])

  return (
    <>
      <Header title="Tools Department" subtitle="Fulfill tool requests once Finance has confirmed eligibility" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Sparkles} title="Requires Supabase" description="The dashboard needs a real backend connection." />
        ) : loading || !summary ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-[110px] rounded-2xl" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <Metric label="Pending Requests" value={String(summary.pendingRequests)} icon={ListChecks} tone="warning" />
            <Metric label="Today's Requests" value={String(summary.requestsToday)} icon={CalendarClock} tone="primary" />
            <Metric label="Provided Today" value={String(summary.providedToday)} icon={CheckCircle2} tone="success" />
            <Metric label="Total Requested" value={String(summary.totalRequested)} icon={Sparkles} tone="info" />
            <Metric label="Total Provided" value={String(summary.totalProvided)} icon={CheckCircle2} tone="success" />
          </div>
        )}
      </PageContainer>
    </>
  )
}
