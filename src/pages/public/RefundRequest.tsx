import { useEffect, useState } from 'react'
import { CheckCircle2, TriangleAlert, Undo2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { supabase } from '@/lib/supabaseClient'
import { formatCurrency, formatDate } from '@/lib/utils'

interface Course {
  id: string
  course: string
  paid: number
  refundable: number
  open_status: string | null
}
interface LinkState {
  first_name: string
  expires_at: string
  courses: Course[]
}

async function send(body: Record<string, string>): Promise<LinkState> {
  if (!supabase) throw new Error('This page is not available right now.')
  const { data, error } = await supabase.functions.invoke('refund-request', { body })
  if (error) {
    const detail = await (error as { context?: Response }).context?.json().catch(() => null)
    throw new Error((detail as { error?: string } | null)?.error ?? 'Could not reach the server. Check your connection and try again.')
  }
  return data as LinkState
}

const EMPTY = { name: '', phone: '', amount: '', reason: '', holder: '', account: '', account2: '', ifsc: '', bank: '', upi: '' }

/** Opened by a student from the link their associate sent. No account. */
export function RefundRequestPage() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [link, setLink] = useState<LinkState | null>(null)
  const [problem, setProblem] = useState('')
  const [form, setForm] = useState(EMPTY)
  const [courseId, setCourseId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    send({ action: 'lookup', token })
      .then(setLink)
      .catch((err: Error) => setProblem(err.message))
  }, [token])

  const open = (link?.courses ?? []).filter((c) => !c.open_status && c.refundable > 0)
  const course = open.find((c) => c.id === courseId) ?? open[0]
  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  async function submit() {
    setError('')
    if (!course) return
    if (form.account.replace(/\s/g, '') !== form.account2.replace(/\s/g, '')) return setError('The two account numbers do not match.')
    setBusy(true)
    try {
      setLink(await send({ action: 'submit', token, courseId: course.id, amount: form.amount, reason: form.reason, name: form.name, phone: form.phone, holder: form.holder, account: form.account, ifsc: form.ifsc.toUpperCase(), bank: form.bank, upi: form.upi }))
      setDone(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const note = (icon: React.ReactNode, text: string) => (
    <Card>
      <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
        {icon}
        <p className="text-sm text-fg">{text}</p>
      </CardContent>
    </Card>
  )

  return (
    <main className="min-h-screen bg-bg px-4 py-8">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary-tint text-primary">
            <Undo2 className="size-5" />
          </span>
          <div>
            <p className="text-base font-semibold text-fg">Zinmatt</p>
            <p className="text-xs text-fg-muted">Refund request</p>
          </div>
        </div>
        {problem ? (
          note(<TriangleAlert className="size-8 text-warning-strong" />, problem)
        ) : !link ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : done ? (
          note(<CheckCircle2 className="size-8 text-success-strong" />, 'Your refund request has been sent. It will be checked and the team will contact you.')
        ) : !course ? (
          note(<TriangleAlert className="size-8 text-warning-strong" />, link.courses.some((c) => c.open_status) ? 'Your refund request is already being processed.' : 'There is no payment that can be refunded.')
        ) : (
          <>
            <p className="text-sm text-fg">Hi {link.first_name}, fill this in to ask for a refund. This link works until {formatDate(link.expires_at)}.</p>
            <Card>
              <CardContent className="space-y-3">
                {open.length > 1 && <Select label="Course" value={course.id} onChange={(e) => setCourseId(e.target.value)} options={open.map((c) => ({ value: c.id, label: c.course }))} />}
                <p className="text-sm text-fg-muted">
                  {course.course}: you can ask for up to <span className="font-semibold text-fg">{formatCurrency(course.refundable)}</span>.
                </p>
                <Input label="Student Name" value={form.name} onChange={set('name')} />
                <Input label="Mobile Number" inputMode="tel" value={form.phone} onChange={set('phone')} />
                <Input label="Refund amount (₹)" type="number" min={1} value={form.amount} onChange={set('amount')} />
                <Textarea label="Why do you want the refund?" value={form.reason} onChange={set('reason')} />
                <Input label="Bank Account Holder Name" value={form.holder} onChange={set('holder')} />
                <Input label="Bank Account Number" inputMode="numeric" value={form.account} onChange={set('account')} />
                <Input label="Type the account number again" inputMode="numeric" value={form.account2} onChange={set('account2')} />
                <Input label="IFSC Code" value={form.ifsc} onChange={set('ifsc')} />
                <Input label="Bank Name" value={form.bank} onChange={set('bank')} />
                <Input label="UPI ID (optional)" value={form.upi} onChange={set('upi')} />
                {error && <p className="text-sm text-danger-strong">{error}</p>}
                <Button className="w-full" loading={busy} onClick={submit}>
                  Send refund request
                </Button>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </main>
  )
}
