import type { Transaction } from '@/data/types'
import { students } from './students'

export const transactions: Transaction[] = students.flatMap((student) =>
  student.installments
    .filter((i) => i.status === 'paid' && i.paidDate)
    .map((i) => ({
      id: `txn-${student.id}-${i.id}`,
      studentId: student.id,
      studentName: student.name,
      amount: i.amount,
      mode: i.paidMode ?? 'upi',
      reference: i.reference,
      date: i.paidDate!,
      type: (student.installments.length === 1 ? 'full_payment' : 'emi') as Transaction['type'],
      installmentLabel: i.label,
      associateId: student.associateId,
    })),
).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
