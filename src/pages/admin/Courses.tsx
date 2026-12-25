import { useRefCodes } from '@/hooks/useRefCodes'
import { useState } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { useAsync } from '@/hooks/useAsync'
import { useSessionStore } from '@/store/sessionStore'
import { useUiStore } from '@/store/uiStore'
import { formatCurrency, formatDate } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import {
  createBatch,
  createCourse,
  listCoursesWithBatches,
  setBatchStatus,
  setBatchTiming,
  setCourseActive,
  type AdminCourse,
  type Batch,
} from '@/services/courses/courseService'
import { errorMessage } from '@/lib/errors'

const MODE_OPTIONS = [
  { value: 'online', label: 'Online' },
  { value: 'offline', label: 'Offline' },
]

const BATCH_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
]

/** /admin/courses -- the courses and batches an associate picks from when
 * enrolling a student. Real Supabase data only (there is no demo version). */
export function AdminCourses() {
  const addToast = useUiStore((s) => s.addToast)
  const organizationId = useSessionStore((s) => s.access?.organizationId)
  const [refreshKey, setRefreshKey] = useState(0)
  const { data: courses, loading } = useAsync(
    () => (isSupabaseConfigured ? listCoursesWithBatches() : Promise.resolve([] as AdminCourse[])),
    [refreshKey],
  )

  const [courseOpen, setCourseOpen] = useState(false)
  const [courseForm, setCourseForm] = useState({ name: '', tier: '', defaultFee: '', durationWeeks: '8', mode: 'online' })
  const [batchFor, setBatchFor] = useState<AdminCourse | null>(null)
  const [batchForm, setBatchForm] = useState({ name: '', timing: '', startDate: '', capacity: '' })
  const [saving, setSaving] = useState(false)

  const refresh = () => setRefreshKey((k) => k + 1)

  const courseCodes = useRefCodes('courses', (courses ?? []).map((x) => x.id))
  const batchCodes = useRefCodes('batches', (courses ?? []).flatMap((x) => x.batches.map((b) => b.id)))

  async function run(action: () => Promise<void>, failTitle: string) {
    setSaving(true)
    try {
      await action()
      refresh()
      return true
    } catch (err) {
      addToast({ title: failTitle, description: errorMessage(err), variant: 'danger' })
      return false
    } finally {
      setSaving(false)
    }
  }

  async function submitCourse() {
    const fee = Number(courseForm.defaultFee)
    if (!courseForm.name.trim() || !organizationId || !(fee >= 0) || courseForm.defaultFee === '') {
      addToast({ title: 'Course name and fee are required', variant: 'danger' })
      return
    }
    const ok = await run(
      () =>
        createCourse(organizationId, {
          name: courseForm.name.trim(),
          tier: courseForm.tier.trim() || undefined,
          defaultFee: fee,
          durationWeeks: Math.max(1, Number(courseForm.durationWeeks) || 1),
          mode: courseForm.mode as 'online' | 'offline',
        }),
      'Could not add course',
    )
    if (ok) {
      addToast({ title: 'Course added', description: courseForm.name.trim(), variant: 'success' })
      setCourseForm({ name: '', tier: '', defaultFee: '', durationWeeks: '8', mode: 'online' })
      setCourseOpen(false)
    }
  }

  async function submitBatch() {
    if (!batchFor || !batchForm.name.trim()) {
      addToast({ title: 'Batch name is required', variant: 'danger' })
      return
    }
    const ok = await run(
      () =>
        createBatch({
          courseId: batchFor.id,
          name: batchForm.name.trim(),
          timing: batchForm.timing.trim() || undefined,
          startDate: batchForm.startDate || undefined,
          capacity: batchForm.capacity ? Number(batchForm.capacity) : undefined,
        }),
      'Could not add batch',
    )
    if (ok) {
      addToast({ title: 'Batch added', description: batchForm.name.trim(), variant: 'success' })
      setBatchForm({ name: '', timing: '', startDate: '', capacity: '' })
      setBatchFor(null)
    }
  }

  return (
    <>
      <Header
        title="Courses & Batches"
        subtitle="What associates can enroll students into"
        actions={
          <Button onClick={() => setCourseOpen(true)}>
            <Plus className="size-4" /> Add Course
          </Button>
        }
      />
      <PageContainer className="space-y-4">
        {loading ? (
          <Skeleton className="h-40 w-full rounded-2xl" />
        ) : (courses ?? []).length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No courses yet"
            description="Add a course (with its fee), then add a batch to it. Associates need at least one active course to enroll a student."
            action={<Button onClick={() => setCourseOpen(true)}>Add your first course</Button>}
          />
        ) : (
          (courses ?? []).map((course) => (
            <Card key={course.id}>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-fg">{course.name}</h2>
                      {courseCodes.get(course.id) && <span className="text-xs text-fg-subtle">{courseCodes.get(course.id)}</span>}
                      {course.tier && <Badge tone="info">{course.tier}</Badge>}
                      <Badge tone={course.isActive ? 'success' : 'neutral'}>{course.isActive ? 'Active' : 'Inactive'}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-fg-muted">
                      {formatCurrency(course.defaultFee)} · {course.durationWeeks} weeks · {course.mode === 'online' ? 'Online' : 'Offline'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setBatchFor(course)}>
                      <Plus className="size-3.5" /> Add Batch
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={saving}
                      onClick={() => run(() => setCourseActive(course.id, !course.isActive), 'Could not update course')}
                    >
                      {course.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  </div>
                </div>

                {course.batches.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-3 text-sm text-fg-muted">
                    No batches yet — add one so students can be enrolled into it.
                  </p>
                ) : (
                  <div className="divide-y divide-border rounded-xl border border-border">
                    {course.batches.map((b: Batch) => (
                      <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg">{b.name}{batchCodes.get(b.id) && <span className="ml-2 text-xs font-normal text-fg-subtle">{batchCodes.get(b.id)}</span>}</p>
                          <p className="text-xs text-fg-muted">
                            {b.startDate ? `Starts ${formatDate(b.startDate)}` : 'No start date'}
                            {b.capacity ? ` · capacity ${b.capacity}` : ''}
                          </p>
                        </div>
                        <input
                          aria-label={`Timing of ${b.name}`}
                          defaultValue={b.timing ?? ''}
                          placeholder="Timing, e.g. 7–9 PM"
                          onBlur={(e) => {
                            if (e.target.value.trim() !== (b.timing ?? '')) void run(() => setBatchTiming(b.id, e.target.value), 'Could not save the timing')
                          }}
                          className="h-9 w-full rounded-lg border border-border bg-surface px-2.5 text-sm text-fg sm:w-40"
                        />
                        <select
                          value={b.status}
                          onChange={(e) => run(() => setBatchStatus(b.id, e.target.value as Batch['status']), 'Could not update batch')}
                          className="h-9 rounded-lg border border-border bg-surface px-2.5 text-sm text-fg"
                        >
                          {BATCH_STATUS_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))
        )}
      </PageContainer>

      <Modal
        open={courseOpen}
        onClose={() => setCourseOpen(false)}
        title="Add Course"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCourseOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitCourse} loading={saving}>
              Add Course
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Course Name" placeholder="Digital Marketing Pro" value={courseForm.name} onChange={(e) => setCourseForm((f) => ({ ...f, name: e.target.value }))} wrapperClassName="sm:col-span-2" />
          <Input label="Course Fee (₹)" type="number" min={0} placeholder="20000" value={courseForm.defaultFee} onChange={(e) => setCourseForm((f) => ({ ...f, defaultFee: e.target.value }))} />
          <Input label="Duration (weeks)" type="number" min={1} value={courseForm.durationWeeks} onChange={(e) => setCourseForm((f) => ({ ...f, durationWeeks: e.target.value }))} />
          <Select label="Mode" value={courseForm.mode} onChange={(e) => setCourseForm((f) => ({ ...f, mode: e.target.value }))} options={MODE_OPTIONS} />
          <Input label="Tier / Level (optional)" placeholder="Pro" value={courseForm.tier} onChange={(e) => setCourseForm((f) => ({ ...f, tier: e.target.value }))} />
        </div>
      </Modal>

      <Modal
        open={batchFor !== null}
        onClose={() => setBatchFor(null)}
        title={batchFor ? `Add Batch — ${batchFor.name}` : 'Add Batch'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setBatchFor(null)}>
              Cancel
            </Button>
            <Button onClick={submitBatch} loading={saving}>
              Add Batch
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Batch Name" placeholder="January Evening" value={batchForm.name} onChange={(e) => setBatchForm((f) => ({ ...f, name: e.target.value }))} />
          <Input label="Batch Timing" placeholder="7–9 PM" value={batchForm.timing} onChange={(e) => setBatchForm((f) => ({ ...f, timing: e.target.value }))} />
          <Input label="Start Date" type="date" value={batchForm.startDate} onChange={(e) => setBatchForm((f) => ({ ...f, startDate: e.target.value }))} />
          <Input label="Capacity (optional)" type="number" min={1} value={batchForm.capacity} onChange={(e) => setBatchForm((f) => ({ ...f, capacity: e.target.value }))} />
        </div>
      </Modal>
    </>
  )
}
