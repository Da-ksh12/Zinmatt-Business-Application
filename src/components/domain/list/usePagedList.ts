import { useState } from 'react'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useAsync } from '@/hooks/useAsync'
import { useAuthStore } from '@/store/authStore'
import type { PagedResult, PageRequest } from '@/services/lists/listService'

export const PAGE_SIZE = 25

/** Roles whose org-unit hierarchy filters are meaningful (the RPCs already
 * scope what each sees; this only decides whether to show the controls). */
export function canSeeHierarchyFilters(role: string): boolean {
  return ['admin', 'super_admin', 'franchise', 'sub_franchise'].includes(role)
}

/** Server-paginated list state shared by every list-first page. Any change
 * to `deps` (a filter, search text, or the scoped associate) resets to page
 * 1 in the same render, so the backend is never asked for a stale offset.
 * Realtime: a payment/refund/KYC/tools/commission broadcast re-runs the
 * current page. An associate listens on their own topic (their events only);
 * every other role listens org-wide, and their RLS-scoped RPC filters it. */
export function usePagedList<R extends PagedResult<unknown>>(fetcher: (page: PageRequest) => Promise<R>, deps: unknown[]) {
  const role = useAuthStore((s) => s.role)
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const [refreshKey, setRefreshKey] = useState(0)

  const depKey = JSON.stringify(deps)
  const [pageState, setPageState] = useState({ key: depKey, page: 0 })
  const page = pageState.key === depKey ? pageState.page : 0
  const setPage = (next: number) => setPageState({ key: depKey, page: next })

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), role === 'associate' ? associateId : null)

  const { data, loading, error } = useAsync<R>(
    () => fetcher({ limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    [depKey, page, refreshKey],
  )

  return {
    data,
    rows: (data?.rows ?? []) as R['rows'],
    total: data?.total ?? 0,
    loading,
    error,
    page,
    pageSize: PAGE_SIZE,
    setPage,
  }
}
