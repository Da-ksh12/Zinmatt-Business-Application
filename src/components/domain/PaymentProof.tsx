import { useRef, useState } from 'react'
import { Eye, Paperclip } from 'lucide-react'
import { useUiStore } from '@/store/uiStore'
import { proofProblem, proofUrl, uploadProof, PROOF_TYPES, type PaymentProof } from '@/services/payments/proofService'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

/** The "Payment proof" picker shown when money did not arrive as cash. */
export function ProofField({ file, onChange, className }: { file: File | null; onChange: (file: File | null) => void; className?: string }) {
  const addToast = useUiStore((s) => s.addToast)
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label className="text-sm font-medium text-fg">Payment proof (screenshot)</label>
      <input
        type="file"
        accept={PROOF_TYPES.join(',')}
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null
          const problem = picked ? proofProblem(picked) : null
          if (problem) {
            addToast({ title: problem, variant: 'danger' })
            e.target.value = ''
            onChange(null)
          } else onChange(picked)
        }}
        className="text-sm text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-muted file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg"
      />
      <p className="text-xs text-fg-subtle">{file ? `Selected: ${file.name}` : 'Image or PDF, up to 5 MB. Once saved it cannot be changed or removed.'}</p>
    </div>
  )
}

interface ProofCellProps {
  paymentId: string
  method: string
  fromRazorpay: boolean
  proofs?: PaymentProof[]
  onAdded: () => void
}

/** View the proof of a payment, or add it if it was skipped. */
export function ProofCell({ paymentId, method, fromRazorpay, proofs, onAdded }: ProofCellProps) {
  const addToast = useUiStore((s) => s.addToast)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  if (fromRazorpay) return <span className="text-xs text-fg-subtle">Verified online</span>

  async function view(path: string) {
    // Opened first, so the browser does not treat it as a pop-up.
    const tab = window.open('', '_blank')
    try {
      const url = await proofUrl(path)
      if (tab) tab.location.href = url
      else window.location.href = url
    } catch (err) {
      tab?.close()
      addToast({ title: 'Could not open the proof', description: errorMessage(err), variant: 'danger' })
    }
  }

  async function add(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      await uploadProof(paymentId, file)
      addToast({ title: 'Proof saved', variant: 'success' })
      onAdded()
    } catch (err) {
      addToast({ title: 'Could not save the proof', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const stop = (e: React.MouseEvent) => e.stopPropagation()
  return (
    <span className="inline-flex items-center gap-2" onClick={stop}>
      {proofs?.length ? (
        <button type="button" onClick={() => view(proofs[0].path)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
          <Eye className="size-3.5" /> View proof
        </button>
      ) : method === 'cash' ? (
        <span className="text-xs text-fg-subtle">Cash</span>
      ) : null}
      {!proofs?.length && (
        <>
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 text-xs font-medium text-fg-muted hover:underline">
            <Paperclip className="size-3.5" /> {busy ? 'Saving…' : 'Add proof'}
          </button>
          <input ref={input} type="file" accept={PROOF_TYPES.join(',')} className="hidden" onChange={(e) => add(e.target.files?.[0])} />
        </>
      )}
    </span>
  )
}
