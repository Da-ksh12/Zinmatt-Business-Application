import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import type { ConvertLeadInput } from '../../validators/leads.ts'
import { HttpError } from '../../utils/response.ts'

export async function convertLead(client: SupabaseClient<Database>, input: ConvertLeadInput) {
  const { data, error } = await client.rpc('convert_lead_to_student', {
    p_lead_id: input.lead_id,
    p_course_id: input.course_id,
    p_batch_id: input.batch_id ?? null,
    p_course_fee: input.course_fee ?? null,
    p_installments: input.installments ?? null,
  })

  if (error) throw new HttpError(400, error.message)
  return data
}
