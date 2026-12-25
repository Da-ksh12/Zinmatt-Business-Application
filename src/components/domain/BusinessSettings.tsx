import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { GST_STATES, stateName } from '@/lib/gst'

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

interface Row {
  organization_id: string
  legal_name: string | null
  gstin: string | null
  address: string | null
  state_code: string | null
  sac_code: string
  gst_percent: number
  gst_inclusive: boolean
  tds_percent: number
  tds_no_pan_percent: number
  cashfree_enabled: boolean
  refund_window_hours: number
  refund_approval_tat_days: number | null
  max_discount_percent: number | null
  discount_enabled: boolean
}

async function load(): Promise<Partial<Row> & { organization_id: string }> {
  const { data: org, error: orgError } = await supabase!.from('organizations').select('id').limit(1).single()
  if (orgError) throw orgError
  const { data, error } = await supabase!.from('organization_billing_settings').select('*').eq('organization_id', (org as { id: string }).id).maybeSingle()
  if (error) throw error
  return (data as Row | null) ?? { organization_id: (org as { id: string }).id }
}

const blank = (v: unknown) => (v === null || v === undefined ? '' : String(v))

/** The numbers and details the money rules use. Admin only; the database
 * refuses anyone else. */
export function BusinessSettings() {
  const addToast = useUiStore((s) => s.addToast)
  const [refresh, setRefresh] = useState(0)
  const { data, error } = useAsync(load, [refresh])
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!data) return
    setForm({
      legal_name: blank(data.legal_name),
      gstin: blank(data.gstin),
      address: blank(data.address),
      state_code: blank(data.state_code),
      sac_code: blank(data.sac_code) || '999293',
      gst_percent: blank(data.gst_percent ?? 18),
      gst_inclusive: String(data.gst_inclusive ?? true),
      tds_percent: blank(data.tds_percent ?? 2),
      tds_no_pan_percent: blank(data.tds_no_pan_percent ?? 20),
      cashfree_enabled: String(data.cashfree_enabled ?? false),
      refund_window_hours: blank(data.refund_window_hours ?? 24),
      refund_approval_tat_days: blank(data.refund_approval_tat_days),
      max_discount_percent: blank(data.max_discount_percent),
      discount_enabled: String(data.discount_enabled ?? false),
    })
  }, [data])

  async function save() {
    if (!form || !data) return
    const gstin = form.gstin.trim().toUpperCase()
    const fail = (title: string) => addToast({ title, variant: 'danger' })
    if (gstin && !GSTIN.test(gstin)) return fail('That GSTIN looks wrong (15 characters, e.g. 29ABCDE1234F1Z5)')
    const inRange = (v: string, min: number, max: number) => v.trim() !== '' && Number(v) >= min && Number(v) <= max
    if (!inRange(form.gst_percent, 0, 40)) return fail('GST rate must be from 0 to 40')
    if (!inRange(form.tds_percent, 0, 30)) return fail('TDS rate must be from 0 to 30')
    if (!inRange(form.tds_no_pan_percent, 0, 30)) return fail('TDS without PAN must be from 0 to 30')
    if (!inRange(form.refund_window_hours, 0, 2160)) return fail('Refund window must be from 0 to 2160 hours (90 days)')
    if (form.refund_approval_tat_days.trim() && !inRange(form.refund_approval_tat_days, 1, 90)) return fail('Approval time limit must be from 1 to 90 days, or empty')
    if (form.max_discount_percent.trim() && !inRange(form.max_discount_percent, 0, 100)) return fail('Discount limit must be from 0 to 100, or empty')
    setSaving(true)
    try {
      const code = form.state_code || (gstin ? gstin.slice(0, 2) : '')
      const { error: saveError } = await supabase!.from('organization_billing_settings').upsert(
        {
          organization_id: data.organization_id,
          legal_name: form.legal_name.trim() || null,
          gstin: gstin || null,
          address: form.address.trim() || null,
          state_code: code || null,
          state_name: stateName(code) || null,
          sac_code: form.sac_code.trim() || '999293',
          gst_percent: Number(form.gst_percent),
          gst_inclusive: form.gst_inclusive === 'true',
          tds_percent: Number(form.tds_percent),
          tds_no_pan_percent: Number(form.tds_no_pan_percent),
          cashfree_enabled: form.cashfree_enabled === 'true',
          refund_window_hours: Math.round(Number(form.refund_window_hours)),
          refund_approval_tat_days: form.refund_approval_tat_days.trim() ? Math.round(Number(form.refund_approval_tat_days)) : null,
          max_discount_percent: form.max_discount_percent.trim() ? Number(form.max_discount_percent) : null,
          discount_enabled: form.discount_enabled === 'true',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'organization_id' },
      )
      if (saveError) throw saveError
      addToast({ title: 'Business settings saved', variant: 'success' })
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const bind = (key: string) => ({
    value: form?.[key] ?? '',
    onChange: (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f)),
  })

  return (
    <Card>
      <CardHeader title="Business, tax and money rules" subtitle="Used on GST bills, commission slips, refunds and discounts" />
      <CardContent>
        {error ? (
          <p className="text-sm text-danger-strong">{errorMessage(error)}</p>
        ) : !form ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Registered business name" {...bind('legal_name')} />
            <Input label="GSTIN" {...bind('gstin')} />
            <Textarea label="Business address" {...bind('address')} wrapperClassName="sm:col-span-2" />
            <Select label="State" {...bind('state_code')} options={[{ value: '', label: 'Choose a state' }, ...GST_STATES.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))]} />
            <Input label="SAC code" {...bind('sac_code')} />
            <Input label="GST rate (%)" type="number" {...bind('gst_percent')} />
            <Select label="Course fees" {...bind('gst_inclusive')} options={[{ value: 'true', label: 'Already include GST' }, { value: 'false', label: 'GST is added on top' }]} />
            <Input label="TDS on commission with PAN (%)" type="number" step="0.01" {...bind('tds_percent')} />
            <Input label="TDS on commission without PAN (%)" type="number" step="0.01" {...bind('tds_no_pan_percent')} />
            <Select label="Cashfree payment links (turn on after Cashfree approves this website)" {...bind('cashfree_enabled')} options={[{ value: 'false', label: 'Off' }, { value: 'true', label: 'On' }]} />
            <Input label="Refund window (hours from the moment of payment)" type="number" {...bind('refund_window_hours')} />
            <Input label="Close unapproved refund requests after (days, empty = never)" type="number" {...bind('refund_approval_tat_days')} />
            <Select label="Discounts after enrollment" {...bind('discount_enabled')} options={[{ value: 'false', label: 'Off (to be decided)' }, { value: 'true', label: 'On' }]} />
            <Input label="Discount associates may give (%, empty = only admin and finance), when on" type="number" {...bind('max_discount_percent')} />
            <div className="flex justify-end sm:col-span-2">
              <Button onClick={save} loading={saving}>Save business settings</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
