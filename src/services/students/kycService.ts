import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

export interface KycDocument {
  id: string
  documentType: string
  maskedNumber: string | null
  hasFile: boolean
  filePath: string | null
  verifiedAt: string | null
  createdAt: string
}

export async function listStudentKyc(studentId: string): Promise<KycDocument[]> {
  const { data, error } = await requireClient().rpc('list_student_kyc', { p_student_id: studentId })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    documentType: r.document_type as string,
    maskedNumber: (r.masked_number as string) ?? null,
    hasFile: Boolean(r.has_file),
    filePath: (r.file_path as string) ?? null,
    verifiedAt: (r.verified_at as string) ?? null,
    createdAt: r.created_at as string,
  }))
}

/** Uploads the raw file to the private kyc-documents bucket -- the actual
 * metadata (number, file path) is only saved once saveStudentKyc() below
 * records it, so a file can never exist without an owning row. */
export async function uploadKycFile(studentId: string, documentType: string, file: File): Promise<string> {
  const client = requireClient()
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin'
  const path = `${studentId}/${documentType}-${Date.now()}.${ext}`
  // A new name every time, so nothing is ever overwritten.
  const { error } = await client.storage.from('kyc-documents').upload(path, file, { upsert: false })
  if (error) throw error
  return path
}

export async function saveStudentKyc(studentId: string, documentType: string, documentNumber?: string, filePath?: string): Promise<void> {
  const { error } = await requireClient().rpc('save_student_kyc', {
    p_student_id: studentId,
    p_document_type: documentType,
    p_document_number: documentNumber || null,
    p_file_path: filePath || null,
  })
  if (error) throw error
}

export async function revealStudentKycNumber(kycId: string): Promise<string> {
  const { data, error } = await requireClient().rpc('reveal_student_kyc_number', { p_kyc_id: kycId })
  if (error) throw error
  return data as string
}

/** A short-lived link to one stored card photo; the storage rules decide who gets one. */
export async function kycFileUrl(path: string): Promise<string> {
  const { data, error } = await requireClient().storage.from('kyc-documents').createSignedUrl(path, 600)
  if (error) throw error
  return data.signedUrl
}

export type KycStatusValue = 'pending' | 'incomplete' | 'verified' | 'submitted' | 'awaiting_admin' | 'rejected'

export interface KycStatusRow {
  studentId: string
  hasAadhaar: boolean
  hasPan: boolean
  status: KycStatusValue
}

export async function listKycStatus(studentIds?: string[]): Promise<KycStatusRow[]> {
  const { data, error } = await requireClient().rpc('list_kyc_status', { p_student_ids: studentIds ?? null })
  if (error) throw error
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    studentId: r.student_id as string,
    hasAadhaar: Boolean(r.has_aadhaar),
    hasPan: Boolean(r.has_pan),
    status: r.status as KycStatusValue,
  }))
}
