import { z } from 'npm:zod@3.23.8'

export const createLeadSchema = z.object({
  name: z.string().min(1).max(200),
  phone: z.string().min(6).max(20),
  email: z.string().email().nullable().optional(),
  source_id: z.string().uuid().nullable().optional(),
  source_reference: z.string().max(500).nullable().optional(),
  campaign: z.string().max(200).nullable().optional(),
  campaign_id: z.string().max(200).nullable().optional(),
  ad_name: z.string().max(200).nullable().optional(),
  ad_id: z.string().max(200).nullable().optional(),
  org_unit_id: z.string().uuid().nullable().optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  webinar_id: z.string().uuid().nullable().optional(),
  batch: z.string().max(100).nullable().optional(),
  temperature: z.enum(['hot', 'warm', 'cold']).optional(),
  notes: z.string().max(2000).nullable().optional(),
  tag_ids: z.array(z.string().uuid()).nullable().optional(),
  force: z.boolean().optional(),
})

export const convertLeadSchema = z.object({
  lead_id: z.string().uuid(),
  course_id: z.string().uuid(),
  batch_id: z.string().uuid().nullable().optional(),
  course_fee: z.number().positive().nullable().optional(),
  installments: z
    .array(z.object({ label: z.string().optional(), amount: z.number().positive(), due_date: z.string() }))
    .nullable()
    .optional(),
})

export type CreateLeadInput = z.infer<typeof createLeadSchema>
export type ConvertLeadInput = z.infer<typeof convertLeadSchema>
