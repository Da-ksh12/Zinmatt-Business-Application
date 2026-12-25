import { Badge } from '@/components/ui/Badge'
import { KycBadge } from '@/components/domain/KycBadge'
import { paymentStatusMeta } from '@/lib/status'
import type { PaymentStatus } from '@/data/types'
import type { KycStatusValue, PaymentStatusValue } from '@/services/lists/listService'

/** Payment source: RAZORPAY (gateway-verified), FINANCE MANUAL (recorded by
 * Finance), MANUAL (recorded by an associate). Same label set the backend
 * computes; never inferred client-side. */
export function SourceBadge({ label }: { label: 'RAZORPAY' | 'CASHFREE' | 'MANUAL' | 'FINANCE MANUAL' }) {
  const tone = label === 'RAZORPAY' || label === 'CASHFREE' ? 'info' : label === 'FINANCE MANUAL' ? 'primary' : 'neutral'
  return (
    <Badge tone={tone} className="shrink-0 whitespace-nowrap">
      {label}
    </Badge>
  )
}

export function PaymentStatusChip({ status }: { status: PaymentStatusValue }) {
  const meta = paymentStatusMeta[status as PaymentStatus]
  return (
    <Badge tone={meta.tone} className="shrink-0">
      {meta.label}
    </Badge>
  )
}

export function KycStatusChip({ status }: { status: KycStatusValue }) {
  if (status === 'verified') return <KycBadge status="verified" compact />
  if (status === 'incomplete') return <Badge tone="warning" className="shrink-0">KYC INCOMPLETE</Badge>
  if (status === 'submitted') return <Badge tone="warning" className="shrink-0">KYC TO VERIFY</Badge>
  if (status === 'awaiting_admin') return <Badge tone="info" className="shrink-0">KYC AWAITING ADMIN</Badge>
  if (status === 'rejected') return <Badge tone="danger" className="shrink-0">KYC REJECTED</Badge>
  return <Badge tone="neutral" className="shrink-0">KYC PENDING</Badge>
}

export function StudentDetailsPendingChip() {
  return <Badge tone="warning" className="shrink-0">STUDENT DETAILS PENDING</Badge>
}
