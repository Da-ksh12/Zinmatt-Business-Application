import { CashfreeButton } from '@/components/domain/CashfreeLinkModal'
import { useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'
import { PaymentLedgerList } from '@/components/domain/list/PaymentLedgerList'
import { NewPaymentsCard } from '@/components/domain/NewPaymentsCard'
import { UnrecordedRazorpayFinder } from '@/components/domain/UnrecordedRazorpayFinder'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useBasePath } from '@/hooks/useBasePath'

/** Admin payments: every payment in the org, newest first on open, with the
 * Main Franchise -> Sub Franchise -> Associate -> Student drill-down
 * narrowing the list server-side. */
export function AdminPaymentsPage() {
  const basePath = useBasePath()
  // Separate keys: an incoming payment refreshes the card without resetting
  // the filters on the list below; linking one reloads both.
  const [incoming, setIncoming] = useState(0)
  const [linked, setLinked] = useState(0)
  const [associateId, setAssociateId] = useState(() => new URLSearchParams(window.location.search).get('associate') ?? '')
  usePaymentRealtime(() => setIncoming((k) => k + 1), null)
  return (
    <>
      <Header title="Payments" subtitle="Every payment across your authorized hierarchy" actions={<CashfreeButton />} />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={ReceiptText} title="Requires Supabase" description="Payments need a real backend connection." />
        ) : (
          <>
            <UnrecordedRazorpayFinder onRecorded={() => { setAssociateId(''); setLinked((k) => k + 1) }} />
            <NewPaymentsCard associateScope={associateId || undefined} refreshKey={incoming + linked} onChanged={() => { setAssociateId(''); setLinked((k) => k + 1) }} />
            <PaymentLedgerList key={linked} showHierarchy rowBasePath={basePath} onAssociateChange={setAssociateId} />
          </>
        )}
      </PageContainer>
    </>
  )
}
