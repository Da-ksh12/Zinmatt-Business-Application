import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** True once a local (or eventually production) Supabase project is actually
 * configured. Nothing in the real-auth layer (src/services/auth,
 * src/store/sessionStore, the route guards in src/components/auth) touches
 * the network unless this is true -- so the existing mock-data demo keeps
 * working exactly as before on a machine with no .env.local, which is the
 * state of this repo today (see docs/authentication.md). */
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null
