// Our own event-driven automation worker -- this IS the "no Make/Zapier/n8n"
// architecture from docs/events-and-automations.md, not a placeholder for one.
//
// Meant to run on a schedule (pg_cron -> pg_net, or an external cron hitting
// this URL with the service-role key) rather than per-request. Each run:
//   1. claims a batch of unprocessed rows from events.event_log
//   2. turns the ones we can act on today into in_app notifications
//   3. leaves email/sms/whatsapp fan-out as a documented no-op (see
//      notification_preferences / the razorpay-webhook & telephony-webhook
//      README stubs) until a real provider is wired up in a later phase.

import { createServiceClient } from '../_shared/utils/supabaseClient.ts'
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { json, withErrorHandling, HttpError } from '../_shared/utils/response.ts'

interface DomainEvent {
  id: string
  event_type: string
  organization_id: string | null
  payload: Record<string, unknown>
}

Deno.serve(withErrorHandling(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')

  const authHeader = req.headers.get('Authorization') ?? ''
  if (authHeader !== `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`) {
    throw new HttpError(401, 'This function is only callable with the service-role key (scheduler/internal use).')
  }

  const client = createServiceClient()
  const { data: events, error } = await client.rpc('claim_unprocessed_events', { p_limit: 50 })
  if (error) throw new HttpError(500, error.message)

  const results: { event_id: string; event_type: string; notified: number }[] = []

  for (const event of (events ?? []) as DomainEvent[]) {
    const notified = await handleEvent(client, event)
    results.push({ event_id: event.id, event_type: event.event_type, notified })
  }

  return json({ processed: results.length, results })
}))

async function handleEvent(client: ReturnType<typeof createServiceClient>, event: DomainEvent): Promise<number> {
  switch (event.event_type) {
    case 'emi.due':
    case 'emi.overdue':
      return notifyInstallmentOwner(client, event)
    case 'followup.overdue':
      return notifyUser(client, event.organization_id, event.payload.associate_id as string, {
        type: event.event_type,
        title: 'Follow-up overdue',
        body: 'A scheduled follow-up is now overdue.',
        entity_type: 'follow_up',
        entity_id: event.payload.followup_id as string,
      })
    // Phase 4: NEW_WEBINAR_AVAILABLE / WEBINAR_STARTING / WEBINAR_UPDATED /
    // WEBINAR_CANCELLED / LEAD_ASSIGNED_TO_WEBINAR (brief section 29) --
    // real in-app notifications today; a later phase adds email/sms/whatsapp
    // channels onto these same event types, not a new event architecture.
    case 'webinar.published':
      return notifyOrganizationAssociates(client, event.organization_id, {
        type: 'NEW_WEBINAR_AVAILABLE',
        title: 'New webinar available',
        body: `${await webinarTitle(client, event.payload.webinar_id as string)} is now open.`,
        entity_type: 'webinar',
        entity_id: event.payload.webinar_id as string,
      })
    case 'webinar.starting':
      return notifyOrganizationAssociates(client, event.organization_id, {
        type: 'WEBINAR_STARTING',
        title: 'Webinar starting soon',
        body: `${event.payload.title as string} starts soon.`,
        entity_type: 'webinar',
        entity_id: event.payload.webinar_id as string,
      })
    case 'webinar.updated':
    case 'webinar.cancelled':
      return notifyWebinarAssociates(client, event.organization_id, event.payload.webinar_id as string, {
        type: event.event_type === 'webinar.cancelled' ? 'WEBINAR_CANCELLED' : 'WEBINAR_UPDATED',
        title: event.event_type === 'webinar.cancelled' ? 'Webinar cancelled' : 'Webinar updated',
        body: `${await webinarTitle(client, event.payload.webinar_id as string)} was ${event.event_type === 'webinar.cancelled' ? 'cancelled' : 'updated'}.`,
        entity_type: 'webinar',
        entity_id: event.payload.webinar_id as string,
      })
    case 'webinar.lead_added':
      return notifyLeadOwnerAboutWebinar(client, event.organization_id, event.payload.lead_id as string, event.payload.webinar_id as string)
    default:
      return 0 // no handler for this event_type yet -- not an error, just nothing to do
  }
}

async function webinarTitle(client: ReturnType<typeof createServiceClient>, webinarId: string): Promise<string> {
  const { data } = await client.from('webinars').select('title').eq('id', webinarId).maybeSingle()
  return (data as { title: string } | null)?.title ?? 'A webinar'
}

/** All active associates in the organization -- used for org-wide
 * announcements (a new webinar opening, one starting soon). */
async function notifyOrganizationAssociates(
  client: ReturnType<typeof createServiceClient>,
  organizationId: string | null,
  notification: { type: string; title: string; body: string; entity_type: string; entity_id: string },
): Promise<number> {
  if (!organizationId) return 0
  const { data: members } = await client
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', organizationId)
    .eq('role', 'associate')
    .eq('is_active', true)
  let count = 0
  for (const m of (members ?? []) as { user_id: string }[]) {
    count += await notifyUser(client, organizationId, m.user_id, notification)
  }
  return count
}

/** Only the associates who actually have a lead registered for this
 * specific webinar -- not every associate in the org. */
async function notifyWebinarAssociates(
  client: ReturnType<typeof createServiceClient>,
  organizationId: string | null,
  webinarId: string,
  notification: { type: string; title: string; body: string; entity_type: string; entity_id: string },
): Promise<number> {
  if (!organizationId) return 0
  const { data: rows } = await client
    .from('webinar_registrations')
    .select('leads(assigned_to)')
    .eq('webinar_id', webinarId)
    .neq('status', 'cancelled')
  // deno-lint-ignore no-explicit-any
  const associateIds = new Set(((rows ?? []) as any[]).map((r) => r.leads?.assigned_to).filter(Boolean))
  let count = 0
  for (const userId of associateIds) {
    count += await notifyUser(client, organizationId, userId as string, notification)
  }
  return count
}

async function notifyLeadOwnerAboutWebinar(
  client: ReturnType<typeof createServiceClient>,
  organizationId: string | null,
  leadId: string,
  webinarId: string,
): Promise<number> {
  const { data: lead } = await client.from('leads').select('assigned_to, name').eq('id', leadId).maybeSingle()
  const owner = (lead as { assigned_to: string | null; name: string } | null)
  if (!owner?.assigned_to) return 0
  return notifyUser(client, organizationId, owner.assigned_to, {
    type: 'LEAD_ASSIGNED_TO_WEBINAR',
    title: 'Lead added to webinar',
    body: `${owner.name} was added to ${await webinarTitle(client, webinarId)}.`,
    entity_type: 'webinar',
    entity_id: webinarId,
  })
}

async function notifyInstallmentOwner(client: ReturnType<typeof createServiceClient>, event: DomainEvent): Promise<number> {
  const { data: installment } = await client
    .from('installments')
    .select('id, payment_plan_id, payment_plans(student_course_id, student_courses(student_id, students(associate_id, organization_id, name)))')
    .eq('id', event.payload.installment_id as string)
    .maybeSingle()

  // deno-lint-ignore no-explicit-any
  const student = (installment as any)?.payment_plans?.student_courses?.students
  if (!student?.associate_id) return 0

  return notifyUser(client, student.organization_id, student.associate_id, {
    type: event.event_type,
    title: event.event_type === 'emi.overdue' ? 'EMI overdue' : 'EMI due',
    body: `${student.name}'s installment of ₹${event.payload.amount} is ${event.event_type === 'emi.overdue' ? 'overdue' : 'due'}.`,
    entity_type: 'student',
    entity_id: student.student_id as string,
  })
}

async function notifyUser(
  client: ReturnType<typeof createServiceClient>,
  organizationId: string | null,
  userId: string | null,
  notification: { type: string; title: string; body: string; entity_type: string; entity_id: string },
): Promise<number> {
  if (!userId || !organizationId) return 0
  const { error } = await client.from('notifications').insert({
    organization_id: organizationId,
    user_id: userId,
    channel: 'in_app',
    status: 'sent',
    ...notification,
  })
  return error ? 0 : 1
}
