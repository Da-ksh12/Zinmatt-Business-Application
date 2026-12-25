import { supabase } from '@/lib/supabaseClient'
import type { PageRequest, PagedResult } from '@/services/lists/listService'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** 'recover': paid out for money that was refunded afterwards. */
export type CommissionAssociateStatus = 'none' | 'pending' | 'partial' | 'transferred' | 'recover'

export interface CommissionAssociateFilters {
  dateFrom?: string
  dateTo?: string
  mainFranchiseId?: string
  subFranchiseId?: string
  associateId?: string
  commissionStatus?: Exclude<CommissionAssociateStatus, 'none'>
  search?: string
}

export interface CommissionAssociateRow {
  associateId: string
  name: string
  employeeCode: string | null
  mainFranchiseName: string | null
  subFranchiseName: string | null
  revenue: number
  refunded: number
  effectiveRate: number | null
  generated: number
  transferred: number
  pending: number
  tdsRate: number
  netPending: number
  paymentsCount: number
  studentsCount: number
  commissionStatus: CommissionAssociateStatus
}

export interface CommissionAssociatePage extends PagedResult<CommissionAssociateRow> {
  totals: { revenue: number; refunded: number; generated: number; transferred: number; pending: number; netPending: number }
}

/** One row per associate: generated (net of refunds), transferred, pending and
 * the effective rate, from the same ledger the summaries use. Every filter and
 * page is applied on the server; visibility follows the commission RLS rule. */
export async function listCommissionAssociates(
  filters: CommissionAssociateFilters,
  page: PageRequest,
): Promise<CommissionAssociatePage> {
  const { data, error } = await requireClient().rpc('list_commission_associates', {
    p_date_from: filters.dateFrom || null,
    p_date_to: filters.dateTo || null,
    p_main_franchise_id: filters.mainFranchiseId || null,
    p_sub_franchise_id: filters.subFranchiseId || null,
    p_associate_id: filters.associateId || null,
    p_commission_status: filters.commissionStatus || null,
    p_search: filters.search?.trim() || null,
    p_limit: page.limit,
    p_offset: page.offset,
  })
  if (error) throw error
  const body = (data ?? {}) as Record<string, unknown>
  const totals = (body.totals ?? {}) as Record<string, unknown>
  return {
    total: Number(body.total ?? 0),
    totals: {
      revenue: Number(totals.revenue ?? 0),
      refunded: Number(totals.refunded ?? 0),
      generated: Number(totals.generated ?? 0),
      transferred: Number(totals.transferred ?? 0),
      pending: Number(totals.pending ?? 0),
      netPending: Number(totals.net_pending ?? totals.pending ?? 0),
    },
    rows: ((body.rows ?? []) as Record<string, unknown>[]).map((r) => ({
      associateId: r.associate_id as string,
      name: (r.name as string) ?? '',
      employeeCode: (r.employee_code as string) ?? null,
      mainFranchiseName: (r.main_franchise_name as string) ?? null,
      subFranchiseName: (r.sub_franchise_name as string) ?? null,
      revenue: Number(r.revenue ?? 0),
      refunded: Number(r.refunded ?? 0),
      effectiveRate: r.effective_rate === null || r.effective_rate === undefined ? null : Number(r.effective_rate),
      generated: Number(r.generated ?? 0),
      transferred: Number(r.transferred ?? 0),
      pending: Number(r.pending ?? 0),
      tdsRate: Number(r.tds_rate ?? 0),
      netPending: Number(r.net_pending ?? r.pending ?? 0),
      paymentsCount: Number(r.payments_count ?? 0),
      studentsCount: Number(r.students_count ?? 0),
      commissionStatus: r.commission_status as CommissionAssociateStatus,
    })),
  }
}
