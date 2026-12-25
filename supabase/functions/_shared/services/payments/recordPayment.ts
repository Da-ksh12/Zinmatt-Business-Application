import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import type { RecordPaymentInput } from '../../validators/payments.ts'
import { HttpError } from '../../utils/response.ts'

/** Thin orchestration layer over the public.record_payment() RPC (which
 * itself delegates to app.record_payment() + app.calculate_commission()).
 * All the actual math/validation lives in Postgres -- see
 * supabase/migrations/20260101000007_payments.sql -- this function's only
 * job is to translate a validated HTTP request into that RPC call. */
export async function recordPayment(client: SupabaseClient<Database>, input: RecordPaymentInput) {
  const { data, error } = await client.rpc('record_payment', {
    p_student_course_id: input.student_course_id,
    p_amount: input.amount,
    p_method: input.method,
    p_installment_id: input.installment_id ?? null,
    p_reference: input.reference ?? null,
  })

  if (error) {
    // Postgres RAISE EXCEPTION messages (insufficient balance, unknown
    // student_course, RLS denial) surface here as error.message.
    throw new HttpError(400, error.message)
  }

  return data
}
