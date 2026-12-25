import { useState } from 'react'
import { IdCard, Pencil } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { Input, Textarea } from '@/components/ui/Input'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'
import { section, type ExportColumn } from '@/lib/export'
import { saveBankDetails } from '@/services/reports/reportService'
import { assignAssociateCodes, getTdsPercent, listAssociateMaster, updateAssociateMaster, type AssociateMasterRow } from '@/services/operations/operationsService'

const COLUMNS: ExportColumn<AssociateMasterRow>[] = [
  { header: 'ID', value: (r) => r.employee_code, width: 10 },
  { header: 'Name', value: (r) => r.name, width: 22 },
  { header: 'Phone', value: (r) => r.phone, width: 15 },
  { header: 'Email', value: (r) => r.email, width: 26 },
  { header: 'Status', value: (r) => r.status, width: 10 },
  { header: 'Channel', value: (r) => r.channel, width: 16 },
  { header: 'Franchise', value: (r) => r.franchise_name, width: 18 },
  { header: 'Sub-franchise', value: (r) => r.sub_franchise_name, width: 18 },
  { header: 'Joined', value: (r) => (r.joined_date ? formatDate(r.joined_date) : ''), width: 12 },
  { header: 'Born', value: (r) => (r.date_of_birth ? formatDate(r.date_of_birth) : ''), width: 12 },
  { header: 'Address', value: (r) => r.address, width: 30 },
  { header: 'TDS rate %', value: (r) => r.tds_percent, width: 10 },
  { header: 'PAN', value: (r) => r.pan, width: 12 },
  { header: 'Account holder', value: (r) => r.account_holder, width: 20 },
  { header: 'Account number', value: (r) => r.account_number, width: 18 },
  { header: 'IFSC', value: (r) => r.ifsc, width: 13 },
  { header: 'Bank', value: (r) => r.bank_name, width: 16 },
  { header: 'UPI', value: (r) => r.upi_id, width: 18 },
  { header: 'Payment link', value: (r) => r.payment_link, width: 30 },
  { header: 'Students', value: (r) => Number(r.students), total: true },
  { header: 'Leads', value: (r) => Number(r.leads), total: true },
]

/** One record per business associate: identity, place in the network, tax and
 * bank details. Admins edit; finance and franchise owners read. */
export function AssociateMasterPage() {
  const role = useOrgRole()
  const admin = role === 'admin' || role === 'super_admin'
  const addToast = useUiStore((s) => s.addToast)
  const [refresh, setRefresh] = useState(0)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<AssociateMasterRow | null>(null)
  const [assigning, setAssigning] = useState(false)
  const { data: rows, loading, error } = useAsync(() => (isSupabaseConfigured ? listAssociateMaster() : Promise.resolve([])), [refresh])

  const needle = search.trim().toLowerCase()
  const shown = (rows ?? []).filter((r) => !needle || [r.employee_code, r.name, r.phone, r.email, r.franchise_name, r.sub_franchise_name].some((v) => v?.toLowerCase().includes(needle)))
  const without = (rows ?? []).filter((r) => !r.employee_code).length

  async function assign() {
    setAssigning(true)
    try {
      const count = await assignAssociateCodes()
      addToast({ title: `${count} code${count === 1 ? '' : 's'} given`, variant: 'success' })
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not give codes', description: errorMessage(err), variant: 'danger' })
    } finally {
      setAssigning(false)
    }
  }

  return (
    <>
      <Header title="Associate Master" subtitle="Every business associate's record" />
      <PageContainer className="space-y-4">
        <SearchInput value={search} onChange={setSearch} placeholder="Search ID, name, phone or franchise…" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-fg-muted">{shown.length} associate{shown.length === 1 ? '' : 's'}</p>
          <div className="flex flex-wrap gap-2">
            {admin && without > 0 && (
              <Button size="sm" loading={assigning} onClick={assign}>
                <IdCard className="size-4" /> Give IDs to {without}
              </Button>
            )}
            <ExportButtons fileName="zinmatt-associate-master" title="Zinmatt - Business associate master" build={async () => ({ info: [`${shown.length} associates`], sections: [section(COLUMNS, shown)] })} />
          </div>
        </div>

        <Card>
          <CardContent className="divide-y divide-border">
            {loading && !rows ? (
              <Skeleton className="h-40 w-full" />
            ) : error ? (
              <EmptyState icon={IdCard} title="Could not load" description={errorMessage(error) ?? ''} />
            ) : shown.length === 0 ? (
              <EmptyState icon={IdCard} title="No associates" description="Nothing matches." />
            ) : (
              shown.map((r) => (
                <div key={r.user_id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-fg">
                      {r.name} <span className="font-normal text-fg-muted">· {r.employee_code ?? 'No ID'}</span>
                    </p>
                    <p className="text-xs text-fg-muted">{[r.phone, r.email].filter(Boolean).join(' · ')}</p>
                    <p className="text-xs text-fg-subtle">
                      {[r.channel, r.sub_franchise_name ?? r.franchise_name, r.joined_date ? `joined ${formatDate(r.joined_date)}` : null].filter(Boolean).join(' · ')}
                    </p>
                    <p className="text-xs text-fg-subtle">
                      {r.account_number ? `Bank ····${r.account_number.slice(-4)}` : r.upi_id ? `UPI ${r.upi_id}` : 'No bank details'}
                      {r.pan ? ` · PAN ${r.pan}` : ' · no PAN'} · {!r.pan ? 'higher TDS (no PAN)' : r.tds_percent != null ? `TDS ${Number(r.tds_percent)}%` : 'standard TDS'} · {r.students} students · {r.leads} leads
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={r.status === 'active' ? 'success' : 'warning'} className="capitalize">{r.status}</Badge>
                    {admin && (
                      <Button size="sm" variant="secondary" onClick={() => setEditing(r)}>
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>

      {editing && (
        <EditAssociate
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            setRefresh((k) => k + 1)
          }}
        />
      )}
    </>
  )
}

function EditAssociate({ row, onClose, onSaved }: { row: AssociateMasterRow; onClose: () => void; onSaved: () => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [busy, setBusy] = useState(false)
  const { data: standard } = useAsync(getTdsPercent, [])
  const [form, setForm] = useState({
    employeeCode: row.employee_code ?? '',
    phone: row.phone ?? '',
    address: row.address ?? '',
    joinedDate: row.joined_date ?? '',
    dateOfBirth: row.date_of_birth ?? '',
    tdsPercent: row.tds_percent == null ? '' : String(Number(row.tds_percent)),
    accountHolder: row.account_holder ?? '',
    accountNumber: row.account_number ?? '',
    ifsc: row.ifsc ?? '',
    bankName: row.bank_name ?? '',
    upiId: row.upi_id ?? '',
    pan: row.pan ?? '',
  })
  const bind = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) })
  const bankKeys = ['accountHolder', 'accountNumber', 'ifsc', 'bankName', 'upiId', 'pan'] as const
  const bankChanged = bankKeys.some((k) => form[k].trim() !== (({ accountHolder: row.account_holder, accountNumber: row.account_number, ifsc: row.ifsc, bankName: row.bank_name, upiId: row.upi_id, pan: row.pan })[k] ?? ''))

  async function save() {
    setBusy(true)
    try {
      await updateAssociateMaster(row.user_id, form)
      // Bank details have their own checks, and are only sent when changed.
      if (bankChanged) {
        await saveBankDetails(row.user_id, { accountHolder: form.accountHolder, accountNumber: form.accountNumber, ifsc: form.ifsc, bankName: form.bankName, upiId: form.upiId, pan: form.pan })
      }
      addToast({ title: 'Saved', description: row.name, variant: 'success' })
      onSaved()
    } catch (err) {
      addToast({ title: 'Could not save', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit associate"
      subtitle={row.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy}>Save</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="Associate ID" {...bind('employeeCode')} />
        <Input label="Phone" {...bind('phone')} />
        <Input label="Joining date" type="date" {...bind('joinedDate')} />
        <Input label="Date of birth" type="date" {...bind('dateOfBirth')} />
        <Textarea label="Address" {...bind('address')} wrapperClassName="sm:col-span-2" />
        <Input label="TDS rate (%) for this associate" type="number" step="0.01" placeholder={`Empty = standard rate${standard != null ? ` (${standard}%)` : ''}`} {...bind('tdsPercent')} wrapperClassName="sm:col-span-2" />
        <p className="text-sm font-semibold text-fg sm:col-span-2">Bank and tax</p>
        <Input label="Account holder" {...bind('accountHolder')} />
        <Input label="Account number" {...bind('accountNumber')} />
        <Input label="IFSC" {...bind('ifsc')} />
        <Input label="Bank name" {...bind('bankName')} />
        <Input label="UPI ID" {...bind('upiId')} />
        <Input label="PAN" {...bind('pan')} />
      </div>
    </Modal>
  )
}
