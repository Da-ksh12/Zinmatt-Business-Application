import { useMemo, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { useAsync } from '@/hooks/useAsync'
import { useOrgScope } from '@/hooks/useOrgScope'
import { useUiStore } from '@/store/uiStore'
import { listMainFranchises, listSubFranchises, moveAssociateOrgUnit } from '@/services/admin/orgUnitService'
import { errorMessage } from '@/lib/errors'

interface MoveAssociateModalProps {
  open: boolean
  onClose: () => void
  associateId: string
  associateName: string
  onMoved: () => void
}

/** Only ever rendered when useCan().moveAssociate is true (Admin, or a Main
 * Franchise moving within its own subtree -- see src/hooks/useCan.ts). The
 * destination list itself is also scope-limited: an Admin sees every Main
 * Franchise and Sub-Franchise; a Main Franchise sees only its own unit and
 * its own Sub-Franchises -- it can never move an associate into another
 * Main Franchise's tree because that option never appears here, not
 * because a server error blocks it after the fact. */
export function MoveAssociateModal({ open, onClose, associateId, associateName, onMoved }: MoveAssociateModalProps) {
  const scope = useOrgScope()
  const addToast = useUiStore((s) => s.addToast)
  const [target, setTarget] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const { data: mainFranchises } = useAsync(() => (open && scope.isAdmin ? listMainFranchises() : Promise.resolve([])), [open, scope.isAdmin])
  const { data: subFranchises } = useAsync(() => (open ? listSubFranchises() : Promise.resolve([])), [open])

  const options = useMemo(() => {
    const opts: { label: string; value: string }[] = []
    if (scope.isAdmin) {
      for (const m of mainFranchises ?? []) opts.push({ label: `Main Franchise: ${m.name}`, value: m.orgUnitId })
    } else if (scope.isMainFranchise && scope.orgUnitId) {
      opts.push({ label: 'This Main Franchise (direct)', value: scope.orgUnitId })
    }
    for (const s of subFranchises ?? []) opts.push({ label: `Sub-Franchise: ${s.name} (under ${s.mainFranchiseName})`, value: s.orgUnitId })
    return opts
  }, [mainFranchises, subFranchises, scope.isAdmin, scope.isMainFranchise, scope.orgUnitId])

  async function handleSubmit() {
    if (!target) {
      addToast({ title: 'Choose a destination', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      await moveAssociateOrgUnit(associateId, target)
      addToast({ title: `${associateName} moved`, variant: 'success' })
      setTarget('')
      onMoved()
      onClose()
    } catch (err) {
      addToast({ title: 'Could not move this associate', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Move ${associateName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting} disabled={!target}>
            Move
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Select
          label="Move to"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          options={[{ label: 'Select a destination…', value: '' }, ...options]}
        />
        <p className="text-xs text-fg-subtle">
          Only changes where {associateName} is placed going forward — their existing leads, students and payments keep the
          franchise that owned them at the time, nothing is rewritten.
        </p>
      </div>
    </Modal>
  )
}
