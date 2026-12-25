const MODULES = [
  'Fundamentals of Digital Marketing',
  'Social Media Marketing',
  'Google Ads',
  'SEO',
  'Content Marketing',
  'Analytics & Reporting',
]

const MENTORS = ['Rohit Sharma', 'Ananya Iyer', 'Rohit Sharma', 'Priya Kapoor']

export interface CourseModule {
  label: string
  sessionsTotal: number
  sessionsDone: number
  complete: boolean
}

export function getCourseModules(progress: number): CourseModule[] {
  const perModule = 100 / MODULES.length
  return MODULES.map((label, i) => {
    const moduleProgress = Math.min(Math.max(progress - i * perModule, 0), perModule)
    const complete = moduleProgress >= perModule
    const sessionsTotal = 8
    const sessionsDone = complete ? sessionsTotal : Math.round((moduleProgress / perModule) * sessionsTotal)
    return { label: `Module ${i + 1}: ${label}`, sessionsTotal, sessionsDone, complete }
  })
}

export function getCourseMentor(courseId: string): string {
  let hash = 0
  for (let i = 0; i < courseId.length; i++) hash = (hash * 31 + courseId.charCodeAt(i)) % MENTORS.length
  return MENTORS[hash]
}

export function getCourseEndDate(enrolledDate: string, weeks = 12): string {
  const d = new Date(enrolledDate)
  d.setDate(d.getDate() + weeks * 7)
  return d.toISOString().slice(0, 10)
}

export function getTotalSessions(progress: number, totalSessions = 48): { done: number; total: number } {
  return { done: Math.round((progress / 100) * totalSessions), total: totalSessions }
}
