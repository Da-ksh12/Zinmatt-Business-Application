import { useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { useSessionStore } from '@/store/sessionStore'
import { useAuthStore } from '@/store/authStore'
import { addStudentNote, listStudentNotes } from '@/services/reports/reportService'
import { formatDate } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

/** Notes saved to the database, newest first. */
export function StudentNotes({ studentId, enrollmentNote }: { studentId: string; enrollmentNote?: string }) {
  const addToast = useUiStore((s) => s.addToast)
  const organizationId = useSessionStore((s) => s.access?.organizationId)
  const userId = useAuthStore((s) => s.currentAssociateId)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const { data, error } = useAsync(() => listStudentNotes(studentId), [studentId, refresh])

  async function add() {
    if (!draft.trim() || !organizationId) return
    setSaving(true)
    try {
      await addStudentNote(studentId, organizationId, userId, draft.trim())
      setDraft('')
      setRefresh((k) => k + 1)
      addToast({ title: 'Note saved', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not save the note', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3">
          <Textarea placeholder="Add a note about this student…" value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={2000} />
          <Button onClick={add} loading={saving} disabled={!draft.trim()}>
            <Plus className="size-4" /> Add Note
          </Button>
        </CardContent>
      </Card>
      {error && <p className="text-sm text-danger-strong">{errorMessage(error)}</p>}
      {(data ?? []).length === 0 && !enrollmentNote ? (
        <EmptyState icon={FileText} title="No notes yet" description="Add the first note about this student." />
      ) : (
        <div className="space-y-3">
          {(data ?? []).map((n) => (
            <Card key={n.id}>
              <CardContent>
                <p className="whitespace-pre-wrap text-sm text-fg">{n.text}</p>
                <p className="mt-1.5 text-xs text-fg-subtle">
                  {formatDate(n.date, { withTime: true })} · {n.author}
                </p>
              </CardContent>
            </Card>
          ))}
          {enrollmentNote && (
            <Card>
              <CardContent>
                <p className="whitespace-pre-wrap text-sm text-fg">{enrollmentNote}</p>
                <p className="mt-1.5 text-xs text-fg-subtle">Written at enrollment</p>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
