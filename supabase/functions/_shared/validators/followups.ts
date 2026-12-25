import { z } from 'npm:zod@3.23.8'

export const scheduleFollowupSchema = z
  .object({
    lead_id: z.string().uuid().nullable().optional(),
    student_id: z.string().uuid().nullable().optional(),
    reason: z.string().min(1).max(300),
    scheduled_at: z.string(), // ISO timestamp
    priority: z.enum(['low', 'medium', 'high']).default('medium'),
    notes: z.string().max(2000).nullable().optional(),
  })
  .refine((v) => v.lead_id || v.student_id, { message: 'lead_id or student_id is required' })

export const completeFollowupSchema = z.object({
  followup_id: z.string().uuid(),
  notes: z.string().max(2000).nullable().optional(),
})

export type ScheduleFollowupInput = z.infer<typeof scheduleFollowupSchema>
export type CompleteFollowupInput = z.infer<typeof completeFollowupSchema>
