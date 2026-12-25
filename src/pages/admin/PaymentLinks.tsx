import { useState } from 'react'
import { BadgeCheck, Link2, ShieldCheck } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { assignPaymentLink, listPaymentLinks, setPaymentLinkStatus, verifyPaymentLink, type PaymentLink } from '@/services/paymentLinks/paymentLinkService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { formatDate } from '@/lib/utils'
import type { BadgeTone } from '@/components/ui/Badge'
import { errorMessage } from '@/lib/errors'

const STATUS_TONE: Record<PaymentLink['status'], BadgeTone> = {
  unverified: 'neutral',
  verified: 'info',
  active: 'success',
  inactive: 'neutral',
}

export function AdminPaymentLinks() {
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [form, setForm] = useState({ associateId: '', url: '', providerLinkId: '' })
  const [submitting, setSubmitting] = useState(false)

  const { data: associates } = useAsync(() => (isSupabaseConfigured ? getAssociateRoster() : Promise.resolve([])), [])
  const { data: links, loading, error: linksError } = useAsync(
    () => (isSupabaseConfigured ? listPaymentLinks() : Promise.resolve([])),
    [refreshKey],
  )

  async function handleAssign() {
    if (!form.associateId || !form.url.trim()) {
      addToast({ title: 'Choose an associate and paste their payment link', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      await assignPaymentLink(form.associateId, form.url.trim(), form.providerLinkId.trim() || undefined)
      addToast({ title: 'Payment page assigned', variant: 'success' })
      setForm({ associateId: '', url: '', providerLinkId: '' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not assign payment page', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVerify(link: PaymentLink) {
    const result = await verifyPaymentLink(link.id)
    if (result.verified) {
      addToast({ title: 'Payment page verified', variant: 'success' })
      setRefreshKey((k) => k + 1)
    } else {
      addToast({ title: 'Verification failed', description: result.error ?? 'Razorpay credentials are not configured.', variant: 'danger' })
    }
  }

  async function handleToggleStatus(link: PaymentLink) {
    const next = link.status === 'active' ? 'inactive' : 'active'
    try {
      await setPaymentLinkStatus(link.id, next)
      addToast({ title: next === 'active' ? 'Payment page activated' : 'Payment page deactivated', variant: 'success' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not update status', description: errorMessage(err), variant: 'danger' })
    }
  }

  return (
    <>
      <Header title="Razorpay Payment Pages" subtitle="Assign each associate's existing payment page" />
      <PageContainer className="space-y-5">
        <Card>
          <CardHeader
            title="Assign a Payment Page"
            subtitle="Existing pages from the central Zinmatt Razorpay account — associates never configure Razorpay themselves. Customers enter their own amount on the page; payments are matched by Razorpay's running total for it."
          />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Associate"
              value={form.associateId}
              onChange={(e) => setForm((f) => ({ ...f, associateId: e.target.value }))}
              options={[{ label: 'Select an associate…', value: '' }, ...(associates ?? []).map((a) => ({ label: `${a.name} (${a.email})`, value: a.associateId }))]}
            />
            <Input label="Payment Page URL" placeholder="https://rzp.io/rzp/xxxxxxx" value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} />
            <Input
              label="Provider Page ID (optional)"
              placeholder="pl_xxx"
              value={form.providerLinkId}
              onChange={(e) => setForm((f) => ({ ...f, providerLinkId: e.target.value }))}
              hint="Needed later for payment attribution and Verify — can be added now or once Razorpay confirms it."
            />
            <div className="flex items-end">
              <Button onClick={handleAssign} loading={submitting} disabled={!form.associateId || !form.url.trim()}>
                <Link2 className="size-4" /> Assign & Save
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader title="Assigned Pages" />
          <CardContent className="divide-y divide-border">
            {!isSupabaseConfigured ? (
              <EmptyState icon={Link2} title="Requires Supabase" description="Payment page management needs a real backend connection." />
            ) : loading ? (
              <Skeleton className="h-24 w-full" />
            ) : linksError ? (
              <EmptyState icon={Link2} title="Could not load payment pages" description={errorMessage(linksError)} />
            ) : (links ?? []).length === 0 ? (
              <EmptyState icon={Link2} title="No payment pages assigned yet" description="Assign the first associate's page above." />
            ) : (
              (links ?? []).map((link) => (
                <div key={link.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium text-fg">{link.associateName ?? link.associateId}</p>
                      <Badge tone={STATUS_TONE[link.status]}>{link.status}</Badge>
                      {link.verifiedAt && (
                        <Badge tone="info">
                          <BadgeCheck className="size-3" /> Verified
                        </Badge>
                      )}
                    </div>
                    <p className="truncate text-xs text-fg-muted">
                      {link.paymentLinkUrl}
                      {link.providerPaymentLinkId ? ` · ${link.providerPaymentLinkId}` : ''}
                    </p>
                    <p className="text-xs text-fg-subtle">
                      Assigned {formatDate(link.createdAt)}
                      {link.verifiedAt ? ` · Verified against Razorpay ${formatDate(link.verifiedAt)}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="secondary" size="sm" onClick={() => handleVerify(link)}>
                      <ShieldCheck className="size-3.5" /> Verify
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => handleToggleStatus(link)}>
                      {link.status === 'active' ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}
