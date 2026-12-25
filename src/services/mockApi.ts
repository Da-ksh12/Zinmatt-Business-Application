import { sleep } from '@/lib/utils'
import {
  activityLog,
  associateById,
  associates,
  courseById,
  followUps,
  leads,
  revenueTrend,
  students,
  transactions,
  webinars,
} from '@/data/mock'
import type { CallLogEntry, EmiInstallment, FollowUp, Lead, Student, Transaction, Webinar } from '@/data/types'
import type {
  AddLeadResult,
  AdminOverviewSummary,
  AssociateDashboardSummary,
  FollowUpFilters,
  LeadFilters,
  StudentFilters,
  WebinarFilters,
  ZinmattApi,
} from './api'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import * as leadService from './leads/leadService'
import * as webinarService from './webinars/webinarService'
import * as followupService from './followups/followupService'
import * as studentService from './students/studentService'

const LATENCY = 260
const WEBINAR_COVER_COLORS = ['#EA4A0E', '#2563EB', '#15883F', '#7C3AED', '#B46207', '#DB2777']

function nextId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

const callLog: CallLogEntry[] = []

// 'converted' is deliberately absent -- a call outcome must never blindly
// convert a lead (brief section 7/29), in mock mode either. logCall() below
// leaves the status untouched for that one outcome instead of looking it up
// here.
const outcomeToStatus: Partial<Record<CallLogEntry['outcome'], Lead['status']>> = {
  interested: 'interested',
  call_back: 'follow_up',
  not_interested: 'not_interested',
  no_answer: 'no_answer',
  wrong_number: 'wrong_number',
}

function matchesSearch(haystack: string[], search: string): boolean {
  const q = search.trim().toLowerCase()
  if (!q) return true
  return haystack.some((h) => h.toLowerCase().includes(q))
}

function isWithinDays(dateStr: string, days: number): boolean {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const target = new Date(dateStr)
  const diff = (target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
  return diff >= 0 && diff <= days
}

export const mockApi: ZinmattApi = {
  async getDashboardSummary(associateId) {
    await sleep(LATENCY)
    const associate = associates.find((a) => a.id === associateId) ?? associates[0]

    const followUpsToday = followUps.filter(
      (f) => f.associateId === associateId && f.status !== 'completed' && f.date === new Date().toISOString().slice(0, 10),
    ).length

    const emiDueThisWeek = students
      .filter((s) => s.associateId === associateId)
      .flatMap((s) => s.installments)
      .filter((i) => (i.status === 'due' || i.status === 'overdue') && isWithinDays(i.dueDate, 7))
      .reduce((sum, i) => sum + i.amount, 0)

    const activeLeads = leads.filter(
      (l) => l.associateId === associateId && l.status !== 'converted' && l.status !== 'not_interested',
    ).length

    const upcoming = webinars
      .filter((w) => w.status === 'upcoming')
      .sort((a, b) => new Date(`${a.date}T${a.time}`).getTime() - new Date(`${b.date}T${b.time}`).getTime())

    return {
      associate,
      revenueThisMonth: associate.stats.revenue,
      revenueGrowthPct: 18,
      studentsConverted: associate.stats.students,
      studentsConvertedDelta: 8,
      callsMade: associate.stats.callsMade,
      callsMadeDelta: -3,
      conversionRate: associate.stats.conversionRate,
      conversionRateDelta: 4.2,
      commissionEarned: associate.stats.commission,
      activeLeads,
      followUpsToday,
      emiDueThisWeek,
      nextWebinar: upcoming[0],
    } satisfies AssociateDashboardSummary
  },

  async getAdminOverview() {
    await sleep(LATENCY)
    const totalRevenue = associates.reduce((sum, a) => sum + a.stats.revenue, 0)
    const activeStudents = students.length
    const activeAssociates = associates.filter((a) => a.role === 'associate' && a.status === 'active').length
    const pendingEmi = students
      .flatMap((s) => s.installments)
      .filter((i) => i.status === 'due' || i.status === 'overdue')
      .reduce((sum, i) => sum + i.amount, 0)
    // Derived from each associate's own headline stats (not the smaller raw
    // leads/ sample dataset) so this lines up with the leaderboard and each
    // associate's own dashboard numbers.
    const totalLeads = associates.reduce((sum, a) => sum + a.stats.leads, 0)
    const totalConverted = associates.reduce((sum, a) => sum + a.stats.students, 0)

    return {
      totalRevenue,
      activeStudents,
      activeAssociates,
      pendingEmi,
      totalLeads,
      conversionRate: Math.round((totalConverted / totalLeads) * 1000) / 10,
    } satisfies AdminOverviewSummary
  },

  async listLeads(filters?: LeadFilters) {
    if (isSupabaseConfigured) return leadService.searchLeads(filters)

    await sleep(LATENCY)
    return leads.filter((l) => {
      if (filters?.associateId && l.associateId !== filters.associateId) return false
      if (filters?.status && filters.status !== 'all' && l.status !== filters.status) return false
      if (filters?.temperature && filters.temperature !== 'all' && l.temperature !== filters.temperature) return false
      if (filters?.search && !matchesSearch([l.name, l.phone, l.email], filters.search)) return false
      if (filters?.webinarIds?.length && (!l.webinarId || !filters.webinarIds.includes(l.webinarId))) return false
      return true
    })
  },

  async getLead(id) {
    if (isSupabaseConfigured) return leadService.getLeadById(id)

    await sleep(LATENCY / 2)
    return leads.find((l) => l.id === id)
  },

  async addLead(input, force = false): Promise<AddLeadResult> {
    if (isSupabaseConfigured) return leadService.createLead(input, force)

    await sleep(LATENCY)
    // Mocks the same duplicate-detection contract the real backend enforces
    // (supabase/migrations/20260101000030_lead_create_and_duplicates.sql),
    // matching on the same trimmed-digits comparison as app.normalize_phone.
    const normalized = input.phone.replace(/\D/g, '')
    const existing = leads.find((l) => l.phone.replace(/\D/g, '') === normalized)
    if (existing && !force) {
      return { duplicate: true, existingLeadId: existing.id, existingLeadName: existing.name, existingLeadStatus: existing.status }
    }

    const lead: Lead = {
      id: nextId('l'),
      name: input.name,
      phone: input.phone,
      email: input.email,
      source: input.source,
      campaign: input.campaign,
      status: 'new',
      temperature: 'cold',
      associateId: input.associateId,
      createdDate: today(),
      callAttempts: 0,
    }
    leads.unshift(lead)
    activityLog.unshift({
      id: nextId('act'),
      actorId: input.associateId,
      actorName: associateById(input.associateId)?.name ?? 'Someone',
      action: 'lead_created',
      entityType: 'lead',
      entityName: lead.name,
      timestamp: new Date().toISOString(),
      detail: `Added via ${input.source}`,
    })
    return { duplicate: false, lead }
  },

  async updateLeadStatus(id, status, notes) {
    if (isSupabaseConfigured) {
      await leadService.updateLeadStatus(id, status)
      const updated = await leadService.getLeadById(id)
      if (!updated) throw new Error(`Lead not found: ${id}`)
      return updated
    }

    await sleep(LATENCY / 2)
    const lead = leads.find((l) => l.id === id)
    if (!lead) throw new Error(`Lead not found: ${id}`)
    lead.status = status
    lead.lastContact = today()
    if (notes) lead.notes = notes
    activityLog.unshift({
      id: nextId('act'),
      actorId: lead.associateId,
      actorName: associateById(lead.associateId)?.name ?? 'Someone',
      action: 'lead_status_changed',
      entityType: 'lead',
      entityName: lead.name,
      timestamp: new Date().toISOString(),
      detail: `Status changed to ${status.replace('_', ' ')}`,
    })
    return lead
  },

  async updateLeadTemperature(id, temperature) {
    if (isSupabaseConfigured) {
      await leadService.updateLeadTemperature(id, temperature)
      const updated = await leadService.getLeadById(id)
      if (!updated) throw new Error(`Lead not found: ${id}`)
      return updated
    }

    await sleep(LATENCY / 2)
    const lead = leads.find((l) => l.id === id)
    if (!lead) throw new Error(`Lead not found: ${id}`)
    lead.temperature = temperature
    return lead
  },

  async logCall(leadId, entry) {
    await sleep(LATENCY)
    const lead = leads.find((l) => l.id === leadId)
    if (!lead) throw new Error(`Lead not found: ${leadId}`)
    callLog.unshift({ ...entry, id: nextId('call'), leadId, timestamp: new Date().toISOString() })
    lead.callAttempts += 1
    lead.lastContact = today()
    lead.status = outcomeToStatus[entry.outcome] ?? lead.status
    if (entry.notes) lead.notes = entry.notes
    return lead
  },

  async listWebinars(filters?: WebinarFilters) {
    if (isSupabaseConfigured) return webinarService.searchWebinars(filters)

    await sleep(LATENCY)
    return webinars.filter((w) => {
      if (filters?.status && filters.status !== 'all' && w.status !== filters.status) return false
      return true
    })
  },

  async getWebinar(id) {
    if (isSupabaseConfigured) return webinarService.getWebinarById(id)

    await sleep(LATENCY / 2)
    return webinars.find((w) => w.id === id)
  },

  async addWebinar(input) {
    if (isSupabaseConfigured) return webinarService.createWebinar(input)

    await sleep(LATENCY)
    const webinar: Webinar = {
      id: nextId('w'),
      title: input.title,
      topic: input.topic,
      date: input.date,
      time: input.time,
      mode: input.mode,
      platform: input.platform,
      batch: input.batch,
      capacity: input.capacity,
      campaign: input.campaign,
      description: input.description,
      status: 'draft',
      coverColor: WEBINAR_COVER_COLORS[webinars.length % WEBINAR_COVER_COLORS.length],
      registered: 0,
      attended: 0,
      interested: 0,
      converted: 0,
      revenue: 0,
    }
    webinars.unshift(webinar)
    return webinar
  },

  async listStudents(filters?: StudentFilters) {
    if (isSupabaseConfigured) return studentService.searchStudents(filters)

    await sleep(LATENCY)
    return students.filter((s) => {
      if (filters?.associateId && s.associateId !== filters.associateId) return false
      if (filters?.paymentStatus && filters.paymentStatus !== 'all' && s.paymentStatus !== filters.paymentStatus) return false
      if (filters?.courseTier && filters.courseTier !== 'all' && s.courseTier !== filters.courseTier) return false
      if (filters?.search && !matchesSearch([s.name, s.phone, s.email], filters.search)) return false
      return true
    })
  },

  async getStudent(id, studentCourseId) {
    if (isSupabaseConfigured) return studentService.getStudentById(id, studentCourseId)

    await sleep(LATENCY / 2)
    return students.find((s) => s.id === id)
  },

  async enrollStudent(input) {
    if (isSupabaseConfigured) return studentService.enrollStudent(input)

    await sleep(LATENCY)
    const course = courseById(input.courseId)
    const enrolledDate = today()
    const courseFee = input.courseFee ?? course.price
    // Flexible initial payment (brief section 5): any amount from 0 up to
    // the full fee, not a forced full/3-way EMI split. paymentMode is kept
    // only as a fallback for callers that never pass an explicit amount.
    const amountPaid = Math.min(input.initialPaymentAmount ?? (input.paymentMode === 'full' ? courseFee : 0), courseFee)

    const installments: EmiInstallment[] =
      amountPaid > 0
        ? [
            {
              id: 'emi-1',
              label: amountPaid >= courseFee ? 'Full Payment' : 'Initial Payment',
              amount: amountPaid,
              dueDate: enrolledDate,
              status: 'paid',
              paidDate: enrolledDate,
              paidMode: input.initialPaymentMethod ?? 'upi',
              reference: input.initialPaymentReference,
            },
          ]
        : []

    const student: Student = {
      id: nextId('s'),
      name: input.name,
      phone: input.phone,
      email: input.email,
      courseId: course.id,
      courseName: course.name,
      courseTier: course.tier,
      batch: input.batch,
      associateId: input.associateId,
      enrolledDate,
      courseFee,
      amountPaid,
      paymentStatus: amountPaid >= courseFee ? 'paid' : amountPaid > 0 ? 'partial' : 'pending',
      installments,
      progress: 0,
      notes: input.notes,
      studentCourseId: undefined,
    }
    students.unshift(student)

    if (input.leadId) {
      const lead = leads.find((l) => l.id === input.leadId)
      if (lead) {
        lead.status = 'converted'
        lead.lastContact = enrolledDate
      }
    }

    const associate = associateById(input.associateId)
    if (associate) {
      associate.stats.students += 1
      associate.stats.revenue += student.amountPaid
    }

    activityLog.unshift({
      id: nextId('act'),
      actorId: input.associateId,
      actorName: associate?.name ?? 'Someone',
      action: 'student_converted',
      entityType: 'student',
      entityName: student.name,
      timestamp: new Date().toISOString(),
      detail: `Enrolled in ${course.name} — ${input.batch}`,
    })

    return student
  },

  async listTransactions(associateId, studentId) {
    if (isSupabaseConfigured) return studentService.listTransactions(associateId, studentId)

    await sleep(LATENCY)
    return associateId ? transactions.filter((t) => t.associateId === associateId) : transactions
  },

  async listOpenEnrollments() {
    if (isSupabaseConfigured) return studentService.listOpenEnrollments()
    return []
  },

  async listUnreconciledPayments(associateId) {
    if (isSupabaseConfigured) return studentService.listUnreconciledPayments(associateId)
    await sleep(LATENCY / 2)
    return []
  },

  async reconcilePayment(paymentId, studentCourseId) {
    if (isSupabaseConfigured) return studentService.reconcilePayment(paymentId, studentCourseId)
    throw new Error('Reconciling a payment requires Supabase to be configured.')
  },

  async generateReceipt(paymentId) {
    if (isSupabaseConfigured) return studentService.generateReceipt(paymentId)
    await sleep(LATENCY / 2)
    return { receiptNumber: `INV-${paymentId.slice(0, 6).toUpperCase()}`, amount: 0, issuedAt: new Date().toISOString() }
  },

  async recordPayment(input) {
    if (isSupabaseConfigured) return studentService.recordPayment(input)

    await sleep(LATENCY)
    const student = students.find((s) => s.id === input.studentId)
    if (!student) throw new Error(`Student not found: ${input.studentId}`)

    const installment =
      student.installments.find((i) => i.id === input.installmentId) ??
      student.installments.find((i) => i.status === 'due' || i.status === 'overdue')

    if (installment) {
      installment.status = 'paid'
      installment.paidDate = input.date
      installment.paidMode = input.mode
      installment.reference = input.reference
    }

    student.amountPaid += input.amount
    const nextDue = student.installments.find((i) => i.status === 'due' || i.status === 'overdue')
    if (student.amountPaid >= student.courseFee) student.paymentStatus = 'paid'
    else if (nextDue?.status === 'overdue') student.paymentStatus = 'overdue'
    else student.paymentStatus = 'partial'

    const transaction: Transaction = {
      id: nextId('txn'),
      studentId: student.id,
      studentName: student.name,
      amount: input.amount,
      mode: input.mode,
      reference: input.reference,
      date: input.date,
      type: student.installments.length === 1 ? 'full_payment' : 'emi',
      installmentLabel: installment?.label,
      associateId: input.associateId,
    }
    transactions.unshift(transaction)

    activityLog.unshift({
      id: nextId('act'),
      actorId: input.associateId,
      actorName: associateById(input.associateId)?.name ?? 'Someone',
      action: 'payment_recorded',
      entityType: 'payment',
      entityName: student.name,
      timestamp: new Date().toISOString(),
      detail: `₹${input.amount.toLocaleString('en-IN')} received via ${input.mode.toUpperCase()}`,
    })

    return transaction
  },

  async listFollowUps(filters?: FollowUpFilters) {
    if (isSupabaseConfigured) return followupService.searchFollowUps(filters)

    await sleep(LATENCY)
    const todayStr = today()
    // Mirrors the backend: "overdue" is derived from (active status + due
    // time in the past), never trusted from a stored status alone (a legacy
    // 'overdue' row is still honored, matching followup_status_transitions).
    const isActive = (f: FollowUp) => f.status === 'pending' || f.status === 'in_progress' || f.status === 'snoozed' || f.status === 'overdue'
    const isOverdue = (f: FollowUp) =>
      (f.status === 'pending' || f.status === 'in_progress' || f.status === 'overdue') && new Date(`${f.date}T${f.time}`).getTime() < Date.now()

    return followUps.filter((f) => {
      if (filters?.associateId && f.associateId !== filters.associateId) return false
      if (filters?.leadId && f.leadId !== filters.leadId) return false
      if (filters?.studentId && f.studentId !== filters.studentId) return false
      if (filters?.statuses?.length && !filters.statuses.includes(f.status)) return false
      if (filters?.priorities?.length && !filters.priorities.includes(f.priority)) return false
      if (filters?.types?.length && !filters.types.includes(f.type)) return false
      if (filters?.search && !matchesSearch([f.personName, f.phone, f.reason], filters.search)) return false
      if (!filters?.bucket) return true
      if (filters.bucket === 'completed') return f.status === 'completed'
      if (filters.bucket === 'cancelled') return f.status === 'cancelled'
      if (filters.bucket === 'overdue') return isOverdue(f)
      if (filters.bucket === 'today') return isActive(f) && f.date === todayStr
      if (filters.bucket === 'upcoming') return isActive(f) && f.date > todayStr && !isOverdue(f)
      return true
    })
  },

  async addFollowUp(input) {
    if (isSupabaseConfigured) return followupService.createFollowUp(input)

    await sleep(LATENCY)
    const followUp: FollowUp = {
      id: nextId('f'),
      leadId: input.leadId,
      studentId: input.studentId,
      personName: input.personName,
      phone: input.phone,
      reason: input.reason,
      notes: input.notes,
      type: input.type ?? 'general',
      date: input.date,
      time: input.time,
      priority: input.priority,
      status: 'pending',
      associateId: input.associateId,
      source: 'manual',
    }
    followUps.unshift(followUp)
    return followUp
  },

  async completeFollowUp(id, outcome, notes, options) {
    const existing = followUps.find((f) => f.id === id)

    if (isSupabaseConfigured) {
      const result = await followupService.completeFollowUp(id, { outcome, notes, ...options }, existing)
      return { followUp: result.followUp, nextFollowUp: result.nextFollowUp }
    }

    await sleep(LATENCY / 2)
    if (!existing) throw new Error(`Follow-up not found: ${id}`)
    existing.status = 'completed'
    existing.outcome = outcome
    existing.completedAt = new Date().toISOString()
    if (notes) existing.notes = notes

    let nextFollowUp: FollowUp | undefined
    if (options?.createNext && options.nextScheduledAt) {
      const alreadyActive = followUps.some(
        (f) =>
          f.id !== existing.id &&
          (f.status === 'pending' || f.status === 'in_progress' || f.status === 'snoozed') &&
          ((existing.leadId && f.leadId === existing.leadId) || (existing.studentId && f.studentId === existing.studentId)),
      )
      if (!alreadyActive) {
        const scheduled = new Date(options.nextScheduledAt)
        nextFollowUp = {
          id: nextId('f'),
          leadId: existing.leadId,
          studentId: existing.studentId,
          personName: existing.personName,
          phone: existing.phone,
          reason: options.nextTitle ?? 'Follow-up',
          type: options.nextType ?? 'call',
          date: scheduled.toISOString().slice(0, 10),
          time: scheduled.toISOString().slice(11, 16),
          priority: existing.priority,
          status: 'pending',
          associateId: existing.associateId,
          source: 'system_generated',
        }
        followUps.unshift(nextFollowUp)
      }
    }
    return { followUp: existing, nextFollowUp }
  },

  async startFollowUp(id) {
    const existing = followUps.find((f) => f.id === id)
    if (isSupabaseConfigured) return followupService.startFollowUp(id, existing)
    await sleep(LATENCY / 2)
    if (!existing) throw new Error(`Follow-up not found: ${id}`)
    existing.status = 'in_progress'
    return existing
  },

  async rescheduleFollowUp(id, date, time) {
    const existing = followUps.find((f) => f.id === id)
    if (isSupabaseConfigured) return followupService.rescheduleFollowUp(id, date, time, existing)
    await sleep(LATENCY / 2)
    if (!existing) throw new Error(`Follow-up not found: ${id}`)
    existing.date = date
    existing.time = time
    if (existing.status === 'missed' || existing.status === 'overdue') existing.status = 'pending'
    return existing
  },

  async snoozeFollowUp(id, snoozeUntil) {
    const existing = followUps.find((f) => f.id === id)
    if (isSupabaseConfigured) return followupService.snoozeFollowUp(id, snoozeUntil, existing)
    await sleep(LATENCY / 2)
    if (!existing) throw new Error(`Follow-up not found: ${id}`)
    const d = new Date(snoozeUntil)
    existing.status = 'snoozed'
    existing.date = d.toISOString().slice(0, 10)
    existing.time = d.toISOString().slice(11, 16)
    existing.snoozeCount = (existing.snoozeCount ?? 0) + 1
    return existing
  },

  async cancelFollowUp(id, reason) {
    const existing = followUps.find((f) => f.id === id)
    if (isSupabaseConfigured) return followupService.cancelFollowUp(id, reason, existing)
    await sleep(LATENCY / 2)
    if (!existing) throw new Error(`Follow-up not found: ${id}`)
    existing.status = 'cancelled'
    existing.cancelReason = reason
    return existing
  },

  async listAssociates() {
    if (isSupabaseConfigured) {
      // Real associates only (the dropdowns/filters/assignment pickers all
      // read this) -- an admin sees the whole org roster, an associate only
      // themselves (get_associate_roster is RLS-scoped, SECURITY INVOKER).
      const roster = await getAssociateRoster()
      return roster.map((r) => ({
        id: r.associateId,
        name: r.name,
        email: r.email ?? '',
        phone: r.phone ?? '',
        role: 'associate' as const,
        status: (r.status === 'active' ? 'active' : 'inactive') as 'active' | 'inactive',
        joinedDate: r.joinedAt,
        avatarColor: '#C2410C',
        avatarUrl: r.avatarUrl,
        stats: {
          leads: r.leadsCount,
          students: r.studentsCount,
          revenue: r.revenueCollected,
          commission: 0,
          conversionRate: r.leadsCount ? Math.round((r.studentsCount / r.leadsCount) * 1000) / 10 : 0,
          callsMade: r.callsCount,
        },
      }))
    }
    await sleep(LATENCY)
    return associates.filter((a) => a.role === 'associate')
  },

  async getAssociate(id) {
    await sleep(LATENCY / 2)
    return associates.find((a) => a.id === id)
  },

  async setAssociateStatus(id, status, adminId, reason) {
    await sleep(LATENCY / 2)
    const associate = associates.find((a) => a.id === id)
    if (!associate) throw new Error(`Associate not found: ${id}`)
    associate.status = status
    activityLog.unshift({
      id: nextId('act'),
      actorId: adminId,
      actorName: associateById(adminId)?.name ?? 'Admin',
      action: status === 'inactive' ? 'associate_deactivated' : status === 'warned' ? 'warning_issued' : 'associate_activated',
      entityType: 'associate',
      entityName: associate.name,
      timestamp: new Date().toISOString(),
      detail: reason,
    })
    return associate
  },

  async listActivity(limit = 20) {
    await sleep(LATENCY)
    return activityLog.slice(0, limit)
  },

  async getRevenueTrend() {
    await sleep(LATENCY / 2)
    return revenueTrend
  },

  async getWebinarPerformance() {
    await sleep(LATENCY)
    const byBatch = new Map<string, { label: string; revenue: number; registered: number; attended: number; converted: number }>()
    for (const w of webinars) {
      const entry = byBatch.get(w.batch) ?? { label: w.batch, revenue: 0, registered: 0, attended: 0, converted: 0 }
      entry.revenue += w.revenue
      entry.registered += w.registered
      entry.attended += w.attended
      entry.converted += w.converted
      byBatch.set(w.batch, entry)
    }
    return Array.from(byBatch.values()).sort((a, b) => b.revenue - a.revenue)
  },
}

/** Mock-mode fallback for bulk-assigning follow-ups to another associate
 * (admin-only). Not part of ZinmattApi (mirrors leadService's bulk ops,
 * which are also called directly rather than through the interface) since
 * it only ever runs disconnected from Supabase, where
 * followupService.bulkAssignFollowUps is used instead. */
export async function mockBulkAssignFollowUps(ids: string[], associateId: string) {
  await sleep(LATENCY)
  let successCount = 0
  for (const id of ids) {
    const f = followUps.find((x) => x.id === id)
    if (f) {
      f.associateId = associateId
      successCount++
    }
  }
  return { success_count: successCount, failure_count: ids.length - successCount, skipped_count: 0, errors: [] as unknown[] }
}
