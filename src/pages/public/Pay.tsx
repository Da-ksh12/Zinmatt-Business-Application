import { useEffect, useState } from 'react'
import { CheckCircle2, IndianRupee, TriangleAlert } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { supabase } from '@/lib/supabaseClient'
import { formatCurrency } from '@/lib/utils'

interface Payment {
  name: string
  amount: number
  status: string
  session: string | null
}

const SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js'

function loadCashfree(): Promise<(options: { mode: 'production' | 'sandbox' }) => { checkout: (o: { paymentSessionId: string; redirectTarget: '_self' }) => Promise<{ error?: { message?: string } } | undefined> }> {
  // deno-lint-ignore no-explicit-any
  const w = window as any
  if (w.Cashfree) return Promise.resolve(w.Cashfree)
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SDK
    script.onload = () => resolve(w.Cashfree)
    script.onerror = () => reject(new Error('Could not load Cashfree. Check your connection and try again.'))
    document.head.appendChild(script)
  })
}

/** Where a payment link lands: the amount, and Cashfree's checkout. */
export function PayPage() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('o') ?? '')
  const [payment, setPayment] = useState<Payment | null>(null)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    async function load() {
      if (!supabase) return setProblem('This page is not available right now.')
      const { data, error } = await supabase.functions.invoke('cashfree-pay', { body: { token } })
      if (error) {
        const detail = await (error as { context?: Response }).context?.json().catch(() => null)
        return setProblem((detail as { error?: string } | null)?.error ?? 'Could not reach the server. Check your connection and try again.')
      }
      setPayment(data as Payment)
    }
    void load()
  }, [token])

  async function pay() {
    if (!payment?.session) return
    setBusy(true)
    setProblem('')
    try {
      const Cashfree = await loadCashfree()
      const result = await Cashfree({ mode: 'production' }).checkout({ paymentSessionId: payment.session, redirectTarget: '_self' })
      if (result?.error) setProblem(result.error.message ?? 'Cashfree could not open the payment.')
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen bg-bg px-4 py-8">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary-tint text-primary">
            <IndianRupee className="size-5" />
          </span>
          <div>
            <p className="text-base font-semibold text-fg">Zinmatt</p>
            <p className="text-xs text-fg-muted">Course fee payment</p>
          </div>
        </div>
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            {!payment && !problem && <Skeleton className="h-24 w-full" />}
            {payment?.status === 'paid' && (
              <>
                <CheckCircle2 className="size-9 text-success-strong" />
                <p className="text-sm text-fg">Thank you {payment.name}, your payment of {formatCurrency(payment.amount)} has been received.</p>
              </>
            )}
            {payment?.status === 'active' && (
              <>
                <p className="text-sm text-fg-muted">Hi {payment.name}, amount to pay</p>
                <p className="text-3xl font-bold text-fg">{formatCurrency(payment.amount)}</p>
                <Button className="w-full" loading={busy} onClick={pay}>
                  Pay now
                </Button>
                <p className="text-xs text-fg-subtle">Payments are handled by Cashfree.</p>
              </>
            )}
            {payment && payment.status !== 'paid' && payment.status !== 'active' && <p className="text-sm text-fg">This payment link is no longer open. Ask for a new one.</p>}
            {problem && (
              <p className="flex items-start gap-2 text-sm text-danger-strong">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {problem}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
