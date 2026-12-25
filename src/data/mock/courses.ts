import type { Course } from '@/data/types'

export const courses: Course[] = [
  { id: 'c-basic', name: 'Digital Marketing Fundamentals', tier: 'Basic', price: 19000 },
  { id: 'c-pro', name: 'Digital Marketing Pro', tier: 'Pro', price: 29000 },
  { id: 'c-premium', name: 'Advanced Digital Marketing', tier: 'Premium', price: 49000 },
]

export function courseById(id: string): Course {
  const found = courses.find((c) => c.id === id)
  if (!found) throw new Error(`Unknown course id: ${id}`)
  return found
}
