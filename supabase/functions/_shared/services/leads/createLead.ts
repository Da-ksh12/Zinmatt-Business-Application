import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../../types/database.ts'
import type { CreateLeadInput } from '../../validators/leads.ts'
import { HttpError } from '../../utils/response.ts'

/** Thin orchestration over the public.create_lead() RPC (migration
 * 20260101000030_lead_create_and_duplicates.sql) -- duplicate detection,
 * phone normalization, the assignment/ownership check, and activity logging
 * all live in Postgres. This function's only job is translating a validated
 * HTTP request into that RPC call and giving the duplicate case its own
 * shape so the caller can distinguish "created" from "already exists". */
export async function createLead(client: SupabaseClient<Database>, input: CreateLeadInput) {
  const { data, error } = await client.rpc('create_lead', {
    p_name: input.name,
    p_phone: input.phone,
    p_email: input.email ?? null,
    p_source_id: input.source_id ?? null,
    p_source_reference: input.source_reference ?? null,
    p_campaign: input.campaign ?? null,
    p_campaign_id: input.campaign_id ?? null,
    p_ad_name: input.ad_name ?? null,
    p_ad_id: input.ad_id ?? null,
    p_org_unit_id: input.org_unit_id ?? null,
    p_assigned_to: input.assigned_to ?? null,
    p_webinar_id: input.webinar_id ?? null,
    p_batch: input.batch ?? null,
    p_temperature: input.temperature ?? 'cold',
    p_notes: input.notes ?? null,
    p_tag_ids: input.tag_ids ?? null,
    p_force: input.force ?? false,
  })

  if (error) throw new HttpError(400, error.message)
  return data as { duplicate: boolean; lead?: unknown; existing_lead_id?: string; existing_lead_name?: string; existing_lead_status?: string }
}
