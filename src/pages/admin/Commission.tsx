import { ReadyToTransfer } from '@/components/domain/ReadyToTransfer'
import { CommissionPeriods } from '@/components/domain/CommissionPeriods'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Percent } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CommissionAssociateList } from '@/components/domain/list/CommissionAssociateList'
import { TransferCommissionModal } from '@/components/domain/TransferCommissionModal'
import { BulkPayoutModal } from '@/components/domain/BulkPayoutModal'
import { CommissionRecords } from '@/components/domain/CommissionRecords'
import { ProductCommission } from '@/components/domain/ProductCommission'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

/** Admin commission, Level 1: how much commission each associate has
 * generated across the organization. Open an associate for their students.
 * The org-wide rate lives one click away under "Commission rate". */
export function AdminCommissionPage() {
  const navigate = useNavigate()
  const [transferOpen, setTransferOpen] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [paid, setPaid] = useState(0)
  return (
    <>
      <Header
        title="Commission"
        subtitle="How much commission each associate has generated -- open an associate to see their students"
        actions={
          <Button variant="secondary" onClick={() => navigate('/admin/commission/rate')}>
            Commission rate
          </Button>
        }
      />
      <PageContainer className="space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Percent} title="Requires Supabase" description="Commission needs a real backend connection." />
        ) : (
          <>
            <ProductCommission refreshKey={paid} />
            <CommissionAssociateList
              key={paid}
              rowBasePath="/admin"
              headerAction={
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setTransferOpen(true)}>Transfer commission</Button>
                  <Button variant="secondary" onClick={() => setBulkOpen(true)}>Pay several</Button>
                </div>
              }
            />
            <ReadyToTransfer key={`ready-${paid}`} onPaid={() => setPaid((k) => k + 1)} />
            <CommissionPeriods key={`periods-${paid}`} />
            <CommissionRecords refreshKey={paid} />
          </>
        )}
      </PageContainer>
      <TransferCommissionModal open={transferOpen} onClose={() => setTransferOpen(false)} onDone={() => setPaid((k) => k + 1)} />
      <BulkPayoutModal open={bulkOpen} onClose={() => setBulkOpen(false)} onDone={() => setPaid((k) => k + 1)} />
    </>
  )
}
