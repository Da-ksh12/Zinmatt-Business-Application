import { useRefCodes } from '@/hooks/useRefCodes'
import { listAllBatches } from '@/services/operations/operationsService'
﻿import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GraduationCap } from 'lucide-react'
import { SearchInput } from '@/components/ui/SearchInput'
import { Select } from '@/components/ui/Input'
import { Avatar } from '@/components/ui/Avatar'
import { Metric } from '@/components/ui/Metric'
import { Badge } from '@/components/ui/Badge'
import { ToolsTimeBadge } from '@/components/domain/ToolsTimeBadge'
import { RefundBadge } from '@/components/domain/RefundBadge'
import { DataList, ListPagination, type ListColumn } from '@/components/domain/list/DataList'
import { DateRangeFilter, HierarchyFilter, presetToRange, type DatePreset } from '@/components/domain/list/ListFilterBar'
import { KycStatusChip, PaymentStatusChip } from '@/components/domain/list/ListBadges'
import { canSeeHierarchyFilters, usePagedList } from '@/components/domain/list/usePagedList'
import { listEnrolledStudents, type EnrolledStudentFilters, type EnrolledStudentRow } from '@/services/lists/listService'
import { listCourses } from '@/services/courses/courseService'
import { useAsync } from '@/hooks/useAsync'
import { formatCurrency, formatDate } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { useOrgRole } from '@/hooks/useOrgRole'
import { FilterGrid } from '@/components/domain/list/FilterGrid'

const PAYMENT_OPTIONS = [
  { value: '', label: 'All payments' },
  { value: 'paid', label: 'Paid' },
  { value: 'partial', label: 'Partial' },
  { value: 'pending', label: 'Pending' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'refunded', label: 'Refunded' },
]
const KYC_OPTIONS = [
  { value: '', label: 'All KYC' },
  { value: 'verified', label: 'Approved' },
  { value: 'submitted', label: 'Waiting for associate' },
  { value: 'awaiting_admin', label: 'Waiting for admin' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'incomplete', label: 'Incomplete' },
  { value: 'pending', label: 'Pending' },
]
const TOOLS_OPTIONS = [
  { value: '', label: 'All tools' },
  { value: 'eligible', label: 'Tools time' },
  { value: 'requested', label: 'Requested' },
  { value: 'provided', label: 'Provided' },
]
const REFUND_OPTIONS = [
  { value: '', label: 'All refunds' },
  { value: 'none', label: 'Not refunded' },
  { value: 'partially_refunded', label: 'Partially refunded' },
  { value: 'refunded', label: 'Fully refunded' },
]

/** Student list-first view: opens already showing every student the caller
 * is authorized to see (RLS decides the set), with fee/paid/remaining and
 * the KYC, tools and refund status on every row. Row click -> the existing
 * Student Profile. */
export function EnrolledStudentsList({
  showHierarchy,
  showAssociate = true,
  fixedAssociateId,
  rowBasePath,
  compact,
  refreshToken = 0,
}: {
  showHierarchy: boolean
  showAssociate?: boolean
  fixedAssociateId?: string
  rowBasePath: string
  compact?: boolean
  refreshToken?: number
}) {
  const navigate = useNavigate()
  const orgRole = useOrgRole()
  const [search, setSearch] = useState('')
  const [preset, setPreset] = useState<DatePreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [hier, setHier] = useState(() => {
    const q = new URLSearchParams(window.location.search)
    return { mainFranchiseId: q.get('main') ?? '', subFranchiseId: q.get('sub') ?? '', associateId: q.get('associate') ?? '' }
  })
  const [courseId, setCourseId] = useState('')
  const [batchId, setBatchId] = useState('')
  const [timing, setTiming] = useState('')
  const { data: batches } = useAsync(() => (isSupabaseConfigured ? listAllBatches() : Promise.resolve([])), [])
  const timings = [...new Set((batches ?? []).map((b) => b.timing).filter((t): t is string => Boolean(t)))].sort()
  const [paymentStatus, setPaymentStatus] = useState('')
  const [kycStatus, setKycStatus] = useState('')
  const [toolsStatus, setToolsStatus] = useState('')
  const [refundStatus, setRefundStatus] = useState('')

  const { data: courses } = useAsync(() => (isSupabaseConfigured ? listCourses() : Promise.resolve([])), [])
  const range = presetToRange(preset, custom)

  const associateScope = fixedAssociateId || hier.associateId || undefined
  const deps = [
    fixedAssociateId ?? '',
    range.from ?? '',
    range.to ?? '',
    hier.mainFranchiseId,
    hier.subFranchiseId,
    hier.associateId,
    courseId,
    batchId,
    timing,
    paymentStatus,
    kycStatus,
    toolsStatus,
    refundStatus,
    search,
    refreshToken,
  ]

  const { rows, total, loading, page, setPage } = usePagedList(
    (p) => {
      const filters: EnrolledStudentFilters = {
        search: search || undefined,
        mainFranchiseId: hier.mainFranchiseId || undefined,
        subFranchiseId: hier.subFranchiseId || undefined,
        associateId: associateScope,
        courseId: courseId || undefined,
        batchId: batchId || undefined,
        batchTiming: timing || undefined,
        paymentStatus: (paymentStatus || undefined) as EnrolledStudentFilters['paymentStatus'],
        kycStatus: (kycStatus || undefined) as EnrolledStudentFilters['kycStatus'],
        toolsStatus: (toolsStatus || undefined) as EnrolledStudentFilters['toolsStatus'],
        refundStatus: (refundStatus || undefined) as EnrolledStudentFilters['refundStatus'],
        enrolledFrom: range.from,
        enrolledTo: range.to,
      }
      return listEnrolledStudents(filters, p)
    },
    deps,
  )

  const codes = useRefCodes('students', rows.map((r) => r.studentId))
  const columns: ListColumn<EnrolledStudentRow>[] = useMemo(
    () => [
      {
        key: 'student',
        header: 'Student',
        cell: (r) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={r.studentName} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-medium text-fg">{r.studentName}</p>
              <p className="truncate text-xs text-fg-muted">{codes.get(r.studentId) ? `${codes.get(r.studentId)} · ` : ''}{r.studentPhone}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'associate',
        header: 'Associate',
        hideBelow: 'lg',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-sm text-fg">{r.associateName ?? 'Unassigned'}</p>
            {r.associateCode && <p className="truncate text-xs text-fg-subtle">{r.associateCode}</p>}
          </div>
        ),
      },
      {
        key: 'hierarchy',
        header: 'Main / Sub',
        hideBelow: 'xl',
        cell: (r) => (
          <p className="truncate text-xs text-fg-muted">
            {r.mainFranchiseName ?? '—'}
            {r.subFranchiseName ? ` / ${r.subFranchiseName}` : ''}
          </p>
        ),
      },
      {
        key: 'course',
        header: 'Course · Batch',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate text-sm text-fg">{r.courseName}</p>
            <p className="truncate text-xs text-fg-subtle">{[r.batchName ?? 'No batch', r.batchTiming].filter(Boolean).join(' · ')}</p>
          </div>
        ),
      },
      {
        key: 'enrolled',
        header: 'Enrolled',
        hideBelow: 'lg',
        cell: (r) => <span className="whitespace-nowrap text-xs text-fg-muted">{formatDate(r.enrolledDate)}</span>,
      },
      {
        key: 'money',
        header: 'Fee / Paid / Remaining',
        align: 'right',
        cell: (r) => (
          <div className="text-right">
            <p className="text-sm font-semibold text-success-strong">{formatCurrency(r.amountPaid, { compact: true })}</p>
            <p className="text-xs text-fg-subtle">
              of {formatCurrency(r.courseFee, { compact: true })} ·{' '}
              {r.paymentStatus === 'refunded' ? 'fully refunded' : `${formatCurrency(r.remaining, { compact: true })} left`}
            </p>
          </div>
        ),
      },
      {
        key: 'payment',
        header: 'Payment',
        hideBelow: 'md',
        cell: (r) => <PaymentStatusChip status={r.paymentStatus} />,
      },
      { key: 'kyc', header: 'KYC', hideBelow: 'lg', cell: (r) => <KycStatusChip status={r.kycStatus} /> },
      {
        key: 'tools',
        header: 'Tools',
        hideBelow: 'lg',
        cell: (r) => (r.toolsStatus === 'not_eligible' ? <span className="text-xs text-fg-subtle">—</span> : <ToolsTimeBadge status={r.toolsStatus} compact />),
      },
      {
        key: 'refund',
        header: 'Refund',
        hideBelow: 'xl',
        cell: (r) => (r.refundStatus === 'none' ? <span className="text-xs text-fg-subtle">—</span> : <RefundBadge status={r.refundStatus} compact />),
      },
    ],
    [codes],
  )

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Metric label="Enrollments" value={String(total)} icon={GraduationCap} tone="primary" />
      </div>

      <div className="flex flex-col gap-3">
        <div className="w-full">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone or email…" />
        </div>
        <FilterGrid>
          <DateRangeFilter preset={preset} onPresetChange={setPreset} custom={custom} onCustomChange={setCustom} />
          {showHierarchy && (
            <HierarchyFilter
              mainFranchiseId={hier.mainFranchiseId}
              subFranchiseId={hier.subFranchiseId}
              associateId={hier.associateId}
              onChange={setHier}
              showMainFranchise={canSeeHierarchyFilters(orgRole)}
              showAssociate={showAssociate && !fixedAssociateId}
            />
          )}
          <div>
            <Select label="Course" value={courseId} onChange={(e) => { setCourseId(e.target.value); setBatchId('') }} options={[{ value: '', label: 'All courses' }, ...(courses ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
          </div>
          <div>
            <Select label="Batch" value={batchId} onChange={(e) => setBatchId(e.target.value)} options={[{ value: '', label: 'All batches' }, ...(batches ?? []).filter((b) => !courseId || b.courseId === courseId).map((b) => ({ value: b.id, label: b.name }))]} />
          </div>
          <div>
            <Select label="Batch timing" value={timing} onChange={(e) => setTiming(e.target.value)} options={[{ value: '', label: 'All timings' }, ...timings.map((t) => ({ value: t, label: t }))]} />
          </div>
          <div>
            <Select label="Payment" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} options={PAYMENT_OPTIONS} />
          </div>
          <div>
            <Select label="KYC" value={kycStatus} onChange={(e) => setKycStatus(e.target.value)} options={KYC_OPTIONS} />
          </div>
          <div>
            <Select label="Tools" value={toolsStatus} onChange={(e) => setToolsStatus(e.target.value)} options={TOOLS_OPTIONS} />
          </div>
          <div>
            <Select label="Refund" value={refundStatus} onChange={(e) => setRefundStatus(e.target.value)} options={REFUND_OPTIONS} />
          </div>
        </FilterGrid>
      </div>

      {isSupabaseConfigured && (
        <>
          <DataList
            columns={compact ? columns.filter((c) => c.key !== 'hierarchy') : columns}
            rows={rows}
            rowKey={(r) => r.studentCourseId}
            loading={loading}
            onRowClick={(r) => navigate(`${rowBasePath}/students/${r.studentId}`)}
            renderCard={(r) => <StudentCard row={r} />}
            emptyIcon={GraduationCap}
            emptyTitle="No students match"
            emptyDescription="Clear a filter to see more students."
          />
          <ListPagination page={page} pageSize={25} total={total} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

function StudentCard({ row }: { row: EnrolledStudentRow }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg">{row.studentName}</p>
          <p className="truncate text-xs text-fg-muted">
            {row.studentPhone} · {row.associateName ?? 'Unassigned'}
          </p>
        </div>
        <PaymentStatusChip status={row.paymentStatus} />
      </div>
      <p className="text-xs text-fg-subtle">
        {row.courseName}
        {row.batchName ? ` · ${row.batchName}` : ''} · Enrolled {formatDate(row.enrolledDate)}
      </p>
      <div className="flex items-center justify-between text-xs">
        <span className="text-fg-muted">
          Paid <span className="font-semibold text-success-strong">{formatCurrency(row.amountPaid)}</span> of {formatCurrency(row.courseFee)}
        </span>
        <span className="text-fg-muted">{row.paymentStatus === 'refunded' ? 'Fully refunded' : `Left ${formatCurrency(row.remaining)}`}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <KycStatusChip status={row.kycStatus} />
        {row.toolsStatus !== 'not_eligible' && <ToolsTimeBadge status={row.toolsStatus} compact />}
        {row.refundStatus !== 'none' && <RefundBadge status={row.refundStatus} compact />}
        {row.enrollmentStatus !== 'active' && <Badge tone="neutral">{row.enrollmentStatus.toUpperCase()}</Badge>}
      </div>
    </div>
  )
}
