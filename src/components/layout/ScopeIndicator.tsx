import { Building2, Globe, Network } from 'lucide-react'
import { useAsync } from '@/hooks/useAsync'
import { useOrgScope } from '@/hooks/useOrgScope'
import { getMainFranchiseDetail, getSubFranchiseDetail } from '@/services/admin/orgUnitService'
import { cn } from '@/lib/utils'

/** Makes the current data scope obvious wherever the admin shell renders:
 * "Global Organization" for admin/super_admin, or the franchise/
 * sub-franchise's own name once its own org_unit_id resolves. Never shown
 * for an associate (they have nothing to drill into). */
export function ScopeIndicator({ className }: { className?: string }) {
  const scope = useOrgScope()

  const { data: unitName } = useAsync(async () => {
    if (!scope.orgUnitId) return null
    if (scope.isMainFranchise) return (await getMainFranchiseDetail(scope.orgUnitId))?.name ?? null
    if (scope.isSubFranchise) return (await getSubFranchiseDetail(scope.orgUnitId))?.name ?? null
    return null
  }, [scope.orgUnitId, scope.isMainFranchise, scope.isSubFranchise])

  if (scope.role === 'associate') return null

  const Icon = scope.isAdmin ? Globe : scope.isMainFranchise ? Building2 : Network
  const label = scope.isAdmin ? 'Global Organization' : unitName ? `${scope.scopeLabel}: ${unitName}` : scope.scopeLabel

  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1.5 text-xs font-medium text-fg-muted', className)}>
      <Icon className="size-3.5" />
      {label}
    </span>
  )
}
