import { useState } from 'react'
import { Percent } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getCommissionDefaultRate, setCommissionDefaultRate } from '@/services/finance/financeService'
import { getCourseRates, setCourseRate } from '@/services/reports/reportService'
import { getTdsPercent, setTdsPercent } from '@/services/operations/operationsService'
import { listCourses } from '@/services/courses/courseService'
import { formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

/** Admin-only: the org-wide default commission percentage (brief section 1).
 * Never mutated in place -- set_commission_default_rate deactivates the old
 * rule and inserts a new one, so this rule's own created_at/created_by IS
 * the "when/who changed it" history, and every commission already
 * calculated at the old rate keeps its own frozen amount regardless of what
 * happens here (brief section 2). */
export function AdminCommissionSettings() {
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [rateInput, setRateInput] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const { data: rule, loading } = useAsync(() => (isSupabaseConfigured ? getCommissionDefaultRate() : Promise.resolve(null)), [refreshKey])

  async function handleSave() {
    const rate = Number(rateInput)
    if (rateInput.trim() === '' || Number.isNaN(rate) || rate < 0 || rate > 100) {
      addToast({ title: 'Enter a valid percentage', description: 'Commission rate must be a number between 0 and 100.', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      await setCommissionDefaultRate(rate)
      addToast({ title: 'Commission rate updated', description: `New associate revenue will now use ${rate}%. Past commissions are unaffected.`, variant: 'success' })
      setRateInput('')
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not update commission rate', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Header title="Commission Settings" subtitle="The default percentage applied to every associate's eligible revenue" />
      <PageContainer className="max-w-xl space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Percent} title="Requires Supabase" description="Commission settings need a real backend connection." />
        ) : loading ? (
          <Skeleton className="h-40 w-full rounded-2xl" />
        ) : (
          <>
            <Card>
              <CardHeader title="Current Rate" />
              <CardContent>
                <p className="text-4xl font-semibold tracking-tight text-fg">{rule ? `${Number(rule.rate)}%` : '—'}</p>
                {rule && (
                  <p className="mt-2 text-sm text-fg-muted">
                    Set {formatDate(rule.createdAt, { withTime: true })}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader title="Change Commission Rate" subtitle="Applies to every payment recorded from now on -- historical commissions never change." />
              <CardContent className="space-y-4">
                <Input
                  label="New Commission Rate (%)"
                  type="number"
                  placeholder="40"
                  min={0}
                  max={100}
                  value={rateInput}
                  onChange={(e) => setRateInput(e.target.value)}
                />
                <Button onClick={handleSave} loading={submitting} className="w-full">
                  Save Rate
                </Button>
              </CardContent>
            </Card>
            <TdsRate />
            <CourseRates defaultRate={rule ? Number(rule.rate) : null} />
          </>
        )}
      </PageContainer>
    </>
  )
}

/** The standard TDS rate taken off every commission payout. An associate can have
 * their own rate instead (Associate Master). Past payouts keep the rate they used. */
function TdsRate() {
  const addToast = useUiStore((s) => s.addToast)
  const [refresh, setRefresh] = useState(0)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: current } = useAsync(getTdsPercent, [refresh])

  async function save() {
    const value = Number(input)
    if (input.trim() === '' || Number.isNaN(value) || value < 0 || value > 30) {
      addToast({ title: 'Enter a TDS rate from 0 to 30', variant: 'danger' })
      return
    }
    setBusy(true)
    try {
      await setTdsPercent(value)
      addToast({ title: `Standard TDS rate is now ${value}%`, description: 'It applies to payouts made from now on.', variant: 'success' })
      setInput('')
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save the TDS rate', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="TDS on commission" subtitle="Taken off each payout. An associate with their own rate (set in Associate Master) uses that instead." />
      <CardContent className="space-y-4">
        <p className="text-sm text-fg-muted">
          Standard rate now: <span className="text-lg font-semibold text-fg">{current ?? '…'}%</span>
        </p>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Input label="New standard TDS rate (%)" type="number" step="0.01" min={0} max={30} value={input} onChange={(e) => setInput(e.target.value)} />
          </div>
          <Button onClick={save} loading={busy} disabled={!input.trim()}>
            Save TDS rate
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** A course can earn its own percentage; the rest use the default above. */
function CourseRates({ defaultRate }: { defaultRate: number | null }) {
  const addToast = useUiStore((s) => s.addToast)
  const [refresh, setRefresh] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const { data: courses } = useAsync(() => listCourses(), [])
  const { data: rates } = useAsync(() => getCourseRates(), [refresh])

  async function save(courseId: string, name: string, rate: number | null) {
    if (rate !== null && (Number.isNaN(rate) || rate < 0 || rate > 100)) {
      addToast({ title: 'Enter a percentage from 0 to 100', variant: 'danger' })
      return
    }
    setBusy(courseId)
    try {
      await setCourseRate(courseId, rate)
      addToast({ title: rate === null ? `${name} now uses the default` : `${name} now earns ${rate}%`, description: 'Past commissions are unchanged.', variant: 'success' })
      setDrafts((d) => ({ ...d, [courseId]: '' }))
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save the rate', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader title="Rate by course" subtitle="Applies to payments recorded from now on" />
      <CardContent className="divide-y divide-border">
        {(courses ?? []).length === 0 && <p className="text-sm text-fg-muted">No courses yet.</p>}
        {(courses ?? []).map((c) => {
          const own = rates?.[c.id]
          return (
            <div key={c.id} className="flex flex-wrap items-end justify-between gap-3 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-fg">{c.name}</p>
                <p className="text-xs text-fg-muted">{own !== undefined ? `${own}% (own rate)` : `${defaultRate ?? '—'}% (default)`}</p>
              </div>
              <div className="flex items-end gap-2">
                <div className="w-24">
                  <Input label="New %" type="number" min={0} max={100} value={drafts[c.id] ?? ''} onChange={(e) => setDrafts((d) => ({ ...d, [c.id]: e.target.value }))} />
                </div>
                <Button size="sm" loading={busy === c.id} disabled={!drafts[c.id]} onClick={() => save(c.id, c.name, Number(drafts[c.id]))}>
                  Save
                </Button>
                {own !== undefined && (
                  <Button size="sm" variant="secondary" onClick={() => save(c.id, c.name, null)}>
                    Use default
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
