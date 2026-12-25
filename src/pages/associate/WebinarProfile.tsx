import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Calendar, Clock, Globe, PlayCircle, Plus, TrendingUp, UserCheck, Users, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Metric } from '@/components/ui/Metric'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { EmptyState } from '@/components/ui/EmptyState'
import { BackLink } from '@/components/ui/BackLink'
import { SearchInput } from '@/components/ui/SearchInput'
import { LeadRow } from '@/components/domain/LeadRow'
import { AddLeadModal } from '@/components/domain/AddLeadModal'
import { useAsync } from '@/hooks/useAsync'
import { useBasePath } from '@/hooks/useBasePath'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { webinarStatusMeta } from '@/lib/status'
import { formatCurrency, formatDate, formatTime12h } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import {
  addLeadToWebinar,
  archiveWebinar,
  cancelWebinar,
  completeWebinar,
  getMyCurrentWebinarWork,
  getWebinarAnalytics,
  publishWebinar,
  startWebinar,
  startWebinarWork,
  type WebinarAnalytics,
} from '@/services/webinars/webinarService'
import type { Lead } from '@/data/types'
import { errorMessage } from '@/lib/errors'

export function WebinarProfile() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const basePath = useBasePath()
  const isAdmin = useAuthStore((s) => s.role === 'admin')
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [addOpen, setAddOpen] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [myWork, setMyWork] = useState<{ status: 'active' | 'paused' | 'ended' | null }>({ status: null })

  const { data: webinar, loading } = useAsync(() => mockApi.getWebinar(id), [id, refreshKey])
  const { data: analytics } = useAsync<WebinarAnalytics | null>(
    () => (isSupabaseConfigured ? getWebinarAnalytics(id) : Promise.resolve(null)),
    [id, refreshKey],
  )
  const { data: webinarLeads } = useAsync(() => mockApi.listLeads({ webinarIds: [id], search }), [id, search, refreshKey])
  const { data: searchResults } = useAsync(
    () => (search.trim().length >= 2 ? mockApi.listLeads({ search }) : Promise.resolve([])),
    [search],
  )

  useEffect(() => {
    if (!isSupabaseConfigured || !id) return
    getMyCurrentWebinarWork(id).then((w) => setMyWork({ status: w.status })).catch(() => {})
  }, [id, refreshKey])

  if (loading || !webinar) {
    return (
      <>
        <Header title="Webinar" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  const status = webinarStatusMeta[webinar.status]
  const registered = analytics?.registeredCount ?? webinar.registered
  const interested = analytics?.interestedCount ?? webinar.interested
  const converted = analytics?.convertedCount ?? webinar.converted
  const revenue = analytics?.revenue ?? webinar.revenue
  const conversionPct = registered > 0 ? Math.round((converted / registered) * 100) : 0
  const isFull = analytics?.isFull ?? false
  const leadsNotInWebinar = (searchResults ?? []).filter((l) => !webinarLeads?.some((wl) => wl.id === l.id))

  async function runAdminAction(action: () => Promise<void>, successTitle: string) {
    setActionBusy(true)
    try {
      await action()
      addToast({ title: successTitle, variant: 'success' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Action failed', description: errorMessage(err), variant: 'danger' })
    } finally {
      setActionBusy(false)
    }
  }

  async function handleStartWorking() {
    if (!isSupabaseConfigured) {
      addToast({ title: 'Requires a connected Supabase project', variant: 'danger' })
      return
    }
    setActionBusy(true)
    try {
      await startWebinarWork(id)
      setMyWork({ status: 'active' })
      addToast({ title: myWork.status ? 'Resumed working this webinar' : 'Started working this webinar', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not start working', description: errorMessage(err), variant: 'danger' })
    } finally {
      setActionBusy(false)
    }
  }

  async function handleAddExisting(lead: Lead) {
    if (!isSupabaseConfigured) {
      addToast({ title: 'Requires a connected Supabase project', variant: 'danger' })
      return
    }
    try {
      const result = await addLeadToWebinar(id, lead.id)
      addToast({ title: result.duplicate ? `${lead.name} is already in this webinar` : `${lead.name} added to this webinar`, variant: result.duplicate ? 'default' : 'success' })
      setRefreshKey((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not add lead', description: errorMessage(err), variant: 'danger' })
    }
  }

  return (
    <>
      <Header title={webinar.title} subtitle={webinar.batch} />
      <PageContainer className="space-y-5">
        <BackLink label="Back to Webinars" onClick={() => navigate(`${basePath}/webinars`)} />

        <Card className="overflow-hidden">
          <div className="h-28" style={{ background: `linear-gradient(135deg, ${webinar.coverColor}, ${webinar.coverColor}99)` }} />
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{webinar.title}</h2>
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {isFull && <Badge tone="danger">Full</Badge>}
                </div>
                <p className="mt-1 text-sm text-fg-muted">{webinar.topic}</p>
              </div>

              {isAdmin ? (
                <div className="flex flex-wrap gap-2">
                  {webinar.status === 'draft' && (
                    <Button size="sm" loading={actionBusy} onClick={() => runAdminAction(() => publishWebinar(id), 'Webinar published')}>
                      Publish
                    </Button>
                  )}
                  {webinar.status === 'published' && (
                    <Button size="sm" loading={actionBusy} onClick={() => runAdminAction(() => startWebinar(id), 'Webinar is now live')}>
                      <PlayCircle className="size-3.5" /> Go Live
                    </Button>
                  )}
                  {webinar.status === 'live' && (
                    <Button size="sm" loading={actionBusy} onClick={() => runAdminAction(() => completeWebinar(id), 'Webinar marked completed')}>
                      Mark Completed
                    </Button>
                  )}
                  {(webinar.status === 'draft' || webinar.status === 'published') && (
                    <Button size="sm" variant="secondary" loading={actionBusy} onClick={() => runAdminAction(() => cancelWebinar(id), 'Webinar cancelled')}>
                      Cancel
                    </Button>
                  )}
                  {(webinar.status === 'completed' || webinar.status === 'cancelled') && (
                    <Button size="sm" variant="secondary" loading={actionBusy} onClick={() => runAdminAction(() => archiveWebinar(id), 'Webinar archived')}>
                      Archive
                    </Button>
                  )}
                </div>
              ) : (
                ['published', 'live', 'completed'].includes(webinar.status) && (
                  <Button loading={actionBusy} onClick={handleStartWorking}>
                    {myWork.status === 'paused' ? 'Resume Working' : myWork.status === 'active' ? 'Continue Working' : 'Start Working'}
                  </Button>
                )
              )}
            </div>
            <div className="flex flex-wrap gap-4 text-sm text-fg-muted">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="size-4" /> {formatDate(webinar.date)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-4" /> {formatTime12h(webinar.time)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Globe className="size-4" /> {webinar.platform}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Users className="size-4" /> {registered}
                {webinar.capacity ? ` / ${webinar.capacity}` : ''} registered
              </span>
            </div>
            {webinar.description && <p className="text-sm text-fg-muted">{webinar.description}</p>}
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Metric label="Registered" value={String(registered)} icon={Users} tone="info" />
          <Metric label="Interested" value={String(interested)} icon={UserCheck} tone="primary" />
          <Metric label={`Converted (${conversionPct}%)`} value={String(converted)} icon={TrendingUp} tone="success" />
          <Metric label="Revenue" value={formatCurrency(revenue, { compact: true })} icon={Wallet} tone="warning" />
        </div>

        {!isAdmin && analytics && (
          <Card>
            <CardHeader title="My Progress" subtitle={`${analytics.myWorkload.contactedCount} / ${analytics.myWorkload.assignedCount} leads worked`} />
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label="Assigned" value={String(analytics.myWorkload.assignedCount)} icon={Users} tone="info" />
              <Metric label="Contacted" value={String(analytics.myWorkload.contactedCount)} icon={UserCheck} tone="primary" />
              <Metric label="Interested" value={String(analytics.myWorkload.interestedCount)} icon={TrendingUp} tone="warning" />
              <Metric label="Converted" value={String(analytics.myWorkload.convertedCount)} icon={Wallet} tone="success" />
            </CardContent>
          </Card>
        )}

        {isAdmin && analytics && analytics.associates.length > 0 && (
          <Card>
            <CardHeader title="Associate Distribution" subtitle={`${analytics.associates.length} associates working this webinar`} />
            <CardContent className="divide-y divide-border">
              {analytics.associates.map((a) => (
                <div key={a.associateId} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="text-sm font-medium text-fg">{a.associateName}</span>
                  <span className="text-sm text-fg-muted">
                    {a.contactedCount} / {a.assignedCount} contacted · {a.interestedCount} interested · {a.convertedCount} converted
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader
            title="Webinar Leads"
            subtitle={`${webinarLeads?.length ?? 0} leads`}
            action={
              <Button size="sm" variant="secondary" onClick={() => setAddOpen(true)}>
                <Plus className="size-3.5" /> Add Leads
              </Button>
            }
          />
          <CardContent className="space-y-3">
            <SearchInput value={search} onChange={setSearch} placeholder="Search this webinar's leads, or search all leads to add one…" />

            {(webinarLeads?.length ?? 0) === 0 ? (
              <EmptyState icon={Users} title="No leads yet" description="Add existing leads or create new ones for this webinar." />
            ) : (
              webinarLeads?.map((lead) => <LeadRow key={lead.id} lead={lead} />)
            )}

            {search.trim().length >= 2 && leadsNotInWebinar.length > 0 && (
              <div className="rounded-xl border border-dashed border-border-strong p-3">
                <p className="mb-2 text-xs font-medium text-fg-subtle">Not yet in this webinar</p>
                <div className="space-y-2">
                  {leadsNotInWebinar.slice(0, 5).map((lead) => (
                    <div key={lead.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="text-fg">
                        {lead.name} <span className="text-fg-subtle">· {lead.phone}</span>
                      </span>
                      <Button size="sm" variant="secondary" onClick={() => handleAddExisting(lead)}>
                        Add to Webinar
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </PageContainer>

      <AddLeadModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(lead) => {
          if (!isSupabaseConfigured) {
            setRefreshKey((k) => k + 1)
            return
          }
          addLeadToWebinar(id, lead.id)
            .then(() => setRefreshKey((k) => k + 1))
            .catch((err) =>
              addToast({ title: `${lead.name} was added, but not to this webinar`, description: errorMessage(err), variant: 'danger' }),
            )
        }}
      />
    </>
  )
}
