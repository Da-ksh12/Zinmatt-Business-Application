// Handles both follow-up actions the frontend needs (kept as one function --
// splitting a two-verb resource across two Edge Functions doesn't earn its
// keep here):
//   POST /followups/schedule  { lead_id | student_id, reason, scheduled_at, priority?, notes? }
//   POST /followups/complete  { followup_id, notes? }

import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { scheduleFollowupSchema, completeFollowupSchema } from '../_shared/validators/followups.ts'
import { scheduleFollowup, completeFollowup } from '../_shared/services/followups/followups.ts'

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const url = new URL(req.url)
  const action = url.pathname.split('/').filter(Boolean).pop()
  const body = await req.json().catch(() => null)
  const client = createUserClient(req)

  if (action === 'schedule') {
    const parsed = scheduleFollowupSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
    const { data: auth } = await client.auth.getUser()
    if (!auth?.user) throw new HttpError(401, 'Authentication required')
    const followup = await scheduleFollowup(client, auth.user.id, parsed.data)
    return json({ followup }, 201)
  }

  if (action === 'complete') {
    const parsed = completeFollowupSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
    const followup = await completeFollowup(client, parsed.data)
    return json({ followup })
  }

  throw new HttpError(404, `Unknown action "${action}". Use /followups/schedule or /followups/complete.`)
}))
