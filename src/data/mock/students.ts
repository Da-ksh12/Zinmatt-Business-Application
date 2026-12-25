import type { EmiInstallment, PaymentStatus, Student } from '@/data/types'
import { associates } from './associates'
import { courses } from './courses'
import { daysFromNow, pick, randInt, randomEmail, randomName, randomPhone } from './generators'

const associateIds = associates.filter((a) => a.role === 'associate').map((a) => a.id)

function fullyPaidInstallments(amount: number, paidDate: string): EmiInstallment[] {
  return [
    { id: 'emi-1', label: 'Full Payment', amount, dueDate: paidDate, status: 'paid', paidDate, paidMode: 'upi', reference: `UPI${randInt(100000, 999999)}` },
  ]
}

const featured: Student[] = [
  {
    id: 's-neha-singh',
    name: 'Neha Singh',
    phone: '+91 65432 10987',
    email: 'neha.singh@gmail.com',
    courseId: 'c-pro',
    courseName: 'Digital Marketing Pro',
    courseTier: 'Pro',
    batch: 'Batch 14',
    associateId: 'a-vikram',
    enrolledDate: '2024-10-05',
    courseFee: 29000,
    amountPaid: 29000,
    paymentStatus: 'paid',
    installments: fullyPaidInstallments(29000, '2024-10-11'),
    progress: 35,
  },
  {
    id: 's-rahul-sharma',
    name: 'Rahul Sharma',
    phone: '+91 98765 43210',
    email: 'rahul@gmail.com',
    courseId: 'c-pro',
    courseName: 'Digital Marketing Pro',
    courseTier: 'Pro',
    batch: 'Batch 14',
    associateId: 'a-vikram',
    enrolledDate: '2024-10-10',
    courseFee: 29000,
    amountPaid: 10000,
    paymentStatus: 'partial',
    installments: [
      { id: 'emi-1', label: 'Payment 1', amount: 10000, dueDate: '2024-10-10', status: 'paid', paidDate: '2024-10-10', paidMode: 'upi', reference: 'UPI748213' },
      { id: 'emi-2', label: 'Payment 2', amount: 10000, dueDate: daysFromNow(3), status: 'due' },
      { id: 'emi-3', label: 'Payment 3', amount: 9000, dueDate: daysFromNow(33), status: 'upcoming' },
    ],
    progress: 20,
    notes: 'Discuss EMI options. Ready but needed bank details.',
  },
  {
    id: 's-sunita-yadav',
    name: 'Sunita Yadav',
    phone: '+91 73210 98765',
    email: 'sunita.yadav@gmail.com',
    courseId: 'c-basic',
    courseName: 'Digital Marketing Fundamentals',
    courseTier: 'Basic',
    batch: 'Batch 13',
    associateId: 'a-vikram',
    enrolledDate: '2024-09-22',
    courseFee: 19000,
    amountPaid: 19000,
    paymentStatus: 'paid',
    installments: fullyPaidInstallments(19000, '2024-09-25'),
    progress: 68,
  },
  {
    id: 's-karan-malhotra',
    name: 'Karan Malhotra',
    phone: '+91 84321 09876',
    email: 'karan.malhotra@gmail.com',
    courseId: 'c-pro',
    courseName: 'Digital Marketing Pro',
    courseTier: 'Pro',
    batch: 'Batch 14',
    associateId: 'a-vikram',
    enrolledDate: '2024-10-11',
    courseFee: 29000,
    amountPaid: 0,
    paymentStatus: 'pending',
    installments: [
      { id: 'emi-1', label: 'Full Payment', amount: 29000, dueDate: daysFromNow(2), status: 'due' },
    ],
    progress: 0,
  },
  {
    id: 's-priya-verma',
    name: 'Priya Verma',
    phone: '+91 87654 32109',
    email: 'priya.verma@gmail.com',
    courseId: 'c-basic',
    courseName: 'Digital Marketing Fundamentals',
    courseTier: 'Basic',
    batch: 'Batch 13',
    associateId: 'a-vikram',
    enrolledDate: '2024-09-25',
    courseFee: 19000,
    amountPaid: 5000,
    paymentStatus: 'overdue',
    installments: [
      { id: 'emi-1', label: 'Payment 1', amount: 5000, dueDate: '2024-09-25', status: 'paid', paidDate: '2024-09-25', paidMode: 'cash' },
      { id: 'emi-2', label: 'Payment 2', amount: 14000, dueDate: '2024-10-25', status: 'overdue' },
    ],
    progress: 15,
  },
]

const statusPool: PaymentStatus[] = ['paid', 'partial', 'pending', 'overdue']

const generated: Student[] = Array.from({ length: 21 }).map((_, i) => {
  const { first, last, full } = randomName()
  const course = pick(courses)
  const status = pick(statusPool)
  const paidRatio = status === 'paid' ? 1 : status === 'partial' ? 0.4 : status === 'overdue' ? 0.25 : 0
  const amountPaid = Math.round((course.price * paidRatio) / 500) * 500
  const enrolledDate = daysFromNow(-randInt(5, 60))
  return {
    id: `s-gen-${i}`,
    name: full,
    phone: randomPhone(),
    email: randomEmail(first, last),
    courseId: course.id,
    courseName: course.name,
    courseTier: course.tier,
    batch: pick(['Batch 12', 'Batch 13', 'Batch 14', 'Batch 15']),
    associateId: pick(associateIds),
    enrolledDate,
    courseFee: course.price,
    amountPaid,
    paymentStatus: status,
    installments:
      status === 'paid'
        ? fullyPaidInstallments(course.price, enrolledDate)
        : [
            { id: 'emi-1', label: 'Payment 1', amount: amountPaid || Math.round(course.price * 0.3), dueDate: enrolledDate, status: 'paid' as const, paidDate: enrolledDate, paidMode: 'upi' as const },
            { id: 'emi-2', label: 'Payment 2', amount: Math.round(course.price * 0.4), dueDate: daysFromNow(status === 'overdue' ? -randInt(1, 20) : randInt(1, 20)), status: status === 'overdue' ? ('overdue' as const) : ('due' as const) },
            { id: 'emi-3', label: 'Payment 3', amount: course.price - (amountPaid || Math.round(course.price * 0.3)) - Math.round(course.price * 0.4), dueDate: daysFromNow(randInt(25, 50)), status: 'upcoming' as const },
          ],
    progress: randInt(0, 95),
  }
})

export const students: Student[] = [...featured, ...generated]

export function studentById(id: string): Student | undefined {
  return students.find((s) => s.id === id)
}
