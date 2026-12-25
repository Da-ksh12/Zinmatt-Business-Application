import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Input'
import { SearchInput } from '@/components/ui/SearchInput'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { ExportButtons } from '@/components/domain/ExportButtons'
import { DateRangeFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { useOrgRole } from '@/hooks/useOrgRole'
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'
import { section, type ExportColumn } from '@/lib/export'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { getCommissionStatement } from '@/services/reports/reportService'
import { mockApi } from '@/services/mockApi'
import {
  getCommissionBreakup,
  listAllBatches,
  listAssociateMaster,
  listGstInvoices,
  listPayouts,
  runReport,
  tdsByMonth,
  type ReportRow,
} from '@/services/operations/operationsService'

type Kind = 'text' | 'money' | 'num' | 'date' | 'bool' | 'method' | 'status'
interface Column {
  key: string
  header: string
  kind?: Kind
  total?: boolean
}

interface Filters {
  dateFrom?: string
  dateTo?: string
  associateId?: string
  courseId?: string
  batchId?: string
}

type Audience = 'everyone' | 'staff' | 'not_finance' | 'commission' | 'tools'

interface Report {
  id: string
  label: string
  group: string
  columns: Column[]
  /** Which filters mean something for this report. */
  filters: ('date' | 'associate' | 'course' | 'batch')[]
  dateLabel?: string
  who: Audience
  load: (f: Filters) => Promise<ReportRow[]>
}

const t = (key: string, header: string): Column => ({ key, header })
const money = (key: string, header: string, total = true): Column => ({ key, header, kind: 'money', total })
const num = (key: string, header: string, total = true): Column => ({ key, header, kind: 'num', total })
const date = (key: string, header: string): Column => ({ key, header, kind: 'date' })
const yes = (key: string, header: string): Column => ({ key, header, kind: 'bool' })
const db = (id: string) => (f: Filters) => runReport(id, f)
const rows = <T,>(list: T[]) => list as unknown as ReportRow[]

const who = [t('name', 'Student'), t('phone', 'Phone')]

const REPORTS: Report[] = [
  {
    id: 'students', label: 'Student-wise', group: 'Students', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Enrolled', load: db('students'),
    columns: [...who, t('email', 'Email'), t('associate_name', 'Associate'), t('courses', 'Courses'), date('enrolled_date', 'Enrolled'), money('course_fee', 'Fee'), money('discount', 'Discount'), money('paid', 'Paid'), money('refunded', 'Refunded'), money('balance', 'Balance'), { key: 'kyc_status', header: 'KYC', kind: 'status' }],
  },
  {
    id: 'batches', label: 'Batch-wise', group: 'Students', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Enrolled', load: db('batches'),
    columns: [t('course_name', 'Product'), t('batch_name', 'Batch'), t('timing', 'Timing'), date('start_date', 'Starts'), num('students', 'Students'), money('course_fee', 'Fee'), money('discount', 'Discount'), money('paid', 'Collected'), money('refunded', 'Refunded'), money('balance', 'Balance')],
  },
  {
    id: 'enrollments', label: 'Students in each batch', group: 'Students', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Enrolled', load: db('enrollments'),
    columns: [t('course_name', 'Product'), t('batch_name', 'Batch'), t('timing', 'Timing'), ...who, t('associate_name', 'Associate'), date('enrolled_date', 'Enrolled'), money('course_fee', 'Fee'), money('paid', 'Paid'), money('balance', 'Balance'), { key: 'status', header: 'Status', kind: 'status' }],
  },
  {
    id: 'timings', label: 'Batch timing-wise', group: 'Students', who: 'everyone', filters: ['date', 'associate', 'course'], dateLabel: 'Enrolled', load: db('timings'),
    columns: [t('timing', 'Timing'), num('batches', 'Batches'), num('students', 'Students'), money('course_fee', 'Fee'), money('paid', 'Collected'), money('balance', 'Balance')],
  },
  {
    id: 'products', label: 'Product-wise', group: 'Students', who: 'everyone', filters: ['date', 'associate'], dateLabel: 'Enrolled', load: db('products'),
    columns: [t('course_name', 'Product'), num('students', 'Students'), money('list_fee', 'List price'), money('discount', 'Discount'), money('course_fee', 'Fee'), money('paid', 'Collected'), money('refunded', 'Refunded'), money('balance', 'Balance'), money('commission', 'Commission')],
  },
  {
    id: 'discounts', label: 'Discounts given', group: 'Students', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Enrolled', load: db('discounts'),
    columns: [date('discount_date', 'Date'), ...who, t('course_name', 'Product'), t('associate_name', 'Associate'), money('list_fee', 'List price'), money('discount', 'Discount'), num('percent', '%', false), money('course_fee', 'Fee'), t('reason', 'Reason'), t('given_by', 'Given by')],
  },
  {
    id: 'transfers', label: 'Batch transfers', group: 'Students', who: 'not_finance', filters: ['date'], load: db('transfers'),
    columns: [date('at', 'Date'), ...who, t('course_name', 'Product'), t('from_batch', 'From'), t('from_timing', 'Old timing'), t('to_batch', 'To'), t('to_timing', 'New timing'), t('reason', 'Reason'), t('moved_by', 'Moved by')],
  },
  {
    id: 'kyc', label: 'KYC status', group: 'Students', who: 'everyone', filters: ['associate'], load: db('kyc'),
    columns: [...who, t('associate_name', 'Associate'), yes('aadhaar', 'Aadhaar'), yes('pan', 'PAN'), { key: 'status', header: 'Status', kind: 'status' }],
  },
  {
    id: 'tools', label: 'Tools issuance', group: 'Students', who: 'tools', filters: ['date', 'associate', 'course'], load: db('tools'),
    columns: [...who, t('course_name', 'Product'), t('associate_name', 'Associate'), { key: 'status', header: 'Status', kind: 'status' }, date('eligible_on', 'Eligible'), date('requested_on', 'Requested'), date('issued_on', 'Issued'), t('issued_items', 'Items'), t('issue_reference', 'Serial / ref'), t('issued_by', 'Issued by')],
  },
  {
    id: 'ledger', label: 'Payment ledger (all students)', group: 'Money', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], load: db('ledger'),
    columns: [date('at', 'Date'), t('type', 'Type'), ...who, t('course_name', 'Product'), t('batch_name', 'Batch'), money('amount', 'Amount', false), { key: 'method', header: 'Mode', kind: 'method' }, t('reference', 'Reference'), t('associate_name', 'Associate'), t('recorded_by', 'Recorded by')],
  },
  {
    id: 'due', label: 'Dues (all open)', group: 'Money', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Due date', load: db('due'),
    columns: [date('due_date', 'Due'), ...who, t('course_name', 'Product'), t('batch_name', 'Batch'), t('associate_name', 'Associate'), t('type', 'Type'), money('amount', 'Amount'), num('days_overdue', 'Days late', false), t('last_note', 'Last note')],
  },
  {
    id: 'missed', label: 'Missed collections', group: 'Money', who: 'everyone', filters: ['date', 'associate', 'course', 'batch'], dateLabel: 'Due date', load: db('missed'),
    columns: [date('due_date', 'Was due'), ...who, t('course_name', 'Product'), t('batch_name', 'Batch'), t('associate_name', 'Associate'), t('type', 'Type'), money('amount', 'Amount'), num('days_overdue', 'Days late', false), t('last_note', 'Last note')],
  },
  {
    id: 'refunds', label: 'Refunds and approvals', group: 'Money', who: 'everyone', filters: ['date'], load: db('refunds'),
    columns: [date('at', 'Asked'), ...who, t('course_name', 'Product'), t('associate_name', 'Associate'), money('amount', 'Amount'), { key: 'status', header: 'Status', kind: 'status' }, t('after_window', 'After window'), t('requested_by', 'Asked by'), t('associate_approval', 'Associate approval'), date('associate_approved_at', 'Associate approved on'), t('approved_by', 'Admin approval'), date('approved_at', 'Approved on'), t('transferred_by', 'Finance transfer'), date('transferred_at', 'Transferred on'), t('transfer_ref', 'Transfer ref'), t('reason', 'Reason'), t('close_note', 'Note')],
  },
  {
    id: 'gst', label: 'GST bills', group: 'Money', who: 'everyone', filters: ['date'], load: async (f) => rows((await listGstInvoices(undefined, f.dateFrom, f.dateTo)).map((g) => ({ ...g, status: g.cancelled_at ? 'cancelled' : 'issued', taxable: g.cancelled_at ? 0 : g.taxable, cgst: g.cancelled_at ? 0 : g.cgst, sgst: g.cancelled_at ? 0 : g.sgst, igst: g.cancelled_at ? 0 : g.igst, total: g.cancelled_at ? 0 : g.total }))),
    columns: [date('invoice_date', 'Date'), t('invoice_number', 'Bill no.'), t('customer_name', 'Customer'), t('customer_gstin', 'Customer GSTIN'), t('place_state_code', 'State'), t('sac_code', 'SAC'), num('gst_percent', 'Rate %', false), money('taxable', 'Taxable'), money('cgst', 'CGST'), money('sgst', 'SGST'), money('igst', 'IGST'), money('total', 'Total'), { key: 'status', header: 'Status', kind: 'status' }],
  },
  {
    id: 'statement', label: 'Commission statement', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Payment date',
    load: async (f) => rows((await getCommissionStatement(f)).rows),
    columns: [t('name', 'Associate'), t('employeeCode', 'ID'), t('channel', 'Channel'), num('students', 'Students'), money('received', 'Received'), money('refunded', 'Refunded'), money('revenue', 'Revenue'), money('commission', 'Commission'), money('tds', 'TDS on it'), money('transferred', 'Paid (gross)'), money('tdsDeducted', 'TDS deducted'), money('netPaid', 'Net paid'), money('pending', 'Unpaid'), t('accountNumber', 'Account'), t('ifsc', 'IFSC'), t('pan', 'PAN')],
  },
  {
    id: 'breakup', label: 'Commission break-up', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Payment date',
    load: async (f) => rows(await getCommissionBreakup(f.dateFrom, f.dateTo, f.associateId)),
    columns: [date('paid_on', 'Payment date'), t('associate_name', 'Associate'), t('student_name', 'Student'), t('course_name', 'Product'), t('batch_name', 'Batch'), money('payment_amount', 'Payment'), money('refunded', 'Refunded'), num('rate', 'Rate %', false), money('commission', 'Commission'), money('paid', 'Paid'), money('unpaid', 'Unpaid'), { key: 'status', header: 'Status', kind: 'status' }],
  },
  {
    id: 'commission_products', label: 'Commission by product', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Payment date', load: db('commission_products'),
    columns: [t('course_name', 'Product'), num('payments', 'Payments'), money('revenue', 'Revenue'), money('commission', 'Commission'), money('paid', 'Paid'), money('unpaid', 'Unpaid')],
  },
  {
    id: 'payouts', label: 'Payouts', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Paid on',
    load: async (f) => rows(await listPayouts(f.dateFrom, f.dateTo, f.associateId)),
    columns: [date('paid_at', 'Date'), t('slip_number', 'Slip'), t('associate_name', 'Associate'), t('associate_code', 'ID'), money('gross_amount', 'Gross'), money('tds_amount', 'TDS'), money('net_amount', 'Net'), { key: 'method', header: 'Mode', kind: 'method' }, t('reference', 'Reference'), t('paid_by_name', 'Paid by')],
  },
  {
    id: 'tds', label: 'TDS - each payout', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Paid on',
    load: async (f) => rows((await listPayouts(f.dateFrom, f.dateTo, f.associateId)).map((p) => ({ ...p, pan: p.pan ?? 'Not recorded' }))),
    columns: [t('associate_name', 'Associate'), t('associate_code', 'ID'), t('pan', 'PAN'), date('paid_at', 'Payout date'), money('gross_amount', 'Gross payout'), num('tds_rate', 'TDS rate %', false), money('tds_amount', 'TDS'), money('net_amount', 'Net payout'), t('slip_number', 'Slip'), { key: 'method', header: 'Mode', kind: 'method' }, t('reference', 'Reference')],
  },
  {
    id: 'tds_monthly', label: 'TDS - month by month', group: 'Commission', who: 'commission', filters: ['date', 'associate'], dateLabel: 'Paid on',
    load: async (f) => rows((await tdsByMonth(f.dateFrom, f.dateTo, f.associateId)).map((m) => ({ ...m, pan: m.pan ?? 'Not recorded' }))),
    columns: [t('month', 'Month'), t('associate_name', 'Associate'), t('associate_code', 'ID'), t('pan', 'PAN'), num('payouts', 'Payouts'), money('gross_amount', 'Gross payout'), money('tds_amount', 'TDS'), money('net_amount', 'Net payout')],
  },
  {
    id: 'associates', label: 'Associate master data', group: 'Business', who: 'staff', filters: [], load: async () => rows(await listAssociateMaster()),
    columns: [t('employee_code', 'ID'), t('name', 'Name'), t('phone', 'Phone'), t('email', 'Email'), { key: 'status', header: 'Status', kind: 'status' }, t('channel', 'Channel'), t('franchise_name', 'Franchise'), t('sub_franchise_name', 'Sub-franchise'), date('joined_date', 'Joined'), date('date_of_birth', 'Born'), t('address', 'Address'), t('pan', 'PAN'), t('account_holder', 'Account holder'), t('account_number', 'Account'), t('ifsc', 'IFSC'), t('bank_name', 'Bank'), t('upi_id', 'UPI'), t('payment_link', 'Payment link'), num('students', 'Students'), num('leads', 'Leads')],
  },
  {
    id: 'leads', label: 'Leads', group: 'Business', who: 'not_finance', filters: ['date', 'associate'], dateLabel: 'Added', load: db('leads'),
    columns: [date('created_at', 'Added'), t('name', 'Name'), t('phone', 'Phone'), t('email', 'Email'), { key: 'status', header: 'Status', kind: 'status' }, { key: 'temperature', header: 'Temperature', kind: 'status' }, t('source', 'Source'), t('associate_name', 'Associate'), date('last_contact_at', 'Last contact'), date('next_follow_up_at', 'Next follow-up'), num('call_attempts', 'Calls')],
  },
  {
    id: 'webinars', label: 'Webinars', group: 'Business', who: 'not_finance', filters: [], load: async () => rows(await mockApi.listWebinars()),
    columns: [t('title', 'Title'), t('batch', 'Batch'), date('date', 'Date'), { key: 'status', header: 'Status', kind: 'status' }, num('registered', 'Registered'), num('interested', 'Interested'), num('converted', 'Converted'), money('revenue', 'Revenue')],
  },
]

function allowed(report: Report, role: string): boolean {
  if (role === 'tools_department') return report.who === 'tools'
  const staff = role === 'admin' || role === 'super_admin' || role === 'finance' || role === 'franchise' || role === 'sub_franchise'
  if (report.who === 'staff') return staff
  if (report.who === 'not_finance') return role !== 'finance'
  return true
}

function text(value: ReportRow[string], kind: Kind | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  if (kind === 'money') return formatCurrency(Number(value))
  if (kind === 'date') return formatDate(String(value))
  if (kind === 'bool') return value ? 'Yes' : 'No'
  if (kind === 'method') return paymentModeLabel(String(value))
  if (kind === 'status') return String(value).replace(/_/g, ' ')
  return String(value)
}

const exportColumns = (columns: Column[]): ExportColumn<ReportRow>[] =>
  columns.map((c) => ({
    header: c.header,
    total: c.total,
    value: (r) => (c.kind === 'money' || c.kind === 'num' ? (r[c.key] === null || r[c.key] === undefined ? null : Number(r[c.key])) : text(r[c.key], c.kind)),
    width: c.kind === 'money' || c.kind === 'num' ? 12 : 18,
  }))

const coursesOf = async () => {
  const { data } = await supabase!.from('courses').select('id, name').order('name')
  return (data ?? []) as { id: string; name: string }[]
}

const PAGE = 100

export function ReportsPage() {
  const role = useOrgRole()
  const basePath = useBasePath()
  const available = REPORTS.filter((r) => allowed(r, role))
  const [id, setId] = useState('')
  const report = available.find((r) => r.id === id) ?? available[0]
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [associateId, setAssociateId] = useState('')
  const [courseId, setCourseId] = useState('')
  const [batchId, setBatchId] = useState('')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(PAGE)

  const hierarchy = role !== 'associate' && role !== 'tools_department' && role !== ''
  const { data: roster } = useAsync(() => (hierarchy ? getAssociateRoster() : Promise.resolve([])), [hierarchy])
  const { data: courses } = useAsync(coursesOf, [])
  const { data: batches } = useAsync(listAllBatches, [])

  const uses = (f: Report['filters'][number]) => report?.filters.includes(f) ?? false
  const range = presetToRange(preset, custom)
  const filters: Filters = {
    dateFrom: uses('date') ? range.from : undefined,
    dateTo: uses('date') ? range.to : undefined,
    associateId: uses('associate') && hierarchy ? associateId || undefined : undefined,
    courseId: uses('course') ? courseId || undefined : undefined,
    batchId: uses('batch') ? batchId || undefined : undefined,
  }
  const key = [report?.id, filters.dateFrom, filters.dateTo, filters.associateId, filters.courseId, filters.batchId]
  const { data, loading, error } = useAsync(async () => ({ id: report?.id, rows: report && isSupabaseConfigured ? await report.load(filters) : [] }), key)

  // Never draw one report's rows under another's headings while loading.
  const current = data && data.id === report?.id ? data.rows : undefined
  const matching = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle || !report) return current ?? []
    return (current ?? []).filter((r) => report.columns.some((c) => text(r[c.key], c.kind).toLowerCase().includes(needle)))
  }, [current, search, report])

  if (!report) {
    return (
      <>
        <Header title="Reports" />
        <PageContainer>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  const totals = report.columns.filter((c) => c.total && c.kind === 'money').map((c) => ({ label: c.header, value: matching.reduce((s, r) => s + Number(r[c.key] ?? 0), 0) }))
  const groups = [...new Set(available.map((r) => r.group))]
  const info = () => [
    ...(filters.dateFrom || filters.dateTo ? [`${report.dateLabel ?? 'Date'}: ${filters.dateFrom ?? 'start'} to ${filters.dateTo ?? 'today'}`] : []),
    `${matching.length} rows`,
  ]

  return (
    <>
      <Header title="Reports" subtitle="Choose a report, narrow it down, download it" />
      <PageContainer className="space-y-4">
        <Card>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="report" className="text-sm font-medium text-fg">Report</label>
              <select
                id="report"
                value={report.id}
                onChange={(e) => {
                  setId(e.target.value)
                  setSearch('')
                  setShown(PAGE)
                }}
                className="h-10 rounded-[10px] border border-border bg-surface px-3 text-sm text-fg"
              >
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {available.filter((r) => r.group === g).map((r) => (
                      <option key={r.id} value={r.id}>{r.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {uses('date') && <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />}
            {uses('associate') && hierarchy && (
              <Select label="Associate" value={associateId} onChange={(e) => setAssociateId(e.target.value)} options={[{ value: '', label: 'All associates' }, ...(roster ?? []).map((a) => ({ value: a.associateId, label: a.name }))]} />
            )}
            {uses('course') && (
              <Select
                label="Product"
                value={courseId}
                onChange={(e) => {
                  setCourseId(e.target.value)
                  setBatchId('')
                }}
                options={[{ value: '', label: 'All products' }, ...(courses ?? []).map((c) => ({ value: c.id, label: c.name }))]}
              />
            )}
            {uses('batch') && (
              <Select label="Batch" value={batchId} onChange={(e) => setBatchId(e.target.value)} options={[{ value: '', label: 'All batches' }, ...(batches ?? []).filter((b) => !courseId || b.courseId === courseId).map((b) => ({ value: b.id, label: b.timing ? `${b.name} · ${b.timing}` : b.name }))]} />
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="sm:w-80">
            <SearchInput value={search} onChange={(v) => { setSearch(v); setShown(PAGE) }} placeholder="Search in this report…" />
          </div>
          <ExportButtons
            fileName={`zinmatt-${report.id}`}
            title={`Zinmatt - ${report.label}`}
            build={async () => ({ info: info(), sections: [section(exportColumns(report.columns), matching)] })}
          />
        </div>

        {current && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            <div className="shrink-0 rounded-xl border border-border bg-surface px-3.5 py-2">
              <p className="text-xs text-fg-muted">Rows</p>
              <p className="text-sm font-semibold text-fg">{matching.length}</p>
            </div>
            {totals.map((total) => (
              <div key={total.label} className="shrink-0 rounded-xl border border-border bg-surface px-3.5 py-2">
                <p className="text-xs text-fg-muted">{total.label}</p>
                <p className="text-sm font-semibold text-fg">{formatCurrency(total.value)}</p>
              </div>
            ))}
          </div>
        )}

        <Card>
          <CardContent>
            {error && !loading ? (
              <EmptyState icon={FileText} title="Could not load this report" description={errorMessage(error) ?? ''} />
            ) : !current ? (
              <Skeleton className="h-48 w-full" />
            ) : matching.length === 0 ? (
              <EmptyState icon={FileText} title="No records" description="Nothing matches these filters." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-fg-subtle">
                      {report.columns.map((c) => (
                        <th key={c.key} className={`whitespace-nowrap py-2 pr-4 font-medium ${c.kind === 'money' || c.kind === 'num' ? 'text-right' : ''}`}>{c.header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matching.slice(0, shown).map((r, i) => (
                      <tr key={i} className="border-b border-border last:border-0">
                        {report.columns.map((c) => (
                          <td key={c.key} className={`max-w-[16rem] truncate whitespace-nowrap py-2 pr-4 ${c.kind === 'money' || c.kind === 'num' ? 'text-right text-fg' : 'text-fg-muted'} ${c.kind === 'status' ? 'capitalize' : ''}`} title={text(r[c.key], c.kind)}>
                            {c.key === 'name' && r.student_id ? (
                              <Link to={`${basePath}/students/${r.student_id}`} className="font-medium text-fg hover:underline">{text(r[c.key], c.kind)}</Link>
                            ) : (
                              text(r[c.key], c.kind)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {matching.length > shown && (
                  <Button variant="ghost" className="mt-2 w-full" onClick={() => setShown((n) => n + PAGE)}>
                    Show more ({matching.length - shown} left). Downloads include every row.
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
