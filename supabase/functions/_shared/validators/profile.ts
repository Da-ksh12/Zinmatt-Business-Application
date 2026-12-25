import { z } from 'npm:zod@3.23.8'

export const updateProfileSchema = z.object({
  full_name: z.string().min(1).max(200).optional(),
  phone: z.string().max(20).nullable().optional(),
  bio: z.string().max(300).nullable().optional(),
  date_of_birth: z.string().nullable().optional(),
  gender: z.string().nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  work_area: z.string().max(100).nullable().optional(),
  experience_years: z.number().min(0).max(60).nullable().optional(),
  tagline: z.string().max(200).nullable().optional(),
  socials: z.record(z.string()).optional(),
  availability: z
    .object({ working_hours: z.string().optional(), working_days: z.array(z.string()).optional() })
    .optional(),
})

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>
