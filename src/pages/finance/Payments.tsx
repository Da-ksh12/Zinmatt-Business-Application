import { CashfreeButton } from '@/components/domain/CashfreeLinkModal'
import { useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { UnrecordedRazorpayFinder } from '@/components/domain/UnrecordedRazorpayFinder'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

/** Finance's payment list -- every payment (Razorpay, manual, finance
 * manual) with its student, associate, hierarchy, refund state and who
 * recorded it. Opens already showing the records; no search required. */
export function FinancePaymentsPage() {
  const [added, setAdded] = useState(0)
  return (
    <>
      <Header title="Payments" subtitle="All payments, newest first -- search and filter to narrow" actions={<CashfreeButton />} />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={ReceiptText} title="Requires Supabase" description="Payments need a real backend connection." />
        ) : (
          <>
            <UnrecordedRazorpayFinder onRecorded={() => setAdded((k) => k + 1)} />
            <PaymentLedgerList key={added} showHierarchy rowBasePath="/finance" />
          </>
        )}
      </PageContainer>
    </>
  )
}
