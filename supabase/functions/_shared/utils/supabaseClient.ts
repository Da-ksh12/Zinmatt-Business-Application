import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { Database } from '../types/database.ts'

/** A client scoped to the *caller's* JWT -- every query goes through RLS as
 * that user. Use this for anything a normal user-facing function does. */
export function createUserClient(req: Request): SupabaseClient<Database> {
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    throw new Error('Missing Authorization header')
  }
  return createClient<Database>(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } } },
  )
}

/** Bypasses RLS entirely via the service-role key. NEVER exposed to the
 * frontend -- only ever read from an Edge Function's own environment, and
 * only used for privileged system operations (webhooks, scheduled jobs
 * triggered outside of a user session). */
export function createServiceClient(): SupabaseClient<Database> {
  return createClient<Database>(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
}
