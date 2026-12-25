import { useState } from 'react'
import { BadgeCheck, Copy, Link2, ShieldAlert } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { errorMessage } from '@/lib/errors'
import {
  connectAssociatePaymentLink,
  listPaymentLinks,
  previewPaymentLink,
  setPaymentLinkStatus,
  type PaymentLinkPreview,
} from '@/services/paymentLinks/paymentLinkService'

/** The associate's Razorpay payment page, and a way to change it from their
 * profile. Admin only -- the database and the Edge Function enforce that. */
export function PaymentLinkCard({ associateId, associateName }: { associateId: string; associateName: string }) {
  const addToast = useUiStore((s) => s.addToast)
  const [refresh, setRefresh] = useState(0)
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [checked, setChecked] = useState<{ url: string; result: PaymentLinkPreview } | null>(null)
  const [busy, setBusy] = useState<'check' | 'save' | null>(null)

  const { data: links, loading, error } = useAsync(() => listPaymentLinks(), [associateId, refresh])
  const mine = (links ?? []).filter((l) => l.associateId === associateId)
  const active = mine.find((l) => l.status === 'active')

  const typed = url.trim()
  const result = checked && checked.url === typed ? checked.result : null
  // A page this associate used before is simply switched back on.
  const earlier = mine.find((l) => l.status !== 'active' && l.paymentLinkUrl === typed)
  const takenBy = result?.alreadyAssignedTo && result.alreadyAssignedTo !== associateName ? result.alreadyAssignedTo : null
  const ready = Boolean(typed && typed !== active?.paymentLinkUrl && (earlier || (result?.verified && !takenBy)))

  function close() {
    setOpen(false)
    setUrl('')
    setChecked(null)
  }

  async function check() {
    setBusy('check')
    try {
      setChecked({ url: typed, result: await previewPaymentLink(typed) })
    } catch (err) {
      setChecked({ url: typed, result: { verified: false, error: errorMessage(err) } })
    } finally {
      setBusy(null)
    }
  }

  async function save() {
    setBusy('save')
    try {
      if (earlier) {
        await setPaymentLinkStatus(earlier.id, 'active')
      } else {
        const done = await connectAssociatePaymentLink(associateId, typed)
        if (!done.connected) throw new Error(done.error ?? 'The link could not be connected.')
      }
      addToast({ title: 'Payment link changed', description: `${associateName} now uses the new page.`, variant: 'success' })
      close()
    } catch (err) {
      addToast({ title: 'Could not change the payment link', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
      setRefresh((n) => n + 1)
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link)
      addToast({ title: 'Link copied', variant: 'success' })
    } catch {
      addToast({ title: 'Could not copy. Select the link and copy it.', variant: 'danger' })
    }
  }

  return (
    <Card>
      <CardHeader
        title="Payment link"
        subtitle="Their Razorpay payment page"
        action={
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            <Link2 className="size-4" /> {active ? 'Change payment link' : 'Add payment link'}
          </Button>
        }
      />
      <CardContent>
        {loading && !links ? (
          <Skeleton className="h-10 w-full" />
        ) : error && !links ? (
          <p className="text-sm text-danger-strong">Could not load the payment link: {errorMessage(error)}</p>
        ) : active ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <a href={active.paymentLinkUrl} target="_blank" rel="noreferrer" className="min-w-0 break-all text-sm font-medium text-primary hover:underline">
              {active.paymentLinkUrl}
            </a>
            <Button variant="secondary" size="sm" onClick={() => copy(active.paymentLinkUrl)}>
              <Copy className="size-4" /> Copy
            </Button>
          </div>
        ) : (
          <p className="text-sm text-fg-muted">No payment link yet.</p>
        )}
      </CardContent>

      <Modal
        open={open}
        onClose={close}
        title={active ? 'Change payment link' : 'Add payment link'}
        subtitle={associateName}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button onClick={save} loading={busy === 'save'} disabled={!ready || busy !== null}>
              Save link
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="New Razorpay payment page link" placeholder="https://rzp.io/rzp/xxxxxxx" value={url} onChange={(e) => setUrl(e.target.value)} />
          <Button variant="secondary" size="sm" onClick={check} loading={busy === 'check'} disabled={!typed || busy !== null}>
            Verify Payment Page
          </Button>
          {typed && typed === active?.paymentLinkUrl && <p className="text-sm text-fg-muted">This is the link they already use.</p>}
          {result && result.verified && !takenBy && (
            <div className="flex items-start gap-2 text-sm text-success-strong">
              <BadgeCheck className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-medium">Verified on the central Razorpay account</p>
                {/* Page payments are matched against the page's running total,
                    so one that already holds money cannot be matched. */}
                {(result.totalAmountPaid ?? 0) > 0 && !earlier && (
                  <p className="mt-1 text-warning-strong">
                    This page already has payments on it, so new online payments may not be matched by themselves. A fresh page is safer.
                  </p>
                )}
              </div>
            </div>
          )}
          {result && (!result.verified || takenBy) && (
            <div className="flex items-start gap-2 text-sm text-danger-strong">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <p>{takenBy ? `Already connected to ${takenBy}. Use a different page.` : (result.error ?? 'This page could not be verified.')}</p>
            </div>
          )}
          {active && <p className="text-xs text-fg-subtle">The old link stops being used for this associate. Payments already recorded stay as they are.</p>}
        </div>
      </Modal>
    </Card>
  )
}
