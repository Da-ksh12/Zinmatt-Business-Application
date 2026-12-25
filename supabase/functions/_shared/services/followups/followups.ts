import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import type { ScheduleFollowupInput, CompleteFollowupInput } from '../../validators/followups.ts'
import { HttpError } from '../../utils/response.ts'

export async function scheduleFollowup(client: SupabaseClient<Database>, actorId: string, input: ScheduleFollowupInput) {
  const { data: membership } = await client.from('organization_members').select('organization_id').eq('user_id', actorId).maybeSingle()
  if (!membership) throw new HttpError(403, 'No active organization membership')

  const { data, error } = await client
    .from('followups')
    .insert({
      organization_id: membership.organization_id,
      lead_id: input.lead_id ?? null,
      student_id: input.student_id ?? null,
      associate_id: actorId,
      reason: input.reason,
      scheduled_at: input.scheduled_at,
      priority: input.priority,
      notes: input.notes ?? null,
      created_by: actorId,
    })
    .select()
    .single()

  if (error) throw new HttpError(400, error.message)
  return data
}

export async function completeFollowup(client: SupabaseClient<Database>, input: CompleteFollowupInput) {
  const { data, error } = await client
    .from('followups')
    .update({ status: 'completed', completed_at: new Date().toISOString(), notes: input.notes ?? undefined })
    .eq('id', input.followup_id)
    .select()
    .single()

  if (error) throw new HttpError(400, error.message)
  return data
}
