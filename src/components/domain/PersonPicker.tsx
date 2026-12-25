import { useState } from 'react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { useAsync } from '@/hooks/useAsync'
import { searchPeople, type PersonMatch } from '@/services/people/peopleService'
import { formatCurrency } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

interface PersonPickerProps {
  onPick: (person: PersonMatch) => void
  label?: string
  students?: boolean
  leads?: boolean
}

function describe(p: PersonMatch): string {
  const s = p.student
  if (!s) return p.phone
  const due = s.paymentStatus === 'refunded' ? 'refunded' : `${formatCurrency(Math.max(s.courseFee - s.amountPaid, 0))} due`
  return `${p.phone} · ${s.courseName} · ${due}`
}

/** Type a name or number, pick the person, and the form around it fills
 * itself. Everything filled can still be changed. */
export function PersonPicker({ onPick, label, students = true, leads = false }: PersonPickerProps) {
  const [query, setQuery] = useState('')
  const { data, loading, error } = useAsync(() => searchPeople(query, { students, leads }), [query, students, leads])
  const typing = query.trim().length >= 2

  return (
    <div className="space-y-2">
      {label && <p className="text-sm font-medium text-fg">{label}</p>}
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={leads ? 'Search a student or lead by name or phone…' : 'Search a student by name or phone…'}
      />
      {typing && error ? (
        <p className="text-xs text-danger-strong">{errorMessage(error)}</p>
      ) : typing && !loading && (data ?? []).length === 0 ? (
        <p className="text-xs text-fg-muted">No match. You can type the details yourself.</p>
      ) : typing && (data ?? []).length > 0 ? (
        <div className="max-h-56 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-surface">
          {(data ?? []).map((p) => (
            <button
              type="button"
              key={`${p.kind}-${p.id}`}
              onClick={() => {
                onPick(p)
                setQuery('')
              }}
              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-muted"
            >
              <Avatar name={p.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-fg">{p.name}</span>
                <span className="block truncate text-xs text-fg-muted">{describe(p)}</span>
              </span>
              <Badge tone={p.kind === 'student' ? 'success' : 'info'} className="shrink-0">
                {p.kind === 'student' ? 'Student' : 'Lead'}
              </Badge>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
