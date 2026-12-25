import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

const BUCKET = 'payment-proofs'
export const PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
export const PROOF_MAX_BYTES = 5 * 1024 * 1024

export interface PaymentProof {
  path: string
  fileName: string
  addedAt: string
}

/** Why a file cannot be used as proof, or null when it can. */
export function proofProblem(file: File): string | null {
  if (!PROOF_TYPES.includes(file.type)) return 'Use a JPG, PNG, WEBP or PDF file.'
  if (file.size > PROOF_MAX_BYTES) return 'The file must be 5 MB or smaller.'
  return null
}

/** Stores the file and records it against the payment. Proofs are write-once:
 * the app has no way to replace or delete one. */
export async function uploadProof(paymentId: string, file: File): Promise<void> {
  const problem = proofProblem(file)
  if (problem) throw new Error(problem)
  const client = requireClient()
  const extension = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1]
  const path = `${paymentId}/${crypto.randomUUID()}.${extension}`
  const { error: uploadError } = await client.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (uploadError) throw uploadError
  const { error } = await client.rpc('add_payment_proof', { p_payment_id: paymentId, p_file_path: path, p_file_name: file.name })
  if (error) throw error
}

/** payment id -> its proofs, newest first. */
export async function listProofs(paymentIds: string[]): Promise<Record<string, PaymentProof[]>> {
  const out: Record<string, PaymentProof[]> = {}
  for (let i = 0; i < paymentIds.length; i += 200) {
    const { data, error } = await requireClient()
      .from('payment_proofs')
      .select('payment_id, file_path, file_name, created_at')
      .in('payment_id', paymentIds.slice(i, i + 200))
      .order('created_at', { ascending: false })
    if (error) throw error
    for (const r of (data ?? []) as { payment_id: string; file_path: string; file_name: string; created_at: string }[]) {
      ;(out[r.payment_id] ??= []).push({ path: r.file_path, fileName: r.file_name, addedAt: r.created_at })
    }
  }
  return out
}

/** A link that opens the file for two minutes. */
export async function proofUrl(path: string): Promise<string> {
  const { data, error } = await requireClient().storage.from(BUCKET).createSignedUrl(path, 120)
  if (error) throw error
  return data.signedUrl
}
