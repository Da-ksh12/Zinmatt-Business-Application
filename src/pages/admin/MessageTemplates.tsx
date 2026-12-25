import { useState } from 'react'
import { MessageSquareText, Plus } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listMessageTemplates, upsertMessageTemplate } from '@/services/notifications/notificationService'
import { extractTemplateVariables } from '@/lib/templateEngine'
import type { MessageTemplate, MessageTemplateChannel } from '@/data/types'
import { errorMessage } from '@/lib/errors'

const CHANNEL_OPTIONS: { label: string; value: MessageTemplateChannel }[] = [
  { label: 'WhatsApp', value: 'whatsapp' },
  { label: 'In-app', value: 'in_app' },
]

const KNOWN_VARIABLES = ['student_name', 'course_name', 'batch_name', 'amount', 'due_date', 'associate_name', 'webinar_name', 'webinar_date', 'webinar_time']

/** Admin content management for reusable message templates (brief section
 * 16). Rendering/substitution happens client-side (src/lib/templateEngine.ts)
 * against data the caller already has authorized access to -- this screen
 * only manages the template text itself. */
export function AdminMessageTemplates() {
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [editing, setEditing] = useState<MessageTemplate | null>(null)
  const [creating, setCreating] = useState(false)

  const { data: templates, loading } = useAsync(
    () => (isSupabaseConfigured ? listMessageTemplates() : Promise.resolve([])),
    [refreshKey],
  )

  return (
    <>
      <Header
        title="Message Templates"
        subtitle="Reusable text for WhatsApp and manual communication"
        actions={
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-4" /> New Template
          </Button>
        }
      />
      <PageContainer className="space-y-4">
        {!isSupabaseConfigured ? (
          <EmptyState icon={MessageSquareText} title="Requires Supabase" description="Message templates need a real backend connection." />
        ) : loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-2xl" />
            ))}
          </div>
        ) : (templates ?? []).length === 0 ? (
          <EmptyState icon={MessageSquareText} title="No templates yet" description="Create one to reuse across WhatsApp and manual sharing." action={<Button onClick={() => setCreating(true)}>New Template</Button>} />
        ) : (
          <div className="space-y-3">
            {templates?.map((t) => (
              <Card key={t.id} className="cursor-pointer" onClick={() => setEditing(t)}>
                <CardContent className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-fg">{t.name}</p>
                    <Badge tone="info">{t.channel}</Badge>
                  </div>
                  <p className="text-xs text-fg-subtle">Key: {t.key}</p>
                  <p className="line-clamp-2 text-sm text-fg-muted">{t.body}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {t.variables.map((v) => (
                      <Badge key={v} tone="neutral">{`{${v}}`}</Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </PageContainer>

      <TemplateEditorModal
        open={creating || Boolean(editing)}
        initial={editing}
        onClose={() => {
          setCreating(false)
          setEditing(null)
        }}
        onSaved={() => {
          setRefreshKey((k) => k + 1)
          addToast({ title: 'Template saved', variant: 'success' })
        }}
      />
    </>
  )
}

function TemplateEditorModal({
  open,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean
  initial: MessageTemplate | null
  onClose: () => void
  onSaved: () => void
}) {
  const addToast = useUiStore((s) => s.addToast)
  const [key, setKey] = useState(initial?.key ?? '')
  const [name, setName] = useState(initial?.name ?? '')
  const [channel, setChannel] = useState<MessageTemplateChannel>(initial?.channel ?? 'whatsapp')
  const [body, setBody] = useState(initial?.body ?? '')
  const [saving, setSaving] = useState(false)

  async function handleSave() {
    if (!key.trim() || !name.trim() || !body.trim()) {
      addToast({ title: 'Key, name and message are required', variant: 'danger' })
      return
    }
    setSaving(true)
    try {
      await upsertMessageTemplate({ key: key.trim(), name: name.trim(), channel, body, variables: extractTemplateVariables(body) })
      onSaved()
      onClose()
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? 'Edit Template' : 'New Template'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} loading={saving} disabled={!key.trim() || !name.trim() || !body.trim()}>Save</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Key" placeholder="PAYMENT_REMINDER" value={key} onChange={(e) => setKey(e.target.value)} disabled={Boolean(initial)} />
        <Input label="Name" placeholder="Payment Reminder" value={name} onChange={(e) => setName(e.target.value)} />
        <Select label="Channel" options={CHANNEL_OPTIONS} value={channel} onChange={(e) => setChannel(e.target.value as MessageTemplateChannel)} />
        <Textarea
          label="Message"
          hint={`Available variables: ${KNOWN_VARIABLES.map((v) => `{${v}}`).join(', ')}`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={4}
        />
      </div>
    </Modal>
  )
}
