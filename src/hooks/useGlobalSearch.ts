import { useEffect, useRef, useState } from 'react'
import { mockApi } from '@/services/mockApi'
import type { Associate, Lead, Student, Webinar } from '@/data/types'

export interface GlobalSearchResults {
  leads: Lead[]
  students: Student[]
  webinars: Webinar[]
  associates: Associate[]
}

const EMPTY: GlobalSearchResults = { leads: [], students: [], webinars: [], associates: [] }

export function useGlobalSearch(query: string, opts: { isAdmin: boolean; associateId: string }) {
  const [results, setResults] = useState<GlobalSearchResults>(EMPTY)
  const [loading, setLoading] = useState(false)
  const requestId = useRef(0)

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setResults(EMPTY)
      setLoading(false)
      return
    }

    const id = ++requestId.current
    setLoading(true)
    const scopedAssociateId = opts.isAdmin ? undefined : opts.associateId

    Promise.all([
      mockApi.listLeads({ associateId: scopedAssociateId, search: trimmed }),
      mockApi.listStudents({ associateId: scopedAssociateId, search: trimmed }),
      mockApi.listWebinars(),
      opts.isAdmin ? mockApi.listAssociates() : Promise.resolve([]),
    ]).then(([leads, students, webinars, associates]) => {
      if (id !== requestId.current) return
      const q = trimmed.toLowerCase()
      setResults({
        leads: leads.slice(0, 4),
        students: students.slice(0, 4),
        webinars: webinars.filter((w) => w.title.toLowerCase().includes(q)).slice(0, 4),
        associates: associates.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 4),
      })
      setLoading(false)
    })
  }, [query, opts.isAdmin, opts.associateId])

  const total = results.leads.length + results.students.length + results.webinars.length + results.associates.length

  return { results, loading, total, active: query.trim().length >= 2 }
}
