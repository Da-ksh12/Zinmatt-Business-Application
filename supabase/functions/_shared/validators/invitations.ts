import { z } from 'npm:zod@3.23.8'

export const inviteUserSchema = z.object({
  email: z.string().email(),
  role: z.enum(['super_admin', 'admin', 'franchise', 'sub_franchise', 'associate']),
  org_unit_id: z.string().uuid().nullable().optional(),
  full_name: z.string().min(1).max(200).optional(),
  redirect_to: z.string().url().optional(),
})

export type InviteUserInput = z.infer<typeof inviteUserSchema>
