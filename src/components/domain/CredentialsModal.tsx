import { useState } from 'react'
import { BadgeCheck, Check, Copy, ShieldAlert } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import type { PaymentLinkConnectResult } from '@/services/paymentLinks/paymentLinkService'

interface CredentialsModalProps {
  open: boolean
  onClose: () => void
  title: string
  email: string
  password: string
  /** Set only by CreateAssociateModal -- the outcome of connecting the new
   * associate's Razorpay payment link right after creation. */
  paymentLink?: PaymentLinkConnectResult
}

/** Shows a just-created / just-reset login exactly once. The password is
 * never stored by the app, so this is the only time it can be read. */
export function CredentialsModal({ open, onClose, title, email, password, paymentLink }: CredentialsModalProps) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    const text = `Zinmatt login\nEmail: ${email}\nPassword: ${password}`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard blocked -- the values are on screen to copy by hand
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={copy}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? 'Copied' : 'Copy login details'}
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="rounded-xl border border-border bg-surface-muted p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Email (username)</p>
          <p className="mt-1 select-all break-all font-mono text-sm text-fg">{email}</p>
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Password</p>
          <p className="mt-1 select-all break-all font-mono text-base font-semibold text-fg">{password}</p>
        </div>
        <p className="text-xs text-fg-muted">
          Share these with the associate directly. For security the password can&apos;t be shown again after you close this — if
          it&apos;s lost, use <span className="font-medium">Reset Password</span> on their profile to set a new one.
        </p>

        {paymentLink && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              paymentLink.connected ? 'border-success/25 bg-success-tint text-success-strong' : 'border-danger/25 bg-danger-tint text-danger-strong'
            }`}
          >
            {paymentLink.connected ? (
              <div className="flex items-start gap-2">
                <BadgeCheck className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">Payment page connected and active</p>
                  <p className="mt-0.5 text-fg-muted">ID: <span className="font-mono">{paymentLink.providerPaymentLinkId}</span></p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p className="font-medium">Payment page not connected</p>
                  <p className="mt-0.5 text-fg-muted">{paymentLink.error ?? 'Connect it from Payment Links.'}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
