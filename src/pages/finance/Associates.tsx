import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'
import { Users } from 'lucide-react'
import { AssociatesList } from '@/components/domain/list/AssociatesList'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

/** Finance's associate directory with the financial columns (revenue,
 * commission generated/transferred/pending). Click an associate for the
 * Students -> Payments -> Commission drill-down. */
export function FinanceAssociates() {
  return (
    <>
      <Header title="Associates" subtitle="Every associate you work with, with their financial position" />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Users} title="Requires Supabase" description="Associates need a real backend connection." />
        ) : (
          <AssociatesList showCommission showHierarchy rowBasePath="/finance" />
        )}
      </PageContainer>
    </>
  )
}
