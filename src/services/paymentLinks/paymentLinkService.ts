import { supabase } from '@/lib/supabaseClient'

export interface PaymentLink {
  id: string
  associateId: string
  associateName?: string
  paymentLinkUrl: string
  providerPaymentLinkId?: string
  status: 'unverified' | 'verified' | 'active' | 'inactive'
  createdAt: string
  verifiedAt?: string
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

interface PaymentLinkRow {
  id: string
  associate_id: string
  payment_link_url: string
  provider_payment_link_id: string | null
  status: PaymentLink['status']
  created_at: string
  verified_at: string | null
  profiles: { full_name: string } | null
}

export async function listPaymentLinks(): Promise<PaymentLink[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('razorpay_payment_links')
    // associate_id/created_by/verified_by all reference profiles(id) -- the
    // bare `profiles(...)` embed is ambiguous (PostgREST 300 Multiple
    // Choices) without pinning it to the associate_id relationship by name.
    .select('id, associate_id, payment_link_url, provider_payment_link_id, status, created_at, verified_at, profiles!razorpay_payment_links_associate_id_fkey ( full_name )')
    .order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as PaymentLinkRow[]).map((r) => ({
    id: r.id,
    associateId: r.associate_id,
    associateName: r.profiles?.full_name,
    paymentLinkUrl: r.payment_link_url,
    providerPaymentLinkId: r.provider_payment_link_id ?? undefined,
    status: r.status,
    createdAt: r.created_at,
    verifiedAt: r.verified_at ?? undefined,
  }))
}

export async function assignPaymentLink(associateId: string, paymentLinkUrl: string, providerPaymentLinkId?: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('assign_payment_link', {
    p_associate_id: associateId,
    p_payment_link_url: paymentLinkUrl,
    p_provider_payment_link_id: providerPaymentLinkId || null,
  })
  if (error) throw error
}

export async function setPaymentLinkStatus(linkId: string, status: 'active' | 'inactive'): Promise<void> {
  const client = requireClient()
  const { error } = await client.rpc('set_payment_link_status', { p_link_id: linkId, p_status: status })
  if (error) throw error
}

export async function verifyPaymentLink(linkId: string): Promise<{ verified: boolean; error?: string }> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('verify-payment-link', { body: { payment_link_id: linkId } })
  if (error) return { verified: false, error: error.message }
  return { verified: Boolean((data as { verified?: boolean })?.verified) }
}

export interface PaymentLinkPreview {
  verified: boolean
  providerPaymentLinkId?: string
  razorpayStatus?: string
  shortUrl?: string
  /** Razorpay's own running total for this page, in rupees -- present once
   * confirmed readable (the signal the webhook's amount-delta attribution
   * depends on for a Payment Page; associates' pages are all this type). */
  totalAmountPaid?: number
  alreadyAssignedTo?: string
  error?: string
}

/** Read-only check against the central Razorpay account for a URL that has
 * no razorpay_payment_links row yet -- used by the Create Associate modal so
 * the admin sees Verified/Failed (and any existing conflicting assignment)
 * before submitting. Writes nothing; the authoritative verify+connect still
 * happens server-side in connectAssociatePaymentLink. */
export async function previewPaymentLink(url: string): Promise<PaymentLinkPreview> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('verify-payment-link', { body: { payment_link_url: url } })
  if (error) return { verified: false, error: error.message }
  const d = data as {
    verified?: boolean
    provider_payment_link_id?: string
    razorpay_status?: string
    short_url?: string
    total_amount_paid?: number
    already_assigned_to?: string | null
    error?: string
  }
  return {
    verified: Boolean(d?.verified),
    providerPaymentLinkId: d?.provider_payment_link_id,
    razorpayStatus: d?.razorpay_status,
    shortUrl: d?.short_url,
    totalAmountPaid: d?.total_amount_paid,
    alreadyAssignedTo: d?.already_assigned_to ?? undefined,
    error: d?.error,
  }
}

export interface PaymentLinkConnectResult {
  connected: boolean
  verified: boolean
  linkId?: string
  providerPaymentLinkId?: string
  status?: string
  error?: string
}

/** Called once, right after create-associate succeeds: verifies the pasted
 * link against the central Razorpay account again (for real, server-side --
 * never trusting the modal's earlier preview) and, only if that succeeds,
 * saves the mapping and activates it. Never throws for an expected failure
 * (invalid link, already connected elsewhere) -- the associate was already
 * created, so the caller always gets a result it can show alongside the new
 * credentials rather than an error that looks like the whole action failed. */
export async function connectAssociatePaymentLink(associateId: string, url: string): Promise<PaymentLinkConnectResult> {
  const client = requireClient()
  const { data, error } = await client.functions.invoke('connect-associate-payment-link', {
    body: { associate_id: associateId, payment_link_url: url },
  })
  if (error) return { connected: false, verified: false, error: error.message }
  const d = data as {
    connected?: boolean
    verified?: boolean
    link_id?: string
    provider_payment_link_id?: string
    status?: string
    error?: string
  }
  return {
    connected: Boolean(d?.connected),
    verified: Boolean(d?.verified),
    linkId: d?.link_id,
    providerPaymentLinkId: d?.provider_payment_link_id,
    status: d?.status,
    error: d?.error,
  }
}
