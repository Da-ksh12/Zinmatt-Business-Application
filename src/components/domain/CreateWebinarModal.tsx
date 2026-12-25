import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { mockApi } from '@/services/mockApi'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import type { Webinar } from '@/data/types'
import { errorMessage } from '@/lib/errors'

interface CreateWebinarModalProps {
  open: boolean
  onClose: () => void
  onCreated: (webinar: Webinar) => void
}

const initialForm = {
  title: '',
  topic: '',
  date: '',
  time: '19:30',
  mode: 'online' as Webinar['mode'],
  platform: 'Zoom',
  batch: '',
  capacity: 60,
  campaign: '',
  description: '',
}

export function CreateWebinarModal({ open, onClose, onCreated }: CreateWebinarModalProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [form, setForm] = useState(initialForm)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit() {
    if (!form.title.trim() || !form.date) {
      addToast({ title: 'Title and date are required', variant: 'danger' })
      return
    }
    if (!isSupabaseConfigured && !form.batch.trim()) {
      addToast({ title: 'Batch name is required', variant: 'danger' })
      return
    }
    setSubmitting(true)
    try {
      const webinar = await mockApi.addWebinar(form)
      onCreated(webinar)
      addToast({ title: 'Webinar scheduled', description: `${webinar.title} · ${webinar.date}`, variant: 'success' })
      setForm(initialForm)
      onClose()
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create Webinar"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            Create Webinar
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Webinar Title"
          placeholder="e.g. Evening Power Batch"
          value={form.title}
          onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
        <Input
          label="Topic / Subtitle"
          placeholder="e.g. Digital Marketing Masterclass — Pro Edition"
          value={form.topic}
          onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
        <Input label="Date" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
        <Input label="Time" type="time" value={form.time} onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))} />
        <Select
          label="Mode"
          value={form.mode}
          onChange={(e) => setForm((f) => ({ ...f, mode: e.target.value as Webinar['mode'] }))}
          options={[
            { label: 'Online', value: 'online' },
            { label: 'Offline', value: 'offline' },
          ]}
        />
        <Select
          label="Platform"
          value={form.platform}
          onChange={(e) => setForm((f) => ({ ...f, platform: e.target.value }))}
          options={[
            { label: 'Zoom', value: 'Zoom' },
            { label: 'Google Meet', value: 'Google Meet' },
            { label: 'YouTube Live', value: 'YouTube Live' },
          ]}
        />
        <Input label="Batch Name" placeholder="Batch 15" value={form.batch} onChange={(e) => setForm((f) => ({ ...f, batch: e.target.value }))} />
        <Input
          label="Capacity"
          type="number"
          value={form.capacity}
          onChange={(e) => setForm((f) => ({ ...f, capacity: Number(e.target.value) }))}
        />
        <Input
          label="Campaign"
          placeholder="Oct_DM_Pro"
          value={form.campaign}
          onChange={(e) => setForm((f) => ({ ...f, campaign: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
        <Textarea
          label="Description"
          placeholder="What will attendees learn?"
          value={form.description}
          onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          wrapperClassName="sm:col-span-2"
        />
      </div>
    </Modal>
  )
}
