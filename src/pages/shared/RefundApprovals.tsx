import { Undo2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { useBasePath } from '@/hooks/useBasePath'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { EmptyState } from '@/components/ui/EmptyState'
import { RefundRequests } from '@/components/domain/RefundRequests'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

export function RefundApprovalsPage() {
  const navigate = useNavigate()
  const basePath = useBasePath()
  return (
    <>
      <Header
        title="Refunds"
        subtitle="The associate approves, then an admin, then finance transfers the money"
        actions={
          <Button onClick={() => navigate(`${basePath}/refunds/new`)}>
            <Undo2 className="size-4" /> New refund request
          </Button>
        }
      />
      <PageContainer className="space-y-5">
        {isSupabaseConfigured ? <RefundRequests /> : <EmptyState icon={Undo2} title="Requires Supabase" description="Refunds need a real backend connection." />}
      </PageContainer>
    </>
  )
}
