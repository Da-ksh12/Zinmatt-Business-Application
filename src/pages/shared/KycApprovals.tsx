import { useState } from 'react'
import { Link } from 'react-router-dom'
import { IdCard } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { Tabs } from '@/components/ui/Tabs'
import { KycDocumentsButton } from '@/components/domain/KycDocumentsButton'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { errorMessage } from '@/lib/errors'
import { listEnrolledStudents, type KycStatusValue } from '@/services/lists/listService'

const TABS: { value: KycStatusValue; label: string }[] = [
  { value: 'awaiting_admin', label: 'Waiting for admin' },
  { value: 'submitted', label: 'With associate' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'verified', label: 'Approved' },
]

/** The admin's final check: students whose documents the associate verified. */
export function KycApprovalsPage() {
  const basePath = useBasePath()
  const [tab, setTab] = useState<KycStatusValue>('awaiting_admin')
  const [refresh, setRefresh] = useState(0)
  usePaymentRealtime(() => setRefresh((k) => k + 1), null)
  const { data, loading, error } = useAsync(() => listEnrolledStudents({ kycStatus: tab }, { limit: 200, offset: 0 }), [tab, refresh])
  // One line per student, however many courses they are on.
  const students = [...new Map((data?.rows ?? []).map((r) => [r.studentId, r])).values()]

  return (
    <>
      <Header title="KYC Approvals" subtitle="The associate verifies the documents, then an admin approves them" />
      <PageContainer className="max-w-3xl space-y-4">
        <Tabs options={TABS} value={tab} onChange={(v) => setTab(v as KycStatusValue)} />
        {loading && !data ? (
          <Skeleton className="h-32 w-full rounded-2xl" />
        ) : error && !data ? (
          <EmptyState icon={IdCard} title="Could not load" description={errorMessage(error) ?? 'Please try again.'} />
        ) : students.length === 0 ? (
          <EmptyState icon={IdCard} title="Nothing here" description="No students at this step." />
        ) : (
          <Card>
            <CardContent className="divide-y divide-border">
              {students.map((s) => (
                <div key={s.studentId} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <Link to={`${basePath}/students/${s.studentId}`} className="text-sm font-semibold text-fg hover:underline">
                      {s.studentName}
                    </Link>
                    <p className="text-xs text-fg-muted">
                      {s.studentPhone} · {s.courseName} · {s.associateName ?? 'no associate'}
                    </p>
                  </div>
                  <KycDocumentsButton studentId={s.studentId} studentName={s.studentName} label="Check documents" onReviewed={() => setRefresh((k) => k + 1)} />
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </PageContainer>
    </>
  )
}
