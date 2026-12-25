import { useState } from 'react'
import { Check, Eye, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'
import { kycFileUrl, listStudentKyc, revealStudentKycNumber } from '@/services/students/kycService'
import { getKycReview, KYC_STAGE_LABEL, reviewStudentKyc } from '@/services/operations/clientService'

const NAMES: Record<string, string> = { aadhaar: 'Aadhaar', pan: 'PAN' }

/** What a student has submitted, and the two checks on it: the associate
 * verifies, then the admin approves. Who may do what is decided by the
 * database, not here. */
export function KycDocumentsButton({ studentId, studentName, label = 'View KYC', onReviewed }: { studentId: string; studentName: string; label?: string; onReviewed?: () => void }) {
  const role = useOrgRole()
  const me = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState<Record<string, string>>({})
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const admin = role === 'admin' || role === 'super_admin'

  const { data, loading, error } = useAsync(async () => {
    if (!open) return null
    const [list, review] = await Promise.all([listStudentKyc(studentId), getKycReview(studentId)])
    const docs = await Promise.all(list.map(async (d) => ({ ...d, url: d.filePath ? await kycFileUrl(d.filePath).catch(() => null) : null })))
    return { docs, review }
  }, [open, studentId, refresh])

  const review = data?.review
  const mine = review?.associate_id === me
  // The associate acts first; an admin steps in only when there is no associate.
  const canVerify = review?.status === 'submitted' && (mine || (admin && !review.associate_active))
  const canApprove = review?.status === 'awaiting_admin' && admin
  const canReject = canVerify || canApprove || (review?.status === 'submitted' && admin)

  function close() {
    setOpen(false)
    setFull({})
    setRejecting(false)
    setReason('')
  }

  async function reveal(id: string) {
    try {
      const number = await revealStudentKycNumber(id)
      setFull((f) => ({ ...f, [id]: number }))
    } catch (err) {
      addToast({ title: 'Could not show the number', description: errorMessage(err), variant: 'danger' })
    }
  }

  async function decide(approve: boolean) {
    setBusy(true)
    try {
      await reviewStudentKyc(studentId, approve, approve ? undefined : reason)
      addToast({ title: approve ? (canApprove ? 'KYC approved' : 'Verified and sent to the admin') : 'KYC rejected', description: studentName, variant: 'success' })
      setRejecting(false)
      setReason('')
      setRefresh((n) => n + 1)
      onReviewed?.()
    } catch (err) {
      addToast({ title: 'Could not do that', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <Eye className="size-4" /> {label}
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="KYC documents"
        subtitle={studentName}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
            {canReject && !rejecting && (
              <Button variant="secondary" onClick={() => setRejecting(true)}>
                <X className="size-4" /> Reject
              </Button>
            )}
            {rejecting && (
              <Button onClick={() => decide(false)} loading={busy} disabled={!reason.trim()}>
                Reject
              </Button>
            )}
            {(canVerify || canApprove) && !rejecting && (
              <Button onClick={() => decide(true)} loading={busy}>
                <Check className="size-4" /> {canApprove ? 'Approve' : 'Verify'}
              </Button>
            )}
          </>
        }
      >
        {error ? (
          <p className="text-sm text-danger-strong">{errorMessage(error)}</p>
        ) : loading || !data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="space-y-5">
            <div className="rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
              <p className="font-medium text-fg">{KYC_STAGE_LABEL[data.review.status]}</p>
              {data.review.associate_name && <p className="text-xs text-fg-muted">Associate: {data.review.associate_name}, {formatDate(data.review.associate_at!)}</p>}
              {data.review.admin_name && <p className="text-xs text-fg-muted">Admin: {data.review.admin_name}, {formatDate(data.review.admin_at!)}</p>}
              {data.review.note && <p className="text-xs text-danger-strong">Reason: {data.review.note}</p>}
              {data.review.gst_number && <p className="text-xs text-fg-muted">GST number: {data.review.gst_number}</p>}
            </div>
            {rejecting && <Input label="Why is it rejected?" value={reason} onChange={(e) => setReason(e.target.value)} />}
            {data.docs.length === 0 && <p className="text-sm text-fg-muted">Nothing has been submitted yet.</p>}
            {data.docs.map((d) => (
              <section key={d.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-fg">{NAMES[d.documentType] ?? d.documentType}</p>
                    <p className="text-sm text-fg-muted">{full[d.id] ?? d.maskedNumber ?? 'No number entered'}</p>
                    <p className="text-xs text-fg-subtle">Submitted {formatDate(d.createdAt)}</p>
                  </div>
                  {admin && d.maskedNumber && !full[d.id] && (
                    <Button variant="secondary" size="sm" onClick={() => reveal(d.id)}>
                      Show full number
                    </Button>
                  )}
                </div>
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noreferrer" className="block">
                    {/\.pdf$/i.test(d.filePath ?? '') ? (
                      <span className="text-sm font-medium text-primary hover:underline">Open the PDF</span>
                    ) : (
                      <img src={d.url} alt={`${NAMES[d.documentType] ?? d.documentType} card`} className="max-h-64 w-full rounded-xl border border-border bg-surface-muted object-contain" />
                    )}
                  </a>
                ) : (
                  <p className="text-xs text-fg-subtle">{d.hasFile ? 'The photo can be opened by the admin or the student’s associate.' : 'No photo uploaded.'}</p>
                )}
              </section>
            ))}
          </div>
        )}
      </Modal>
    </>
  )
}
