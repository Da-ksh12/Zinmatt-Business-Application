import { useAuthStore } from '@/store/authStore'
import { EmptyState } from '@/components/ui/EmptyState'
import { Percent } from 'lucide-react'
import { CommissionAssociateView } from '@/pages/commission/CommissionAssociateView'
import { isSupabaseConfigured } from '@/lib/supabaseClient'

/** Associate commission: the associate's own view, student by student. The
 * associate has no list of other associates, so this is Level 2 for self. */
export function AssociateCommissionPage() {
  const selfId = useAuthStore((s) => s.currentAssociateId)
  if (!isSupabaseConfigured) {
    return <EmptyState icon={Percent} title="Requires Supabase" description="Commission needs a real backend connection." />
  }
  return <CommissionAssociateView associateId={selfId} showBack={false} />
}
