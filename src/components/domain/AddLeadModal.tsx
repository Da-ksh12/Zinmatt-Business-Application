import { useEffect, useState } from 'react'
import { useAsync } from '@/hooks/useAsync'
import { searchPeople } from '@/services/people/peopleService'
import { phoneKey } from '@/lib/utils'
import { Modal } from '@/components/ui/Modal'
import { Input, Select } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { LEAD_SOURCES } from '@/data/mock/generators'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { listLeadSources } from '@/services/leads/leadService'
import { leadStatusMeta } from '@/lib/status'
import type { Lead } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface AddLeadModalProps {
  open: boolean
  onClose: () => void
  onCreated: (lead: Lead) => void
}

export function AddLeadModal({ open, onClose, onCreated }: AddLeadModalProps) {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const [sources, setSources] = useState<string[]>(LEAD_SOURCES)
  const [form, setForm] = useState({ name: '', phone: '', email: '', source: LEAD_SOURCES[0], campaign: '' })
  const [submitting, setSubmitting] = useState(false)
  const [duplicate, setDuplicate] = useState<{ id?: string; name?: string; status?: string } | null>(null)

  useEffect(() => {
    if (!isSupabaseConfigured || !open) return
    listLeadSources()
      .then((names) => {
        if (names.length > 0) setSources(names)
      })
      .catch(() => {})
  }, [open])

  // A number that already belongs to a student fills their details in.
  const typedKey = phoneKey(form.phone)
  const { data: matches } = useAsync(() => (isSupabaseConfigured && open && typedKey ? searchPeople(typedKey) : Promise.resolve([])), [open, typedKey])
  const existing = typedKey ? (matches ?? []).find((m) => phoneKey(m.phone) === typedKey) : undefined
  useEffect(() => {
    if (existing) setForm((f) => ({ ...f, name: f.name || existing.name, email: f.email || existing.email }))
  }, [existing?.id])

  async function handleSubmit(force = false) {
    if (!form.name.trim() || !form.phone.trim()) {
      addToast({ title: 'Name and phone are required', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const result = await mockApi.addLead({ ...form, associateId }, force)
      if (result.duplicate) {
        setDuplicate({ id: result.existingLeadId, name: result.existingLeadName, status: result.existingLeadStatus })
        return
      }
      if (result.lead) onCreated(result.lead)
      addToast({ title: 'Lead added', description: `${result.lead?.name ?? form.name} is now in your pipeline.`, variant: 'success' })
      setForm({ name: '', phone: '', email: '', source: sources[0], campaign: '' })
      setDuplicate(null)
      onClose()
    } catch (err) {
      addToast({ title: 'Could not add lead', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add New Lead"
      footer={
        duplicate ? (
          <>
            <Button variant="secondary" onClick={() => setDuplicate(null)}>
              Go Back
            </Button>
            <Button onClick={() => handleSubmit(true)} loading={submitting}>
              Create Anyway
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => handleSubmit(false)} loading={submitting}>
              Add Lead
            </Button>
          </>
        )
      }
    >
      {duplicate ? (
        <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-fg">
          <p className="font-semibold">This phone number is already a lead.</p>
          <p className="mt-1 text-fg-muted">
            {duplicate.name ?? 'An existing lead'} is already in the pipeline
            {duplicate.status ? ` (status: ${leadStatusMeta[duplicate.status as keyof typeof leadStatusMeta]?.label ?? duplicate.status})` : ''}.
            You can go back, or create a second lead anyway if this is genuinely a different person.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Full Name"
            placeholder="Rahul Sharma"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <Input
            label="Phone Number"
            placeholder="+91 98765 43210"
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
          />
          {existing && (
            <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-fg sm:col-span-2">
              This number is already your student <span className="font-semibold">{existing.name}</span>. Add them as a lead only if you are selling
              them something new.
            </p>
          )}
          <Input
            label="Email Address"
            placeholder="rahul@gmail.com"
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            wrapperClassName="sm:col-span-2"
          />
          <Select
            label="Lead Source"
            value={form.source}
            onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}
            options={sources.map((s) => ({ label: s, value: s }))}
          />
          <Input
            label="Campaign"
            placeholder="Oct_DM_Pro"
            value={form.campaign}
            onChange={(e) => setForm((f) => ({ ...f, campaign: e.target.value }))}
          />
        </div>
      )}
    </Modal>
  )
}
