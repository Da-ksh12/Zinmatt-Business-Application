import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { useUiStore } from '@/store/uiStore'
import { createMainFranchise, createMainFranchiseOwner } from '@/services/admin/orgUnitService'
import { CredentialsModal } from './CredentialsModal'
import { errorMessage } from '@/lib/errors'
import type { OrgUnitOwnerCredentials } from '@/services/admin/orgUnitService'

interface CreateMainFranchiseModalProps {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMPTY_FORM = { name: '', code: '', contactPhone: '', ownerName: '', ownerEmail: '', ownerPassword: '' }

/** Admin-only: creates the Main Franchise itself, then its owner's login in
 * the same step (an admin-set or generated password, no email invite --
 * same posture as CreateAssociateModal). */
export function CreateMainFranchiseModal({ open, onClose, onCreated }: CreateMainFranchiseModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [form, setForm] = useState(EMPTY_FORM)
  const [submitting, setSubmitting] = useState(false)
  const [created, setCreated] = useState<OrgUnitOwnerCredentials | null>(null)

  function reset() {
    setForm(EMPTY_FORM)
  }

  async function handleSubmit() {
    if (!form.name.trim()) {
      addToast({ title: 'Franchise name is required', variant: 'danger' })
      return
    }
    if (!form.ownerName.trim() || !form.ownerEmail.trim()) {
      addToast({ title: "Owner name and email are required", variant: 'danger' })
      return
    }
    if (form.ownerPassword && form.ownerPassword.length < 8) {
      addToast({ title: 'Password too short', description: 'Use at least 8 characters, or leave blank to auto-generate.', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const { orgUnitId } = await createMainFranchise({ name: form.name.trim(), code: form.code.trim() || undefined, contactPhone: form.contactPhone.trim() || undefined, contactEmail: form.ownerEmail.trim() })
      try {
        const creds = await createMainFranchiseOwner({
          fullName: form.ownerName.trim(),
          email: form.ownerEmail.trim(),
          password: form.ownerPassword || undefined,
          orgUnitId,
        })
        setCreated(creds)
        addToast({ title: 'Main Franchise created', variant: 'success' })
      } catch (ownerErr) {
        addToast({
          title: 'Franchise created, but the owner login failed',
          description: `${errorMessage(ownerErr)} — you can add an owner from the franchise's detail page.`,
          variant: 'danger',
        })
      }
      reset()
      onCreated()
      onClose()
    } catch (err) {
      addToast({ title: 'Could not create the Main Franchise', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Create Main Franchise"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} loading={submitting}>
              Create
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4">
          <Input label="Franchise Name" placeholder="Delhi Central" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          <Input label="Code (optional)" placeholder="DEL-01" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} />
          <Input label="Contact Phone (optional)" value={form.contactPhone} onChange={(e) => setForm((f) => ({ ...f, contactPhone: e.target.value }))} />
          <div className="border-t border-border pt-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Owner login</p>
            <div className="grid grid-cols-1 gap-4">
              <Input label="Owner Name" placeholder="Rohan Mehta" value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} />
              <Input label="Owner Email (their username)" type="email" value={form.ownerEmail} onChange={(e) => setForm((f) => ({ ...f, ownerEmail: e.target.value }))} />
              <Input label="Password" placeholder="Leave blank to auto-generate" value={form.ownerPassword} onChange={(e) => setForm((f) => ({ ...f, ownerPassword: e.target.value }))} />
            </div>
          </div>
        </div>
      </Modal>

      <CredentialsModal open={created !== null} onClose={() => setCreated(null)} title="Main Franchise owner created" email={created?.email ?? ''} password={created?.password ?? ''} />
    </>
  )
}
