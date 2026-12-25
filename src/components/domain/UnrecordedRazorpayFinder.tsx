import { useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { supabase } from '@/lib/supabaseClient'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { formatCurrency, formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

interface Found {
  payment_id: string
  amount: number
  paid_at: string
  name: string
  phone: string
  email: string
}

/** A student says they paid and it is not here: search what Razorpay reported
 * and add it to the right associate. */
export function UnrecordedRazorpayFinder({ onRecorded }: { onRecorded: () => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Found[] | null>(null)
  const [associateId, setAssociateId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { data: roster } = useAsync(() => (open ? getAssociateRoster() : Promise.resolve([])), [open])

  async function search() {
    setBusy('search')
    try {
      const { data, error } = await supabase!.rpc('find_unrecorded_razorpay', { p_search: query })
      if (error) throw error
      setResults((data ?? []) as Found[])
    } catch (err) {
      addToast({ title: 'Could not search', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  async function add(found: Found) {
    if (!associateId) {
      addToast({ title: 'Choose the associate first', variant: 'danger' })
      return
    }
    if (!window.confirm(`Add ${formatCurrency(found.amount)} from ${found.name || found.phone} to this associate?`)) return
    setBusy(found.payment_id)
    try {
      const { error } = await supabase!.rpc('record_unrecorded_razorpay', { p_payment_id: found.payment_id, p_associate_id: associateId })
      if (error) throw error
      addToast({ title: 'Payment added', description: 'It is matched to the student automatically when the phone number is known.', variant: 'success' })
      setResults((list) => (list ?? []).filter((r) => r.payment_id !== found.payment_id))
      onRecorded()
    } catch (err) {
      addToast({ title: 'Could not add the payment', description: (errorMessage(err) ?? '').replace(/^[A-Z_]+: /, ''), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  if (!open) {
    return (
      <div className="flex justify-end">
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          A Razorpay payment is missing?
        </Button>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader
        title="Find a missing Razorpay payment"
        subtitle="Search by the payer's phone, name, email or the Razorpay payment id"
        action={
          <button type="button" onClick={() => setOpen(false)} className="text-xs font-medium text-fg-muted hover:underline">
            Close
          </button>
        }
      />
      <CardContent className="space-y-3">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            search()
          }}
        >
          <Input label="Phone, name, email or payment id" value={query} onChange={(e) => setQuery(e.target.value)} wrapperClassName="flex-1" />
          <Button type="submit" loading={busy === 'search'}>
            Search
          </Button>
        </form>
        {results !== null && results.length === 0 && <p className="text-sm text-fg-muted">Nothing found. Use at least 6 digits or 4 letters.</p>}
        {results !== null && results.length > 0 && (
          <>
            <Select
              label="Add to associate"
              value={associateId}
              onChange={(e) => setAssociateId(e.target.value)}
              options={[{ value: '', label: 'Select an associate' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]}
            />
            <div className="divide-y divide-border">
              {results.map((r) => (
                <div key={r.payment_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-fg">
                      {formatCurrency(Number(r.amount))} · {r.name || 'No name'}
                    </p>
                    <p className="truncate text-xs text-fg-muted">
                      {r.phone} · {formatDate(r.paid_at, { withTime: true })} · {r.payment_id}
                    </p>
                  </div>
                  <Button size="sm" loading={busy === r.payment_id} onClick={() => add(r)}>
                    Add
                  </Button>
                </div>
              ))}
            </div>
            <p className="text-xs text-fg-subtle">The Razorpay account also takes money for other things. Add only a payment you know is yours.</p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
