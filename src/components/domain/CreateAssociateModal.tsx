import { useState } from 'react'
import { BadgeCheck, ShieldAlert } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { useUiStore } from '@/store/uiStore'
import { createAssociate, type AssociateCredentials } from '@/services/admin/associateCredentialsService'
import {
  previewPaymentLink,
  connectAssociatePaymentLink,
  type PaymentLinkPreview,
  type PaymentLinkConnectResult,
} from '@/services/paymentLinks/paymentLinkService'
import { CredentialsModal } from './CredentialsModal'
import { errorMessage } from '@/lib/errors'

interface CreateAssociateModalProps {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMPTY_FORM = { fullName: '', email: '', phone: '', pan: '', password: '', paymentLinkUrl: '' }

/** Admin creates an associate directly: a real Supabase Auth user with a
 * password the admin sets (or a generated one), ASSOCIATE role only. No email
 * is sent -- the admin hands the login over themselves. The account is
 * created server-side by an admin-only Edge Function; nothing here can grant
 * admin access.
 *
 * Every associate also gets their own Razorpay Payment Page (a Razorpay-
 * hosted page where the paying customer types in their own amount -- not a
 * fixed-amount Payment Link), verified against the central Zinmatt Razorpay
 * account before the admin can submit, and connected automatically right
 * after the associate is created -- no second trip to the Payment Links
 * page for the common case. Verifying confirms both that the page exists
 * AND that Razorpay exposes the running total future payments are matched
 * against -- a page that resolves but can't be read that way is reported
 * as failed, not silently accepted. */
export function CreateAssociateModal({ open, onClose, onCreated }: CreateAssociateModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [form, setForm] = useState(EMPTY_FORM)
  const [submitting, setSubmitting] = useState(false)
  const [created, setCreated] = useState<AssociateCredentials | null>(null)
  const [connectResult, setConnectResult] = useState<PaymentLinkConnectResult | null>(null)

  const [checking, setChecking] = useState(false)
  const [preview, setPreview] = useState<PaymentLinkPreview | null>(null)
  const [previewedUrl, setPreviewedUrl] = useState('')

  function resetAll() {
    setForm(EMPTY_FORM)
    setPreview(null)
    setPreviewedUrl('')
  }

  async function handleVerifyLink() {
    const url = form.paymentLinkUrl.trim()
    if (!url) {
      addToast({ title: 'Paste a payment page link first', variant: 'danger' })
      return
    }
    setChecking(true)
    setPreview(null)
    try {
      const result = await previewPaymentLink(url)
      setPreview(result)
      setPreviewedUrl(url)
      if (!result.verified) {
        addToast({ title: 'Payment page could not be verified', description: result.error, variant: 'danger' })
      } else if (result.alreadyAssignedTo) {
        addToast({ title: `Already connected to ${result.alreadyAssignedTo}`, description: 'Use a different payment page for this associate.', variant: 'danger' })
      }
    } catch (err) {
      setPreview({ verified: false, error: errorMessage(err) })
      setPreviewedUrl(url)
    } finally {
      setChecking(false)
    }
  }

  const linkReady = Boolean(
    form.paymentLinkUrl.trim() &&
      preview?.verified &&
      !preview.alreadyAssignedTo &&
      previewedUrl === form.paymentLinkUrl.trim(),
  )

  async function handleSubmit() {
    if (!form.fullName.trim() || !form.email.trim()) {
      addToast({ title: 'Name and email are required', variant: 'danger' })
      return
    }
    if (form.phone.replace(/\D/g, '').length < 10) {
      addToast({ title: 'Mobile number is required', description: 'Enter at least 10 digits.', variant: 'danger' })
      return
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(form.pan.trim().toUpperCase())) {
      addToast({ title: 'PAN card number is required', description: 'Like ABCDE1234F.', variant: 'danger' })
      return
    }
    if (!form.paymentLinkUrl.trim()) {
      addToast({ title: 'A Razorpay payment page link is required', variant: 'danger' })
      return
    }
    if (!linkReady) {
      addToast({ title: 'Verify the payment page before creating the associate', variant: 'danger' })
      return
    }
    if (form.password && form.password.length < 8) {
      addToast({ title: 'Password too short', description: 'Use at least 8 characters, or leave blank to auto-generate.', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const creds = await createAssociate({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        pan: form.pan.trim().toUpperCase(),
        password: form.password || undefined,
      })

      // The associate now exists regardless of what happens next -- never
      // lose or hide the credentials because the link connection step had
      // trouble (brief section 3: recoverable, not silently misconfigured).
      let connect: PaymentLinkConnectResult
      try {
        connect = await connectAssociatePaymentLink(creds.userId, form.paymentLinkUrl.trim())
      } catch (err) {
        connect = { connected: false, verified: false, error: errorMessage(err) }
      }

      resetAll()
      setCreated(creds)
      setConnectResult(connect)
      onCreated()
      onClose()

      if (!connect.connected) {
        addToast({ title: 'Associate created, but the payment link was not connected', description: connect.error, variant: 'danger' })
      }
    } catch (err) {
      addToast({ title: 'Could not create associate', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Create Associate"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} loading={submitting} disabled={!linkReady}>
              Create Associate
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4">
          <Input
            label="Full Name"
            placeholder="Priya Nair"
            value={form.fullName}
            onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
          />
          <Input
            label="Email (their username)"
            type="email"
            placeholder="priya@example.com"
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
          />
          <Input
            label="Mobile Number"
            placeholder="+91 98765 43210"
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          />
          <Input
            label="PAN Card Number"
            placeholder="ABCDE1234F"
            value={form.pan}
            onChange={(e) => setForm((f) => ({ ...f, pan: e.target.value.toUpperCase() }))}
          />
          <Input
            label="Password"
            type="text"
            placeholder="Leave blank to auto-generate"
            value={form.password}
            onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
          />

          <div className="space-y-2 border-t border-border pt-4">
            <Input
              label="Razorpay Payment Page Link"
              placeholder="https://rzp.io/rzp/xxxxxxx"
              value={form.paymentLinkUrl}
              onChange={(e) => setForm((f) => ({ ...f, paymentLinkUrl: e.target.value }))}
            />
            <Button variant="secondary" size="sm" onClick={handleVerifyLink} loading={checking} disabled={!form.paymentLinkUrl.trim()}>
              Verify Payment Page
            </Button>

            {preview && previewedUrl === form.paymentLinkUrl.trim() && (
              <div
                className={`rounded-xl border p-3 text-xs ${
                  linkReady ? 'border-success/25 bg-success-tint text-success-strong' : 'border-danger/25 bg-danger-tint text-danger-strong'
                }`}
              >
                {linkReady ? (
                  <div className="flex items-start gap-2">
                    <BadgeCheck className="mt-0.5 size-4 shrink-0" />
                    <div>
                      <p className="font-medium">Verified on the central Razorpay account</p>
                      <p className="mt-0.5 text-fg-muted">
                        ID: <span className="font-mono">{preview.providerPaymentLinkId}</span>
                        {preview.razorpayStatus ? ` · Status: ${preview.razorpayStatus}` : ''}
                      </p>
                      {typeof preview.totalAmountPaid === 'number' && (
                        <p className="mt-0.5 text-fg-muted">Razorpay running total: {preview.totalAmountPaid.toLocaleString('en-IN')}</p>
                      )}
                      {preview.shortUrl && <p className="mt-0.5 break-all text-fg-muted">{preview.shortUrl}</p>}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                    <div>
                      <p className="font-medium">{preview.alreadyAssignedTo ? `Already connected to ${preview.alreadyAssignedTo}` : 'Verification failed'}</p>
                      {!preview.alreadyAssignedTo && preview.error && <p className="mt-0.5 text-fg-muted">{preview.error}</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
            <p className="text-xs text-fg-subtle">
              Every associate gets their own payment page on the same central Zinmatt Razorpay account; customers enter their own
              amount on it. Verify it here before creating the associate; it connects automatically once the account is created.
              Payments are matched by Razorpay's own running total for the page, so attribution can take a short delay after a real
              payment, and an ambiguous match is flagged for manual reconciliation rather than guessed.
            </p>
          </div>

          <p className="text-xs text-fg-subtle">
            The associate is created immediately with the Associate role (never admin). You&apos;ll see their login once after
            creating — share it with them directly.
          </p>
        </div>
      </Modal>

      <CredentialsModal
        open={created !== null}
        onClose={() => {
          setCreated(null)
          setConnectResult(null)
        }}
        title="Associate created"
        email={created?.email ?? ''}
        password={created?.password ?? ''}
        paymentLink={connectResult ?? undefined}
      />
    </>
  )
}
