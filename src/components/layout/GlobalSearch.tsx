import { type ReactNode, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { GraduationCap, Search, User, Users, Video, X } from 'lucide-react'
import { useAuthStore } from '@/store/authStore'
import { useBasePath } from '@/hooks/useBasePath'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { leadStatusMeta } from '@/lib/status'

export function GlobalSearch() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const basePath = useBasePath()
  const { results, loading, total, active } = useGlobalSearch(query, { isAdmin, associateId })

  const [sheet, setSheet] = useState(false)

  // Only offer results this panel has a page for: Finance has students and
  // associates, the others have leads and webinars too.
  const hasLeads = basePath === '/app' || basePath === '/admin'
  const leads = hasLeads ? results.leads : []
  const webinars = hasLeads ? results.webinars : []
  const associates = isAdmin ? results.associates : []
  const shown = total - (results.leads.length - leads.length) - (results.webinars.length - webinars.length) - (results.associates.length - associates.length)

  function close() {
    setOpen(false)
    setSheet(false)
    setQuery('')
  }

  const input = {
    value: query,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setQuery(e.target.value)
      setOpen(true)
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') close()
    },
    'aria-label': 'Search by name or phone',
  }

  const found = (
    <>
      {loading ? (
        <p className="px-4 py-6 text-center text-sm text-fg-muted">Searching…</p>
      ) : shown === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-fg-muted">No results for "{query}"</p>
      ) : (
        <div className="py-1.5">
          <ResultGroup label="Leads">
            {leads.map((lead) => (
              <ResultRow
                key={lead.id}
                icon={Users}
                to={`${basePath}/leads/${lead.id}`}
                primary={lead.name}
                secondary={`${lead.phone} · ${leadStatusMeta[lead.status].label}`}
                onClick={close}
              />
            ))}
          </ResultGroup>
          <ResultGroup label="Students">
            {results.students.map((student) => (
              <ResultRow
                key={student.id}
                icon={GraduationCap}
                to={`${basePath}/students/${student.id}`}
                primary={student.name}
                secondary={[student.phone, student.courseName].filter(Boolean).join(' · ')}
                onClick={close}
              />
            ))}
          </ResultGroup>
          <ResultGroup label="Webinars">
            {webinars.map((w) => (
              <ResultRow key={w.id} icon={Video} to={`${basePath}/webinars/${w.id}`} primary={w.title} secondary={w.batch} onClick={close} />
            ))}
          </ResultGroup>
          <ResultGroup label="Associates">
            {associates.map((a) => (
              <ResultRow key={a.id} icon={User} to={`${basePath}/associates/${a.id}`} primary={a.name} secondary={a.phone} onClick={close} />
            ))}
          </ResultGroup>
        </div>
      )}
    </>
  )

  // The Tools panel has no student, lead or associate pages to open.
  if (basePath === '/tools') return null

  return (
    <>
      {/* Phones: an icon that opens the same search over the whole screen. */}
      <button onClick={() => setSheet(true)} className="flex size-9 shrink-0 items-center justify-center rounded-full text-fg-muted hover:bg-surface-muted lg:hidden" aria-label="Search">
        <Search className="size-[18px]" />
      </button>
      {sheet &&
        createPortal(
          <div role="dialog" aria-label="Search" className="fixed inset-0 z-50 flex flex-col bg-surface pt-[env(safe-area-inset-top)] lg:hidden">
            <div className="flex items-center gap-2 border-b border-border p-3">
              <Search className="size-4 shrink-0 text-fg-subtle" />
              <input {...input} autoFocus placeholder="Name or phone…" className="w-full bg-transparent text-base text-fg placeholder:text-fg-subtle focus:outline-none" />
              <button onClick={close} aria-label="Close search" className="shrink-0 rounded-lg p-1.5 text-fg-muted">
                <X className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{active ? found : <p className="px-4 py-6 text-center text-sm text-fg-muted">Type a name or phone number.</p>}</div>
          </div>,
          document.body,
        )}

      <div className="relative hidden lg:block">
        <div className="flex items-center gap-2 rounded-full border border-border bg-surface-muted px-3.5 py-2 text-sm text-fg-subtle transition-all duration-200 ease-out focus-within:w-72 focus-within:border-primary/40 focus-within:bg-surface focus-within:shadow-sm lg:w-64 lg:focus-within:w-80">
          <Search className="size-4 shrink-0 transition-colors duration-200" />
          <input {...input} onFocus={() => setOpen(true)} placeholder="Search name or phone…" className="w-full bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none" />
        </div>

        {open && active && !sheet && (
          <>
            <div className="fixed inset-0 z-30" onClick={close} />
            <div className="absolute left-0 top-11 z-40 max-h-96 w-[22rem] overflow-y-auto rounded-2xl border border-border bg-surface shadow-lg animate-scale-in">{found}</div>
          </>
        )}
      </div>
    </>
  )
}

function ResultGroup({ label, children }: { label: string; children: ReactNode[] }) {
  if (children.length === 0) return null
  return (
    <div className="px-1.5 py-1">
      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{label}</p>
      {children}
    </div>
  )
}

function ResultRow({
  icon: Icon,
  to,
  primary,
  secondary,
  onClick,
}: {
  icon: typeof Users
  to: string
  primary: string
  secondary: string
  onClick: () => void
}) {
  return (
    <Link to={to} onClick={onClick} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-muted">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-fg-muted">
        <Icon className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">{primary}</span>
        <span className="block truncate text-xs text-fg-muted">{secondary}</span>
      </span>
    </Link>
  )
}
