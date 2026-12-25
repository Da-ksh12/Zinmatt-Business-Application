import { useEffect, useState } from 'react'
import { CalendarDays, CheckCircle2, TriangleAlert, Video } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { errorMessage } from '@/lib/errors'
import { getReferralInfo, registerForWebinar, type ReferralInfo } from '@/services/home/homeService'

function when(date?: string | null, time?: string | null) {
  if (!date) return ''
  const d = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  if (!time) return d
  const [h, m] = time.split(':').map(Number)
  return `${d}, ${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Opened from an associate's affiliate link. No account: the person leaves a
 * name and number and the associate gets them as a lead. */
export function JoinPage() {
  const [params] = useState(() => new URLSearchParams(window.location.search))
  const code = params.get('a') ?? ''
  const batchId = params.get('b') ?? ''
  const [info, setInfo] = useState<ReferralInfo | null>(null)
  const [problem, setProblem] = useState('')
  const [form, setForm] = useState({ name: '', phone: '', email: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<'registered' | 'exists' | null>(null)

  useEffect(() => {
    if (!code || !batchId) {
      setProblem('This link is not complete. Ask the person who sent it for a new one.')
      return
    }
    getReferralInfo(code, batchId)
      .then((r) => (r.valid ? setInfo(r) : setProblem('This link is not valid any more. Ask the person who sent it for a new one.')))
      .catch(() => setProblem('Could not open this page. Check your connection and try again.'))
  }, [code, batchId])

  async function submit() {
    setError('')
    if (form.name.trim().length < 2) return setError('Enter your name')
    if (form.phone.replace(/\D/g, '').length < 10) return setError('Enter your 10 digit mobile number')
    setBusy(true)
    try {
      setDone(await registerForWebinar({ code, batchId, name: form.name, phone: form.phone, email: form.email }))
    } catch (err) {
      setError((errorMessage(err) ?? 'Could not register. Try again.').replace(/^[A-Z_]+:\s*/, ''))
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
            <Video className="size-5" />
          </span>
          <div>
            <p className="text-base font-semibold text-fg">Zinmatt</p>
            <p className="text-xs text-fg-muted">Webinar registration</p>
          </div>
        </div>
        {problem ? (
          note(<TriangleAlert className="size-8 text-warning-strong" />, problem)
        ) : !info ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : done === 'registered' ? (
          note(<CheckCircle2 className="size-8 text-success-strong" />, `You are registered for ${info.batchName}. ${info.associateFirstName} will contact you with the details.`)
        ) : done === 'exists' ? (
          note(<CheckCircle2 className="size-8 text-success-strong" />, 'This number is already registered with us. Our team will be in touch.')
        ) : (
          <>
            <Card>
              <CardContent className="space-y-1.5">
                <p className="text-sm font-semibold text-fg">{info.batchName}</p>
                {info.firstDate && (
                  <p className="flex items-center gap-2 text-sm text-fg-muted">
                    <CalendarDays className="size-4 shrink-0" /> {info.firstTitle ? `${info.firstTitle}: ` : ''}{when(info.firstDate, info.firstTime)}
                  </p>
                )}
                {info.speaker && <p className="text-sm text-fg-muted">Speaker: {info.speaker}</p>}
                <p className="pt-1 text-sm text-fg-muted">Invited by {info.associateFirstName}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="space-y-3">
                <Input label="Your name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" />
                <Input label="Mobile number" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoComplete="tel" />
                <Input label="Email (optional)" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" />
                {error && <p className="text-sm text-danger">{error}</p>}
                <Button className="w-full" onClick={submit} loading={busy}>Register</Button>
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </main>
  )
}
