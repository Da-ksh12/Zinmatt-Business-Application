import { useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useUiStore } from '@/store/uiStore'
import { cancelInstalmentPlan, createInstalmentPlan } from '@/services/reports/reportService'
import { formatCurrency, formatDate, istDateOffset, istToday } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'
import type { Student } from '@/data/types'

const TONE = { paid: 'success', due: 'warning', overdue: 'danger', upcoming: 'neutral' } as const

/** Equal parts to the paisa; the last one takes the remainder. */
function split(total: number, count: number): number[] {
  const paise = Math.round(total * 100)
  const base = Math.floor(paise / count)
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? paise - base * (count - 1) : base) / 100)
}

/** EMI plan for one course. Instalments mark themselves paid as money arrives
 * -- cash, Razorpay or a matched payment. */
export function InstalmentPlanCard({ student, onChanged }: { student: Student; onChanged: () => void }) {
  const addToast = useUiStore((s) => s.addToast)
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState('3')
  const [firstDue, setFirstDue] = useState('')
  const [amounts, setAmounts] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const due = Math.round((student.courseFee - student.amountPaid) * 100) / 100
  const closed = student.paymentStatus === 'refunded' || !student.studentCourseId

  function resize(value: string) {
    setCount(value)
    const n = Math.min(Math.max(Math.floor(Number(value)) || 0, 0), 36)
    setAmounts(n ? split(due, n).map(String) : [])
  }

  function start() {
    setFirstDue(istDateOffset(30))
    resize('3')
    setOpen(true)
  }

  const sum = Math.round(amounts.reduce((s, a) => s + (Number(a) || 0), 0) * 100) / 100

  async function save() {
    setSaving(true)
    try {
      await createInstalmentPlan(student.studentCourseId!, firstDue, amounts.map(Number))
      addToast({ title: 'EMI plan saved', description: `${amounts.length} instalments for ${student.name}.`, variant: 'success' })
      setOpen(false)
      onChanged()
    } catch (err) {
      addToast({ title: 'Could not save the plan', description: (errorMessage(err) ?? '').replace(/^[A-Z_]+: /, ''), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!window.confirm('Remove this EMI plan? Payments already received are not affected.')) return
    try {
      await cancelInstalmentPlan(student.studentCourseId!)
      addToast({ title: 'EMI plan removed', variant: 'success' })
      onChanged()
    } catch (err) {
      addToast({ title: 'Could not remove the plan', description: errorMessage(err), variant: 'danger' })
    }
  }

  return (
    <Card>
      <CardHeader
        title={`EMI plan${student.installments.length ? ` (${student.installments.filter((i) => i.status === 'paid').length}/${student.installments.length} paid)` : ''}`}
        action={
          !closed && due > 0 ? (
            <Button size="sm" variant="secondary" onClick={start}>
              {student.installments.length ? 'Change plan' : 'Set up EMI'}
            </Button>
          ) : undefined
        }
      />
      <CardContent className="divide-y divide-border">
        {student.installments.length === 0 ? (
          <p className="py-2 text-sm text-fg-muted">{due > 0 ? 'No EMI plan. Set one up to track what is due and when.' : 'Nothing is due.'}</p>
        ) : (
          <>
            {student.installments.map((i) => (
              <div key={i.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div>
                  <p className="text-sm font-medium text-fg">{i.label}</p>
                  <p className="text-xs text-fg-muted">Due {formatDate(i.dueDate)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{formatCurrency(i.amount)}</span>
                  <Badge tone={TONE[i.status]}>{i.status.toUpperCase()}</Badge>
                </div>
              </div>
            ))}
            <button type="button" onClick={remove} className="pt-2 text-xs font-medium text-fg-muted hover:underline">
              Remove plan
            </button>
          </>
        )}
      </CardContent>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="EMI plan"
        subtitle={`${student.name} · ${student.courseName} · ${formatCurrency(due)} due`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving} disabled={!firstDue || amounts.length === 0 || sum !== due}>
              Save plan
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <Input label="Number of instalments" type="number" min={1} max={36} value={count} onChange={(e) => resize(e.target.value)} />
          <Input label="First due date" type="date" min={istToday()} value={firstDue} onChange={(e) => setFirstDue(e.target.value)} />
          {amounts.map((a, i) => (
            <Input key={i} label={`Instalment ${i + 1} (₹)`} type="number" step="0.01" value={a} onChange={(e) => setAmounts((list) => list.map((v, j) => (j === i ? e.target.value : v)))} />
          ))}
          <p className={sum === due ? 'col-span-2 text-xs text-fg-subtle' : 'col-span-2 text-xs text-danger-strong'}>
            Total {formatCurrency(sum)} of {formatCurrency(due)}. Later instalments fall on the same date each month.
          </p>
        </div>
      </Modal>
    </Card>
  )
}
