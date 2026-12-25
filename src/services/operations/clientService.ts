// KYC approval, the student's refund link and the half-month commission periods.
import { publicOrigin } from '@/lib/publicOrigin'
import { supabase } from '@/lib/supabaseClient'

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

export type KycStage = 'pending' | 'incomplete' | 'submitted' | 'awaiting_admin' | 'rejected' | 'verified'

export const KYC_STAGE_LABEL: Record<KycStage, string> = {
  pending: 'Not sent yet',
  incomplete: 'Incomplete',
  submitted: 'Waiting for the associate to verify',
  awaiting_admin: 'Verified by the associate, waiting for the admin',
  rejected: 'Rejected, to be sent again',
  verified: 'Approved',
}

export interface KycReview {
  status: KycStage
  gst_number: string | null
  associate_id: string | null
  associate_active: boolean
  associate_name: string | null
  associate_at: string | null
  admin_name: string | null
  admin_at: string | null
  note: string | null
}

export const getKycReview = (studentId: string) => call<KycReview>('get_kyc_review', { p_student_id: studentId })
export const reviewStudentKyc = (studentId: string, approve: boolean, note?: string) =>
  call<KycStage>('review_student_kyc', { p_student_id: studentId, p_approve: approve, p_note: note || null })

export async function createRefundLink(studentId: string): Promise<{ url: string; expiresAt: string }> {
  const made = await call<{ token: string; expires_at: string }>('create_refund_link', { p_student_id: studentId })
  return { url: `${publicOrigin()}/refund-request#${made.token}`, expiresAt: made.expires_at }
}

export interface RefundBankDetails {
  request_id: string
  source: 'student'
  contact_name: string | null
  contact_phone: string | null
  holder: string | null
  account: string | null
  ifsc: string | null
  bank: string | null
  upi: string | null
}
export const refundBankDetails = () => call<RefundBankDetails[]>('refund_bank_details')

export interface CommissionPeriodRow {
  associate_id: string
  name: string
  period: 1 | 2
  generated: number
  transferred: number
  pending: number
  tds_rate: number
  tds: number
  net_payable: number
  tds_deducted: number
}
/** `month` is YYYY-MM. */
export const commissionPeriods = (month: string, associateId?: string) =>
  call<CommissionPeriodRow[]>('commission_periods', { p_month: `${month}-01`, p_associate_id: associateId ?? null })
