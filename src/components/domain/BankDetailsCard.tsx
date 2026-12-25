import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { getBankDetails, saveBankDetails } from '@/services/reports/reportService'
import { errorMessage } from '@/lib/errors'

const EMPTY = { accountHolder: '', accountNumber: '', ifsc: '', bankName: '', upiId: '', pan: '' }

/** Where an associate's commission is paid. Seen by the associate, admin and
 * finance only. */
export function BankDetailsCard({ userId }: { userId: string }) {
  const addToast = useUiStore((s) => s.addToast)
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const { data, loading, error } = useAsync(() => getBankDetails(userId), [userId, refresh])

  useEffect(() => {
    setForm(data ? (Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? ''])) as typeof EMPTY) : EMPTY)
  }, [data])

  async function save() {
    setSaving(true)
    try {
      await saveBankDetails(userId, form)
      addToast({ title: 'Bank details saved', variant: 'success' })
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save bank details', description: (errorMessage(err) ?? '').replace(/^[A-Z_]+: /, ''), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const field = (key: keyof typeof EMPTY, label: string, placeholder: string) => (
    <Input label={label} placeholder={placeholder} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
  )

  return (
    <Card>
      <CardHeader title="Bank details for commission" subtitle="Enter a bank account or a UPI ID" />
      <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {error ? (
          <p className="text-sm text-danger-strong sm:col-span-2">{errorMessage(error)}</p>
        ) : (
          <>
            {field('accountHolder', 'Account holder name', 'As on the passbook')}
            {field('accountNumber', 'Account number', '9 to 18 digits')}
            {field('ifsc', 'IFSC code', 'HDFC0001234')}
            {field('bankName', 'Bank name', 'HDFC Bank')}
            {field('upiId', 'UPI ID', 'name@bank')}
            {field('pan', 'PAN card number (required)', 'ABCDE1234F')}
            <Button onClick={save} loading={saving} disabled={loading} className="sm:col-span-2">
              Save bank details
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
