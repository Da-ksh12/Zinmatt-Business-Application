import { supabase } from '@/lib/supabaseClient'
import type { Course, CourseTier } from '@/data/types'

export interface Batch {
  id: string
  courseId: string
  name: string
  timing?: string
  startDate?: string
  status: 'active' | 'completed' | 'cancelled'
  capacity?: number
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

interface CourseRow {
  id: string
  name: string
  tier: string | null
  default_fee: number
}

export async function listCourses(): Promise<Course[]> {
  const client = requireClient()
  const { data, error } = await client.from('courses').select('id, name, tier, default_fee').eq('is_active', true).order('name')
  if (error) throw error
  return ((data ?? []) as CourseRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    tier: (r.tier ?? 'Basic') as CourseTier,
    price: Number(r.default_fee),
  }))
}

interface BatchRow {
  id: string
  course_id: string
  name: string
  start_date: string | null
  status: 'active' | 'completed' | 'cancelled'
  capacity: number | null
  timing: string | null
}

export async function listBatches(courseId: string): Promise<Batch[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('batches')
    .select('id, course_id, name, start_date, status, capacity, timing')
    .eq('course_id', courseId)
    .eq('status', 'active')
    .order('start_date', { ascending: false })
  if (error) throw error
  return ((data ?? []) as BatchRow[]).map((r) => ({
    id: r.id,
    courseId: r.course_id,
    name: r.name,
    startDate: r.start_date ?? undefined,
    status: r.status,
    capacity: r.capacity ?? undefined,
    timing: r.timing ?? undefined,
  }))
}

// ---------------------------------------------------------------------------
// Admin course/batch management. Writes go straight to the tables and are
// enforced by RLS (courses_write / batches_write: admin+ within their own
// organization) -- an associate calling these gets a permission error.
// ---------------------------------------------------------------------------

export interface AdminCourse {
  id: string
  name: string
  tier?: string
  defaultFee: number
  durationWeeks: number
  mode: 'online' | 'offline'
  isActive: boolean
  batches: Batch[]
}

interface AdminCourseRow {
  id: string
  name: string
  tier: string | null
  default_fee: number
  duration_weeks: number
  mode: 'online' | 'offline'
  is_active: boolean
  batches: BatchRow[] | null
}

export async function listCoursesWithBatches(): Promise<AdminCourse[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('courses')
    .select('id, name, tier, default_fee, duration_weeks, mode, is_active, batches ( id, course_id, name, timing, start_date, status, capacity )')
    .order('created_at', { ascending: false })
  if (error) throw error
  return ((data ?? []) as unknown as AdminCourseRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    tier: r.tier ?? undefined,
    defaultFee: Number(r.default_fee),
    durationWeeks: r.duration_weeks,
    mode: r.mode,
    isActive: r.is_active,
    batches: (r.batches ?? [])
      .map((b) => ({
        id: b.id,
        courseId: b.course_id,
        name: b.name,
        timing: (b as { timing?: string | null }).timing ?? undefined,
        startDate: b.start_date ?? undefined,
        status: b.status,
        capacity: b.capacity ?? undefined,
      }))
      .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? '')),
  }))
}

export async function createCourse(
  organizationId: string,
  input: { name: string; tier?: string; defaultFee: number; durationWeeks: number; mode: 'online' | 'offline' },
): Promise<void> {
  const { error } = await requireClient().from('courses').insert({
    organization_id: organizationId,
    name: input.name,
    tier: input.tier || null,
    default_fee: input.defaultFee,
    duration_weeks: input.durationWeeks,
    mode: input.mode,
  })
  if (error) throw error
}

export async function setCourseActive(id: string, isActive: boolean): Promise<void> {
  const { error } = await requireClient().from('courses').update({ is_active: isActive }).eq('id', id)
  if (error) throw error
}

export async function setBatchTiming(id: string, timing: string): Promise<void> {
  const { error } = await requireClient().from('batches').update({ timing: timing.trim() || null }).eq('id', id)
  if (error) throw error
}

export async function createBatch(input: { courseId: string; name: string; timing?: string; startDate?: string; capacity?: number }): Promise<void> {
  const { error } = await requireClient().from('batches').insert({
    course_id: input.courseId,
    name: input.name,
    timing: input.timing || null,
    start_date: input.startDate || null,
    capacity: input.capacity ?? null,
  })
  if (error) throw error
}

export async function setBatchStatus(id: string, status: Batch['status']): Promise<void> {
  const { error } = await requireClient().from('batches').update({ status }).eq('id', id)
  if (error) throw error
}
