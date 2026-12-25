import { Copy, Link2, Share2 } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listPaymentLinks } from '@/services/paymentLinks/paymentLinkService'
import { copyToClipboard, openWhatsApp, shareViaWebShare } from '@/lib/whatsappShare'

const STATUS_TONE = { active: 'success', inactive: 'neutral', unverified: 'warning', verified: 'info' } as const

/** Brief section 19: "My Payment Link" -- Copy/WhatsApp/Share for the
 * associate's own already-assigned Razorpay link (Phase 6). An associate
 * can never create/modify a link, only share the one an admin assigned --
 * listPaymentLinks() is RLS-scoped to the caller's own row(s), so reusing
 * it here (rather than a second endpoint) naturally can't leak another
 * associate's link. */
export function MyPaymentLinkPage() {
  const addToast = useUiStore((s) => s.addToast)
  const { data: links, loading } = useAsync(() => (isSupabaseConfigured ? listPaymentLinks() : Promise.resolve([])), [])
  const myLink = links?.find((l) => l.status === 'active') ?? links?.[0]

  async function handleCopy() {
    if (!myLink) return
    const ok = await copyToClipboard(myLink.paymentLinkUrl)
    addToast({ title: ok ? 'Link copied' : 'Could not copy link', variant: ok ? 'success' : 'danger' })
  }

  function handleWhatsApp() {
    if (!myLink) return
    openWhatsApp('', `Here is your Zinmatt payment link: ${myLink.paymentLinkUrl}`)
  }

  async function handleShare() {
    if (!myLink) return
    const result = await shareViaWebShare({ title: 'Zinmatt Payment Link', text: 'Complete your payment using this link:', url: myLink.paymentLinkUrl })
    if (result === 'unsupported') await handleCopy()
  }

  return (
    <>
      <Header title="My Payment Link" />
      <PageContainer className="max-w-xl space-y-4">
        {!isSupabaseConfigured ? (
          <EmptyState icon={Link2} title="Requires Supabase" description="Payment links need a real backend connection." />
        ) : loading ? (
          <Skeleton className="h-40 w-full rounded-2xl" />
        ) : !myLink ? (
          <EmptyState icon={Link2} title="No payment link assigned yet" description="Ask an admin to assign your Razorpay payment link." />
        ) : (
          <Card>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-fg">Your Payment Link</p>
                <Badge tone={STATUS_TONE[myLink.status]}>{myLink.status}</Badge>
              </div>
              <p className="break-all rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm text-fg-muted">{myLink.paymentLinkUrl}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={handleCopy}>
                  <Copy className="size-4" /> Copy
                </Button>
                <Button variant="secondary" onClick={handleWhatsApp}>
                  WhatsApp
                </Button>
                <Button variant="secondary" onClick={handleShare}>
                  <Share2 className="size-4" /> Share
                </Button>
              </div>
              <p className="text-xs text-fg-subtle">
                Assigned and managed by your admin -- you cannot edit this link yourself.
              </p>
            </CardContent>
          </Card>
        )}
      </PageContainer>
    </>
  )
}
