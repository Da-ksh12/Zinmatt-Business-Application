import { mockApi } from '@/services/mockApi'
import { phoneKey } from '@/lib/utils'
import type { Student } from '@/data/types'

/** A student or lead the system already knows, with what forms need to fill
 * themselves in. */
export interface PersonMatch {
  kind: 'student' | 'lead'
  id: string
  name: string
  phone: string
  email: string
  associateId: string
  /** Students only. */
  student?: Student
}

/** Search text safe to put inside a filter, with a typed phone number reduced
 * to its digits so "+91 98765 43210" finds "+919876543210". */
function cleanQuery(query: string): string {
  const q = query.replace(/[,()%*\\]/g, ' ').trim()
  if (/^[+\d\s-]+$/.test(q)) return phoneKey(q) ?? q.replace(/[^\d]/g, '')
  return q
}

/** Searches on the server, so older records are found too. Who can see whom
 * is decided by the database rules, as everywhere else. */
export async function searchPeople(query: string, options: { students?: boolean; leads?: boolean } = {}): Promise<PersonMatch[]> {
  const q = cleanQuery(query)
  if (q.length < 2) return []
  const { students = true, leads = false } = options
  const [studentRows, leadRows] = await Promise.all([
    students ? mockApi.listStudents({ search: q }) : Promise.resolve([]),
    leads ? mockApi.listLeads({ search: q }) : Promise.resolve([]),
  ])
  const fromStudents: PersonMatch[] = studentRows.map((s) => ({
    kind: 'student',
    id: s.id,
    name: s.name,
    phone: s.phone,
    email: s.email,
    associateId: s.associateId,
    student: s,
  }))
  // A lead who has since become a student is offered once, as the student.
  const studentPhones = new Set(fromStudents.map((s) => phoneKey(s.phone)).filter(Boolean))
  const fromLeads: PersonMatch[] = leadRows
    .filter((l) => !['converted', 'not_interested', 'lost'].includes(l.status) && !studentPhones.has(phoneKey(l.phone)))
    .map((l) => ({ kind: 'lead', id: l.id, name: l.name, phone: l.phone, email: l.email, associateId: l.associateId }))
  return [...fromStudents.slice(0, 8), ...fromLeads.slice(0, 8)]
}
