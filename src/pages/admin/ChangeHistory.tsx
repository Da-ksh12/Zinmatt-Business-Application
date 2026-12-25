import { useState } from 'react'
import { History } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { SearchInput } from '@/components/ui/SearchInput'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { ListPagination } from '@/components/domain/list/DataList'
import { useAsync } from '@/hooks/useAsync'
import { supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { section, type ExportColumn } from '@/lib/export'
import { formatDate } from '@/lib/utils'

interface Change {
  field: string
  from: string | null
  to: string | null
}
interface Entry {
  id: string
  at: string
  table: string
  action: 'update' | 'delete'
  by: string | null
  label: string
  ref_code: string | null
  changes: Change[]
}

const TABLES: Record<string, string> = {
  students: 'Student',
  student_courses: 'Enrollment',
  payments: 'Payment',
  courses: 'Course',
  batches: 'Batch',
  leads: 'Lead',
  profiles: 'Person',
  organization_members: 'Login role',
  associate_profiles: 'Associate details',
  associate_bank_accounts: 'Bank details',
  commission_rules: 'Commission rate',
  refund_requests: 'Refund request',
  organization_billing_settings: 'Business settings',
  org_units: 'Franchise',
  razorpay_payment_links: 'Payment link',
  student_kyc_reviews: 'KYC check',
  webinars: 'Webinar',
}
const words = (field: string) => field.replace(/_id$|_by$/, (m) => (m === '_by' ? ' by' : '')).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const shown = (v: string | null) => (v === null ? '(empty)' : /^\d{4}-\d{2}-\d{2}T/.test(v) ? formatDate(v, { withTime: true }) : v)
const PAGE = 25

async function load(table: string, search: string, from: string, to: string, limit: number, offset: number) {
  const { data, error } = await supabase!.rpc('list_change_history', { p_table: table || null, p_search: search.trim() || null, p_from: from || null, p_to: to || null, p_limit: limit, p_offset: offset })
  if (error) throw error
  return data as { total: number; rows: Entry[] }
}

interface Line {
  entry: Entry
  change: Change
}
const COLUMNS: ExportColumn<Line>[] = [
  { header: 'Date and time', value: (l) => formatDate(l.entry.at, { withTime: true }), width: 22 },
  { header: 'Changed by', value: (l) => l.entry.by ?? 'System', width: 20 },
  { header: 'Record', value: (l) => TABLES[l.entry.table] ?? l.entry.table, width: 16 },
  { header: 'ID', value: (l) => l.entry.ref_code ?? '', width: 11 },
  { header: 'Name', value: (l) => l.entry.label, width: 22 },
  { header: 'Action', value: (l) => (l.entry.action === 'delete' ? 'Deleted' : 'Changed'), width: 9 },
  { header: 'Field', value: (l) => words(l.change.field), width: 18 },
  { header: 'Previous', value: (l) => shown(l.change.from), width: 26 },
  { header: 'Updated', value: (l) => (l.entry.action === 'delete' ? '' : shown(l.change.to)), width: 26 },
]

/** Who changed what, when, and from what to what. Admin only. */
export function ChangeHistoryPage() {
  const [table, setTable] = useState('')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const { data, loading, error } = useAsync(() => load(table, search, from, to, PAGE, (page - 1) * PAGE), [table, search, from, to, page])
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setPage(1)
  }

  return (
    <>
      <Header title="Change History" subtitle="Previous value, new value, when and by whom" />
      <PageContainer className="max-w-4xl space-y-4">
        <SearchInput value={search} onChange={reset(setSearch)} placeholder="Search name, ID or who changed it…" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Select label="Record type" value={table} onChange={(e) => reset(setTable)(e.target.value)} options={[{ value: '', label: 'Everything' }, ...Object.entries(TABLES).map(([value, label]) => ({ value, label }))]} />
          <Input label="From" type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
          <Input label="To" type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
        </div>
        <div className="flex justify-end">
          <ExportButtons
            fileName="zinmatt-change-history"
            title="Zinmatt - Change history"
            build={async () => {
              const all = await load(table, search, from, to, 500, 0)
              const lines = all.rows.flatMap((entry) => entry.changes.map((change) => ({ entry, change })))
              return { info: [`${all.rows.length} changes`], sections: [section(COLUMNS, lines)] }
            }}
          />
        </div>
        {loading && !data ? (
          <Skeleton className="h-40 w-full rounded-2xl" />
        ) : error && !data ? (
          <EmptyState icon={History} title="Could not load the history" description={errorMessage(error) ?? 'Please try again.'} />
        ) : (data?.rows ?? []).length === 0 ? (
          <EmptyState icon={History} title="No changes" description="Changes made to records appear here." />
        ) : (
          <>
            <Card>
              <CardContent className="divide-y divide-border">
                {data!.rows.map((e) => (
                  <div key={e.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                    <p className="text-sm text-fg">
                      <span className="font-semibold">{TABLES[e.table] ?? e.table}</span>
                      {e.ref_code ? ` ${e.ref_code}` : ''}
                      {e.label ? ` · ${e.label}` : ''}
                      {e.action === 'delete' && <span className="text-danger-strong"> · deleted</span>}
                    </p>
                    <p className="text-xs text-fg-subtle">
                      {formatDate(e.at, { withTime: true })} · {e.by ?? 'System'}
                    </p>
                    <ul className="space-y-0.5">
                      {e.changes.slice(0, e.action === 'delete' ? 6 : 30).map((c) => (
                        <li key={c.field} className="break-all text-xs text-fg-muted">
                          <span className="font-medium text-fg">{words(c.field)}:</span> {shown(c.from)}
                          {e.action !== 'delete' && <> → <span className="font-medium text-fg">{shown(c.to)}</span></>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </CardContent>
            </Card>
            <ListPagination page={page} pageSize={PAGE} total={data!.total} onPageChange={setPage} />
          </>
        )}
      </PageContainer>
    </>
  )
}
