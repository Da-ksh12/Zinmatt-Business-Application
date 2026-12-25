import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Button } from '@/components/ui/Button'
import { CreateAssociateModal } from '@/components/domain/CreateAssociateModal'
import { AssociatesList } from '@/components/domain/list/AssociatesList'
import { canSeeHierarchyFilters } from '@/components/domain/list/usePagedList'
import { useCan } from '@/hooks/useCan'
import { useOrgRole } from '@/hooks/useOrgRole'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

/** /admin/associates -- the directory, opening straight onto every associate
 * in the caller's scope. Commission columns appear only for roles whose
 * access actually includes commission (admin); a franchise owner sees the
 * roster and collections without a commission column. */
export function AdminAssociates() {
  const can = useCan()
  const orgRole = useOrgRole()
  const [createOpen, setCreateOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const showCommission = orgRole === 'admin' || orgRole === 'super_admin'

  return (
    <>
      <Header
        title="Associates"
        actions={
          isSupabaseConfigured && can.createAssociate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <UserPlus className="size-4" /> Create Associate
            </Button>
          ) : undefined
        }
      />
      <PageContainer className="space-y-5">
        {isSupabaseConfigured && (
          <AssociatesList key={refreshKey} showCommission={showCommission} showHierarchy={canSeeHierarchyFilters(orgRole)} rowBasePath="/admin" />
        )}
      </PageContainer>

      <CreateAssociateModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => setRefreshKey((k) => k + 1)} />
    </>
  )
}
