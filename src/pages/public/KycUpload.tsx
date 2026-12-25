import { useEffect, useState } from 'react'
import { CheckCircle2, IdCard, TriangleAlert } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { Skeleton } from '@/components/ui/Skeleton'
import { supabase } from '@/lib/supabaseClient'
import { formatDate } from '@/lib/utils'

interface LinkState {
  firstName: string
  hasAadhaar: boolean
  hasPan: boolean
  expiresAt: string
  gstNumber: string | null
  status: string
  note: string | null
}

async function send(body: FormData | Record<string, string>): Promise<LinkState> {
  if (!supabase) throw new Error('This page is not available right now.')
  const { data, error } = await supabase.functions.invoke('kyc-upload', { body })
  if (error) {
    // The function explains itself in the response body.
    const detail = await (error as { context?: Response }).context?.json().catch(() => null)
    throw new Error((detail as { error?: string } | null)?.error ?? 'Could not reach the server. Check your connection and try again.')
  }
  return data as LinkState
}

/** Opened by a student from the link their associate sent. No account. */
export function KycUploadPage() {
  const [token, setToken] = useState(() => window.location.hash.slice(1))
  const [link, setLink] = useState<LinkState | null>(null)
  const [problem, setProblem] = useState('')

  // Pasting a different link into the same tab only changes the part after "#".
  useEffect(() => {
    const changed = () => {
      setToken(window.location.hash.slice(1))
      setLink(null)
      setProblem('')
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])

  useEffect(() => {
    send({ action: 'lookup', token })
      .then(setLink)
      .catch((err: Error) => setProblem(err.message))
  }, [token])

  return (
    <main className="min-h-screen bg-bg px-4 py-8">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary-tint text-primary">
            <IdCard className="size-5" />
          </span>
          <div>
            <p className="text-base font-semibold text-fg">Zinmatt</p>
            <p className="text-xs text-fg-muted">Identity documents for your enrollment</p>
          </div>
        </div>
        {problem ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <TriangleAlert className="size-8 text-warning-strong" />
              <p className="text-sm text-fg">{problem}</p>
            </CardContent>
          </Card>
        ) : !link ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : (
          <>
            <p className="text-sm text-fg">
              Hi {link.firstName}, add your Aadhaar and PAN below. Only the team handling your enrollment can see them. This link works until {formatDate(link.expiresAt)}.
            </p>
            {link.status === 'rejected' && <p className="rounded-xl border border-danger/25 bg-danger-tint p-3 text-sm text-danger-strong">Your documents were not accepted: {link.note} Please send them again.</p>}
            {link.status === 'verified' && <p className="rounded-xl border border-success/25 bg-success-tint p-3 text-sm text-success-strong">Your KYC is approved. Nothing more is needed.</p>}
            {(link.status === 'submitted' || link.status === 'awaiting_admin') && <p className="rounded-xl bg-surface-muted p-3 text-sm text-fg">Received. Your documents are being checked.</p>}
            <DocumentCard token={token} type="aadhaar" title="Aadhaar" label="Aadhaar number (12 digits)" done={link.hasAadhaar} onSaved={setLink} />
            <DocumentCard token={token} type="pan" title="PAN" label="PAN (like ABCDE1234F)" done={link.hasPan} onSaved={setLink} />
            <GstCard token={token} saved={link.gstNumber} onSaved={setLink} />
          </>
        )}
      </div>
    </main>
  )
}

/** Only for students who have a GST number. */
function GstCard({ token, saved, onSaved }: { token: string; saved: string | null; onSaved: (s: LinkState) => void }) {
  const [value, setValue] = useState(saved ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      onSaved(await send({ action: 'gst', token, gstNumber: value }))
      setMessage({ ok: true, text: 'GST number saved.' })
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="GST number (optional)" />
      <CardContent className="space-y-3">
        <Input label="Only if you have one" value={value} onChange={(e) => setValue(e.target.value.toUpperCase())} />
        <Button variant="secondary" className="w-full" loading={busy} disabled={!value.trim()} onClick={save}>
          Save GST number
        </Button>
        {message && <p className={`text-sm ${message.ok ? 'text-success-strong' : 'text-danger-strong'}`}>{message.text}</p>}
      </CardContent>
    </Card>
  )
}

function DocumentCard({ token, type, title, label, done, onSaved }: { token: string; type: 'aadhaar' | 'pan'; title: string; label: string; done: boolean; onSaved: (s: LinkState) => void }) {
  const [number, setNumber] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [round, setRound] = useState(0)

  async function save() {
    setMessage(null)
    if (file && file.size > 10 * 1024 * 1024) {
      setMessage({ ok: false, text: 'The file is larger than 10 MB.' })
      return
    }
    setBusy(true)
    try {
      const body = new FormData()
      body.set('action', 'submit')
      body.set('token', token)
      body.set('documentType', type)
      body.set('number', number.replace(/\s/g, ''))
      if (file) body.set('file', file)
      onSaved(await send(body))
      setNumber('')
      setFile(null)
      setRound((n) => n + 1)
      setMessage({ ok: true, text: `${title} received. Thank you.` })
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title={title} action={done ? <Badge tone="success">Received</Badge> : <Badge tone="warning">Needed</Badge>} />
      <CardContent className="space-y-3">
        <Input label={label} value={number} onChange={(e) => setNumber(type === 'pan' ? e.target.value.toUpperCase() : e.target.value)} inputMode={type === 'aadhaar' ? 'numeric' : 'text'} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${type}-file`} className="text-sm font-medium text-fg">Photo or PDF of the card</label>
          <input
            key={round}
            id={`${type}-file`}
            type="file"
            accept="image/jpeg,image/png,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-muted file:px-3 file:py-2 file:text-sm file:font-medium file:text-fg"
          />
        </div>
        <Button className="w-full" loading={busy} disabled={!number.trim() && !file} onClick={save}>
          {done ? `Replace ${title}` : `Send ${title}`}
        </Button>
        {message && (
          <p className={`flex items-center gap-1.5 text-sm ${message.ok ? 'text-success-strong' : 'text-danger-strong'}`}>
            {message.ok && <CheckCircle2 className="size-4" />}
            {message.text}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
