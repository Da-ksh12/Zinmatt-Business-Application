import { useMemo, useState } from 'react'
import { IdCard, ShieldCheck } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input } from '@/components/ui/Input'
import { SearchInput } from '@/components/ui/SearchInput'
import { Avatar } from '@/components/ui/Avatar'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { KycBadge } from '@/components/domain/KycBadge'
import { useAsync } from '@/hooks/useAsync'
import { usePaymentRealtime } from '@/hooks/usePaymentRealtime'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { mockApi } from '@/services/mockApi'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { KycDocumentsButton } from '@/components/domain/KycDocumentsButton'
import { listKycStatus, listStudentKyc, saveStudentKyc, uploadKycFile, type KycStatusValue } from '@/services/students/kycService'
import { paymentStatusMeta } from '@/lib/status'
import { errorMessage } from '@/lib/errors'
import type { Student } from '@/data/types'

const STATUS_META: Record<KycStatusValue, { label: string; tone: 'neutral' | 'warning' | 'success' }> = {
  submitted: { label: 'TO VERIFY', tone: 'warning' },
  awaiting_admin: { label: 'AWAITING ADMIN', tone: 'neutral' },
  rejected: { label: 'KYC REJECTED', tone: 'warning' },
  pending: { label: 'KYC PENDING', tone: 'neutral' },
  incomplete: { label: 'KYC INCOMPLETE', tone: 'warning' },
  verified: { label: 'KYC VERIFIED', tone: 'success' },
}

export function AssociateKyc() {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const associateName = useAuthStore((s) => s.profile?.name) ?? ''
  const addToast = useUiStore((s) => s.addToast)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Student | null>(null)
  const [aadhaarNumber, setAadhaarNumber] = useState('')
  const [panNumber, setPanNumber] = useState('')
  const [aadhaarFile, setAadhaarFile] = useState<File | null>(null)
  const [panFile, setPanFile] = useState<File | null>(null)
  const [savingAadhaar, setSavingAadhaar] = useState(false)
  const [savingPan, setSavingPan] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  usePaymentRealtime(() => setRefreshKey((k) => k + 1), associateId)

  // Fetched once, unfiltered -- both the default "needs KYC" list and the
  // search results below are sliced from this same list, so search always
  // includes already-verified students too (brief: "including previously
  // completed KYC records") without a second round trip.
  const { data: students, loading } = useAsync(
    () => (isSupabaseConfigured ? mockApi.listStudents({ associateId }) : Promise.resolve([])),
    [associateId, refreshKey],
  )

  const studentIds = useMemo(() => (students ?? []).map((s) => s.id), [students])
  const { data: statusRows } = useAsync(
    () => (isSupabaseConfigured && studentIds.length ? listKycStatus(studentIds) : Promise.resolve([])),
    [studentIds.join(','), refreshKey],
  )
  const statusById = useMemo(() => new Map((statusRows ?? []).map((r) => [r.studentId, r.status])), [statusRows])

  const isSearching = search.trim().length > 0
  const searchResults = useMemo(() => {
    if (!isSearching) return []
    const q = search.trim().toLowerCase()
    return (students ?? []).filter((s) => s.name.toLowerCase().includes(q) || s.phone.includes(q) || s.email.toLowerCase().includes(q)).slice(0, 20)
  }, [students, search, isSearching])

  const toVerify = useMemo(() => (students ?? []).filter((s) => statusById.get(s.id) === 'submitted'), [students, statusById])

  const pendingList = useMemo(
    () => (students ?? []).filter((s) => ['pending', 'incomplete', 'rejected'].includes(statusById.get(s.id) ?? 'pending')),
    [students, statusById],
  )

  const { data: documents } = useAsync(
    () => (isSupabaseConfigured && selected ? listStudentKyc(selected.id) : Promise.resolve([])),
    [selected?.id, refreshKey],
  )
  const aadhaarDoc = (documents ?? []).find((d) => d.documentType === 'aadhaar') ?? null
  const panDoc = (documents ?? []).find((d) => d.documentType === 'pan') ?? null
  const selectedStatus = selected ? statusById.get(selected.id) : undefined

  function selectStudent(s: Student) {
    setSelected(s)
    setAadhaarNumber('')
    setPanNumber('')
    setAadhaarFile(null)
    setPanFile(null)
  }

  async function handleSaveAadhaar() {
    if (!selected || (!aadhaarNumber.trim() && !aadhaarFile)) return
    setSavingAadhaar(true)
    try {
      const path = aadhaarFile ? await uploadKycFile(selected.id, 'aadhaar', aadhaarFile) : undefined
      await saveStudentKyc(selected.id, 'aadhaar', aadhaarNumber.trim() || undefined, path)
      addToast({ title: 'Aadhaar saved', description: `KYC updated for ${selected.name}.`, variant: 'success' })
      setAadhaarNumber('')
      setAadhaarFile(null)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save Aadhaar', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSavingAadhaar(false)
    }
  }

  async function handleSavePan() {
    if (!selected || (!panNumber.trim() && !panFile)) return
    setSavingPan(true)
    try {
      const path = panFile ? await uploadKycFile(selected.id, 'pan', panFile) : undefined
      await saveStudentKyc(selected.id, 'pan', panNumber.trim() || undefined, path)
      addToast({ title: 'PAN saved', description: `KYC updated for ${selected.name}.`, variant: 'success' })
      setPanNumber('')
      setPanFile(null)
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save PAN', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSavingPan(false)
    }
  }

  const listToShow = isSearching ? searchResults : pendingList
  const listTitle = isSearching ? `Search Results (${searchResults.length})` : `Pending KYC (${pendingList.length})`

  return (
    <>
      <Header title="KYC" subtitle="Check what students send, then the admin approves" />
      <PageContainer className="max-w-2xl space-y-5">
        {!isSupabaseConfigured ? (
          <EmptyState icon={IdCard} title="Requires Supabase" description="KYC needs a real backend connection." />
        ) : (
          <>
            <SearchInput value={search} onChange={setSearch} placeholder="Search any student by name, phone, email…" />

            {!selected && toVerify.length > 0 && (
              <Card className="border-warning/30">
                <CardHeader title={`To verify (${toVerify.length})`} subtitle="Check the documents, then press Verify to send them to the admin" />
                <CardContent className="divide-y divide-border">
                  {toVerify.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-fg">{s.name}</p>
                        <p className="truncate text-xs text-fg-muted">{s.phone} · {s.courseName}</p>
                      </div>
                      <KycDocumentsButton studentId={s.id} studentName={s.name} label="Check documents" onReviewed={() => setRefreshKey((k) => k + 1)} />
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {!selected && (
              <Card>
                <CardHeader title={listTitle} subtitle={isSearching ? 'Includes students with completed KYC' : 'Never submitted, or missing Aadhaar/PAN'} />
                <CardContent className="divide-y divide-border">
                  {loading ? (
                    <div className="space-y-3 py-2">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <Skeleton key={i} className="h-16 w-full" />
                      ))}
                    </div>
                  ) : listToShow.length === 0 ? (
                    isSearching ? (
                      <p className="py-4 text-center text-sm text-fg-muted">No matching students.</p>
                    ) : (
                      <EmptyState icon={ShieldCheck} title="All caught up" description="Every student's KYC is complete. Nothing pending." />
                    )
                  ) : (
                    listToShow.map((s) => {
                      const st = statusById.get(s.id) ?? 'pending'
                      const payStatus = paymentStatusMeta[s.paymentStatus]
                      return (
                        <div key={s.id} className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={s.name} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-fg">{s.name}</p>
                              <p className="truncate text-xs text-fg-muted">
                                {s.phone} · {s.courseName}
                              </p>
                              <p className="truncate text-xs text-fg-subtle">{associateName || 'You'}</p>
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                            <Badge tone={payStatus.tone}>{payStatus.label}</Badge>
                            {st === 'verified' ? <KycBadge status="verified" compact /> : <Badge tone={STATUS_META[st].tone}>{STATUS_META[st].label}</Badge>}
                            <Button size="sm" variant={st === 'verified' ? 'secondary' : 'primary'} onClick={() => selectStudent(s)}>
                              {st === 'verified' ? 'View KYC' : 'Complete KYC'}
                            </Button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </CardContent>
              </Card>
            )}

            {selected && (
              <>
                <Card className="border-primary/20 bg-primary-tint">
                  <CardHeader
                    title="Student"
                    action={
                      <button onClick={() => setSelected(null)} className="text-xs font-medium text-primary hover:underline">
                        Back to list
                      </button>
                    }
                  />
                  <CardContent className="flex flex-wrap items-center gap-3">
                    <Avatar name={selected.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-fg">{selected.name}</p>
                      <p className="text-xs text-fg-muted">{selected.phone} · {selected.courseName}</p>
                    </div>
                    {selectedStatus === 'verified' ? (
                      <KycBadge status="verified" />
                    ) : selectedStatus ? (
                      <Badge tone={STATUS_META[selectedStatus].tone}>{STATUS_META[selectedStatus].label}</Badge>
                    ) : null}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader title="Aadhaar" action={aadhaarDoc ? <Badge tone="success">On file</Badge> : undefined} />
                  <CardContent className="space-y-3">
                    {aadhaarDoc && (
                      <p className="text-xs text-fg-muted">
                        Current: {aadhaarDoc.maskedNumber ?? '—'} {aadhaarDoc.hasFile ? '· document uploaded' : ''}
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Input
                        label="Aadhaar Number"
                        placeholder="XXXX XXXX XXXX"
                        value={aadhaarNumber}
                        onChange={(e) => setAadhaarNumber(e.target.value)}
                      />
                      <div className="flex flex-col gap-1.5">
                        <label className="text-sm font-medium text-fg">Aadhaar Document</label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,application/pdf"
                          onChange={(e) => setAadhaarFile(e.target.files?.[0] ?? null)}
                          className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg hover:file:bg-surface-hover"
                        />
                      </div>
                    </div>
                    <Button size="sm" onClick={handleSaveAadhaar} loading={savingAadhaar} disabled={!aadhaarNumber.trim() && !aadhaarFile}>
                      Save Aadhaar
                    </Button>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader title="PAN" action={panDoc ? <Badge tone="success">On file</Badge> : undefined} />
                  <CardContent className="space-y-3">
                    {panDoc && (
                      <p className="text-xs text-fg-muted">
                        Current: {panDoc.maskedNumber ?? '—'} {panDoc.hasFile ? '· document uploaded' : ''}
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Input
                        label="PAN Number"
                        placeholder="ABCDE1234F"
                        value={panNumber}
                        onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                      />
                      <div className="flex flex-col gap-1.5">
                        <label className="text-sm font-medium text-fg">PAN Document</label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,application/pdf"
                          onChange={(e) => setPanFile(e.target.files?.[0] ?? null)}
                          className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg hover:file:bg-surface-hover"
                        />
                      </div>
                    </div>
                    <Button size="sm" onClick={handleSavePan} loading={savingPan} disabled={!panNumber.trim() && !panFile}>
                      Save PAN
                    </Button>
                  </CardContent>
                </Card>

                {selectedStatus === 'verified' && (
                  <div className="flex items-center gap-2.5 rounded-2xl bg-success-tint px-4 py-3.5 text-success-strong">
                    <ShieldCheck className="size-5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold">KYC complete</p>
                      <p className="text-xs opacity-80">Both Aadhaar and PAN are on file for this student.</p>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </PageContainer>
    </>
  )
}
