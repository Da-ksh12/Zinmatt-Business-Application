import { supabase } from '@/lib/supabaseClient'

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** functions.invoke() reports any non-2xx as a generic "Edge Function
 * returned a non-2xx status code" -- pull the function's own { error }
 * message out of the response so the admin sees the real reason. */
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await requireClient().functions.invoke(name, { body })
  if (error) {
    let message = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try {
        const payload = (await ctx.json()) as { error?: string }
        if (payload?.error) message = payload.error
      } catch {
        // keep the generic message
      }
    }
    throw new Error(message)
  }
  return data as T
}

export interface AssociateCredentials {
  userId: string
  email: string
  password: string
}

/** Admin-only (enforced server-side by the Edge Function via
 * get_current_access, not by this UI): creates a real Auth user + ASSOCIATE
 * membership. The password is returned once and never stored by us. */
export async function createAssociate(input: {
  fullName: string
  email: string
  phone: string
  pan: string
  password?: string
}): Promise<AssociateCredentials> {
  const res = await invoke<{ user_id: string; email: string; password: string }>('create-associate', {
    full_name: input.fullName,
    email: input.email,
    phone: input.phone,
    pan: input.pan,
    password: input.password || undefined,
  })
  return { userId: res.user_id, email: res.email, password: res.password }
}

export async function resetAssociatePassword(userId: string, password?: string): Promise<AssociateCredentials> {
  const res = await invoke<{ user_id: string; email: string | null; password: string }>('reset-associate-password', {
    user_id: userId,
    password: password || undefined,
  })
  return { userId: res.user_id, email: res.email ?? '', password: res.password }
}

/** Admin-only: creates a real Auth user + FINANCE or TOOLS_DEPARTMENT
 * membership (flat operational roles, no org_unit_id -- unlike franchise/
 * sub_franchise owners). Same one-time password reveal as createAssociate. */
export async function createOperationalUser(
  role: 'finance' | 'tools_department',
  input: { fullName: string; email: string; phone?: string; password?: string },
): Promise<AssociateCredentials> {
  const fn = role === 'finance' ? 'create-finance-user' : 'create-tools-department-user'
  const res = await invoke<{ user_id: string; email: string; password: string }>(fn, {
    full_name: input.fullName,
    email: input.email,
    phone: input.phone || undefined,
    password: input.password || undefined,
  })
  return { userId: res.user_id, email: res.email, password: res.password }
}
