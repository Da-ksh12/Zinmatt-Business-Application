// POST /create-sub-franchise-owner -> an admin creates the login for
// whoever runs a specific Sub Franchise (org_unit_id must already exist,
// created via public.create_sub_franchise). Same posture as
// create-associate: an admin-chosen or generated password, returned
// exactly once, never emailed.

import { z } from 'npm:zod@3.23.8'
import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { createOrgUnitOwner } from '../_shared/services/orgUnits/createOwner.ts'

const schema = z.object({
  full_name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional(),
  password: z.string().min(8).max(72).optional(),
  org_unit_id: z.string().uuid(),
})

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))

  const userClient = createUserClient(req)
  const result = await createOrgUnitOwner(userClient, parsed.data, 'sub_franchise')
  return json(result, 201)
}))
