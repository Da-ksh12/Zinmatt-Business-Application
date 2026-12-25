import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { supabase } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { listMainFranchises } from '@/services/admin/orgUnitService'

/** Makes an associate the owner of a new franchise or sub-franchise. */
export function UpgradeAssociateModal({ open, onClose, associateId, associateName }: { open: boolean; onClose: () => void; associateId: string; associateName: string }) {
  const addToast = useUiStore((s) => s.addToast)
  const navigate = useNavigate()
  const [type, setType] = useState<'franchise' | 'sub_franchise'>('sub_franchise')
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: mains } = useAsync(() => (open ? listMainFranchises() : Promise.resolve([])), [open])
  const ready = Boolean(name.trim() && (type === 'franchise' || parent))

  async function save() {
    setBusy(true)
    try {
      const { error } = await supabase!.rpc('upgrade_associate', { p_associate_id: associateId, p_type: type, p_name: name.trim(), p_parent_id: type === 'sub_franchise' ? parent : null })
      if (error) throw error
      addToast({ title: 'Upgraded', description: `${associateName} now owns ${name.trim()}.`, variant: 'success' })
      onClose()
      navigate(type === 'franchise' ? '/admin/main-franchises' : '/admin/sub-franchises')
    } catch (err) {
      addToast({ title: 'Could not upgrade', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Upgrade to franchise"
      subtitle={associateName}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!ready}>
            Upgrade
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Select label="Make them" value={type} onChange={(e) => setType(e.target.value as typeof type)} options={[{ value: 'sub_franchise', label: 'Sub-franchise owner' }, { value: 'franchise', label: 'Main franchise owner' }]} />
        <Input label="Franchise name" value={name} onChange={(e) => setName(e.target.value)} />
        {type === 'sub_franchise' && (
          <Select label="Under main franchise" value={parent} onChange={(e) => setParent(e.target.value)} options={[{ value: '', label: 'Choose…' }, ...(mains ?? []).map((m) => ({ value: m.orgUnitId, label: m.name }))]} />
        )}
        <p className="text-xs text-fg-subtle">
          Same login and password. Their leads and students move into the new franchise, and they stop being an associate. Any pending commission has to be paid first.
        </p>
      </div>
    </Modal>
  )
}
