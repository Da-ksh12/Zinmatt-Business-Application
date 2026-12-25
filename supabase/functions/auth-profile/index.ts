// GET  /auth-profile  -> { profile, associate_profile }
// POST /auth-profile  -> updates the caller's own profiles + associate_profiles rows
//
// Backs the "My Profile" screen in the associate app. Split into two tables
// deliberately (see docs/database-schema.md): `profiles` is the identity
// every user has; `associate_profiles` is the richer, associate-only extension.

import { createUserClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'
import { updateProfileSchema } from '../_shared/validators/profile.ts'

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  const client = createUserClient(req)
  const { data: auth } = await client.auth.getUser()
  if (!auth?.user) throw new HttpError(401, 'Authentication required')
  const userId = auth.user.id

  if (req.method === 'GET') {
    const [{ data: profile }, { data: associateProfile }] = await Promise.all([
      client.from('profiles').select('*').eq('id', userId).single(),
      client.from('associate_profiles').select('*').eq('user_id', userId).maybeSingle(),
    ])
    return json({ profile, associate_profile: associateProfile })
  }

  if (req.method === 'POST') {
    const body = await req.json().catch(() => null)
    const parsed = updateProfileSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, parsed.error.errors.map((e) => e.message).join('; '))
    const input = parsed.data

    if (input.full_name || input.phone !== undefined) {
      const { error } = await client
        .from('profiles')
        .update({ full_name: input.full_name, phone: input.phone ?? undefined })
        .eq('id', userId)
      if (error) throw new HttpError(400, error.message)
    }

    const associateFields = {
      bio: input.bio,
      date_of_birth: input.date_of_birth,
      gender: input.gender,
      location: input.location,
      work_area: input.work_area,
      experience_years: input.experience_years,
      tagline: input.tagline,
      socials: input.socials,
      availability: input.availability,
    }
    if (Object.values(associateFields).some((v) => v !== undefined)) {
      const { error } = await client.from('associate_profiles').update(associateFields).eq('user_id', userId)
      if (error) throw new HttpError(400, error.message)
    }

    return json({ ok: true })
  }

  throw new HttpError(405, 'Method not allowed')
}))
