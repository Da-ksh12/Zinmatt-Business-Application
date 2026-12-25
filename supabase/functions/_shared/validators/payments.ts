import { z } from 'npm:zod@3.23.8'

export const recordPaymentSchema = z.object({
  student_course_id: z.string().uuid(),
  amount: z.number().positive(),
  method: z.enum(['online', 'cash', 'manual_emi', 'bank_transfer', 'upi', 'cheque']),
  installment_id: z.string().uuid().nullable().optional(),
  reference: z.string().max(200).nullable().optional(),
})

export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
