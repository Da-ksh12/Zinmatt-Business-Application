import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { BankDetailsCard } from '@/components/domain/BankDetailsCard'
import { ArrowRightLeft, ArrowUpCircle, KeyRound, Mail, Phone, PhoneCall, ShieldAlert, UserCheck, UserX, Users, Video, Wallet } from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Avatar } from '@/components/ui/Avatar'
import { Metric } from '@/components/ui/Metric'
import { Skeleton } from '@/components/ui/Skeleton'
import { Modal } from '@/components/ui/Modal'
import { Input, Textarea } from '@/components/ui/Input'
import { BackLink } from '@/components/ui/BackLink'
import { OrgUnitBreadcrumb } from '@/components/domain/OrgUnitBreadcrumb'
import { ActivityItem } from '@/components/domain/ActivityItem'
import { CredentialsModal } from '@/components/domain/CredentialsModal'
import { MoveAssociateModal } from '@/components/domain/MoveAssociateModal'
import { UpgradeAssociateModal } from '@/components/domain/UpgradeAssociateModal'
import { PaymentLinkCard } from '@/components/domain/PaymentLinkCard'
import { useOrgRole } from '@/hooks/useOrgRole'
import { useAsync } from '@/hooks/useAsync'
import { useCan } from '@/hooks/useCan'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { formatCurrency, formatDate, formatRelativeTime } from '@/lib/utils'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { createAssociateWarning, listAssociateWarnings } from '@/services/notifications/notificationService'
import { setProfileStatus } from '@/services/admin/associateAdminService'
import { getAssociateRoster } from '@/services/admin/adminAnalyticsService'
import { resetAssociatePassword, type AssociateCredentials } from '@/services/admin/associateCredentialsService'
import { errorMessage } from '@/lib/errors'

const statusTone = { active: 'success', inactive: 'neutral', warned: 'warning' } as const
const realStatusTone = { active: 'success', suspended: 'warning', deactivated: 'neutral', invited: 'info' } as const

export function AdminAssociateProfile() {
  const { id = '' } = useParams()
  const orgRole = useOrgRole()
  const navigate = useNavigate()
  const can = useCan()
  const adminId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const [refreshKey, setRefreshKey] = useState(0)
  const [moveOpen, setMoveOpen] = useState(false)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [actionOpen, setActionOpen] = useState<'warn' | 'deactivate' | null>(null)
  const [reason, setReason] = useState('')
  const [warningTitle, setWarningTitle] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [newCreds, setNewCreds] = useState<AssociateCredentials | null>(null)

  async function handleResetPassword() {
    if (!window.confirm('Set a new password for this associate? Their current password will stop working immediately.')) return
    setResetting(true)
    try {
      setNewCreds(await resetAssociatePassword(id))
    } catch (err) {
      addToast({ title: 'Could not reset password', description: errorMessage(err), variant: 'danger' })
    } finally {
      setResetting(false)
    }
  }

  // Mock path -- unchanged.
  const { data: mockAssociate, loading: mockLoading } = useAsync(
    () => (!isSupabaseConfigured ? mockApi.getAssociate(id) : Promise.resolve(null)),
    [id, refreshKey],
  )
  const { data: activity } = useAsync(() => (!isSupabaseConfigured ? mockApi.listActivity(200) : Promise.resolve(null)), [refreshKey])
  const { data: leads } = useAsync(() => (!isSupabaseConfigured ? mockApi.listLeads({ associateId: id }) : Promise.resolve(null)), [id, refreshKey])
  const { data: students } = useAsync(() => (!isSupabaseConfigured ? mockApi.listStudents({ associateId: id }) : Promise.resolve(null)), [id, refreshKey])

  // Real path -- descriptive operational data only (brief section 9: no
  // artificial performance scores, no ranking).
  const { data: roster, loading: rosterLoading } = useAsync(
    () => (isSupabaseConfigured ? getAssociateRoster() : Promise.resolve(null)),
    [refreshKey],
  )
  const { data: warnings } = useAsync(
    () => (isSupabaseConfigured ? listAssociateWarnings(id) : Promise.resolve(null)),
    [id, refreshKey],
  )
  const real = roster?.find((a) => a.associateId === id)

  const loading = isSupabaseConfigured ? rosterLoading : mockLoading
  if (loading || (isSupabaseConfigured ? !real : !mockAssociate)) {
    return (
      <>
        <Header title="Associate" />
        <PageContainer className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </PageContainer>
      </>
    )
  }

  async function applyStatus(status: 'active' | 'inactive' | 'warned', withReason?: string) {
    setSubmitting(true)
    try {
      if (isSupabaseConfigured) {
        await setProfileStatus(id, status === 'inactive' ? 'deactivated' : 'active')
      } else {
        await mockApi.setAssociateStatus(mockAssociate!.id, status, adminId, withReason)
      }
      addToast({
        title: status === 'active' ? 'Associate reactivated' : status === 'warned' ? 'Warning issued' : 'Associate deactivated',
        variant: status === 'inactive' ? 'danger' : 'success',
      })
      setRefreshKey((k) => k + 1)
      setActionOpen(null)
      setReason('')
    } catch (err) {
      addToast({ title: 'Could not update status', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  async function issueWarning() {
    setSubmitting(true)
    try {
      if (isSupabaseConfigured) {
        await createAssociateWarning({ associateId: id, title: warningTitle.trim() || 'Warning', message: reason.trim() })
      } else {
        await mockApi.setAssociateStatus(mockAssociate!.id, 'warned', adminId, reason || undefined)
      }
      addToast({ title: 'Warning issued', variant: 'success' })
      setRefreshKey((k) => k + 1)
      setActionOpen(null)
      setReason('')
      setWarningTitle('')
    } catch (err) {
      addToast({ title: 'Could not complete that action', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSubmitting(false)
    }
  }

  const ownActivity = (activity ?? []).filter((a) => a.actorId === mockAssociate?.id).slice(0, 8)

  const name = isSupabaseConfigured ? real!.name : mockAssociate!.name
  const phone = isSupabaseConfigured ? real!.phone : mockAssociate!.phone
  const email = isSupabaseConfigured ? real!.email : mockAssociate!.email
  const joinedAt = isSupabaseConfigured ? real!.joinedAt : mockAssociate!.joinedDate
  const isActive = isSupabaseConfigured ? real!.status === 'active' : mockAssociate!.status === 'active'
  const isDeactivated = isSupabaseConfigured ? real!.status === 'deactivated' || real!.status === 'suspended' : mockAssociate!.status === 'inactive'

  return (
    <>
      <Header title={name} subtitle="Associate profile" />
      <PageContainer className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <BackLink label="Back to Associates" onClick={() => navigate('/admin/associates')} />
          <OrgUnitBreadcrumb steps={[{ label: 'Associates', to: '/admin/associates' }, { label: name }]} className="hidden sm:flex" />
        </div>

        <Card>
          <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <Avatar name={name} color={isSupabaseConfigured ? undefined : mockAssociate!.avatarColor} src={isSupabaseConfigured ? real!.avatarUrl : undefined} size="lg" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-fg">{name}</h2>
                  {isSupabaseConfigured ? (
                    <Badge tone={realStatusTone[real!.status as keyof typeof realStatusTone] ?? 'neutral'} className="capitalize">
                      {real!.status}
                    </Badge>
                  ) : (
                    <Badge tone={statusTone[mockAssociate!.status]} className="capitalize">
                      {mockAssociate!.status}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-fg-muted">
                  <span className="inline-flex items-center gap-1">
                    <Phone className="size-3.5" /> {phone}
                  </span>
                  <span className="inline-flex min-w-0 items-center gap-1 break-all">
                    <Mail className="size-3.5 shrink-0" /> {email}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-fg-subtle">Joined {formatDate(joinedAt)}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {!isActive && (
                <Button variant="secondary" onClick={() => applyStatus('active')} loading={submitting}>
                  <UserCheck className="size-4" /> Activate
                </Button>
              )}
              {isSupabaseConfigured && (
                <Button variant="secondary" onClick={handleResetPassword} loading={resetting}>
                  <KeyRound className="size-4" /> Reset Password
                </Button>
              )}
              {isSupabaseConfigured && can.moveAssociate && (
                <Button variant="secondary" onClick={() => setMoveOpen(true)}>
                  <ArrowRightLeft className="size-4" /> Move
                </Button>
              )}
              {isSupabaseConfigured && (orgRole === 'admin' || orgRole === 'super_admin') && (
                <Button variant="secondary" onClick={() => setUpgradeOpen(true)}>
                  <ArrowUpCircle className="size-4" /> Upgrade
                </Button>
              )}
              <Button variant="secondary" onClick={() => setActionOpen('warn')}>
                <ShieldAlert className="size-4" /> Issue Warning
              </Button>
              {!isDeactivated && (
                <Button variant="danger" onClick={() => setActionOpen('deactivate')}>
                  <UserX className="size-4" /> Deactivate
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {isSupabaseConfigured ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
              <Metric label="Leads" value={String(real!.leadsCount)} icon={Users} tone="info" />
              <Metric label="Students" value={String(real!.studentsCount)} icon={UserCheck} tone="primary" />
              <Metric label="Revenue Collected" value={formatCurrency(real!.revenueCollected, { compact: true })} icon={Wallet} tone="success" />
              <Metric label="Outstanding" value={formatCurrency(real!.outstandingCollections, { compact: true })} icon={Wallet} tone="warning" />
              <Metric label="Follow-ups Active" value={String(real!.followupsCount)} icon={PhoneCall} tone="info" />
              <Metric label="Calls" value={String(real!.callsCount)} icon={PhoneCall} tone="primary" />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Quick Links" subtitle="Filtered views for this associate's work" />
                <CardContent className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" onClick={() => navigate(`/admin/leads?associate=${id}`)}>View Leads</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/students?associate=${id}`)}>View Students</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/payments?associate=${id}`)}>View Payments</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/follow-ups?associate=${id}`)}>View Follow-ups</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/collections?associate=${id}`)}>View Collections</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/calls?associate=${id}`)}>View Calls</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/analytics?associate=${id}`)}>View Analytics</Button>
                  <Button variant="secondary" onClick={() => navigate(`/admin/activity?associate=${id}`)}>View Activity</Button>
                  {real!.currentWebinarId && (
                    <Button variant="secondary" onClick={() => navigate(`/admin/webinars/${real!.currentWebinarId}`)}>
                      <Video className="size-3.5" /> Current Webinar
                    </Button>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader title="Warnings" subtitle={real!.lastActivityAt ? `Last activity ${formatRelativeTime(real!.lastActivityAt)}` : undefined} />
                <CardContent className="divide-y divide-border">
                  {(warnings ?? []).length === 0 ? (
                    <p className="py-6 text-center text-sm text-fg-muted">No warnings on record.</p>
                  ) : (
                    (warnings ?? []).map((w) => (
                      <div key={w.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-semibold text-fg">{w.title}</p>
                          <span className="text-xs text-fg-subtle">{formatDate(w.createdAt, { withTime: true })}</span>
                        </div>
                        <p className="mt-0.5 text-sm text-fg-muted">{w.message}</p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            {(orgRole === 'admin' || orgRole === 'super_admin') && <PaymentLinkCard associateId={id} associateName={name} />}

            <BankDetailsCard userId={id} />
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
              <Metric label="Leads" value={String(mockAssociate!.stats.leads)} icon={Users} tone="info" />
              <Metric label="Students" value={String(mockAssociate!.stats.students)} icon={UserCheck} tone="primary" />
              <Metric label="Revenue" value={formatCurrency(mockAssociate!.stats.revenue, { compact: true })} icon={Wallet} tone="success" />
              <Metric label="Calls Made" value={String(mockAssociate!.stats.callsMade)} icon={PhoneCall} tone="info" />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Pipeline" subtitle={`${(leads ?? []).length} leads · ${(students ?? []).length} students`} />
                <CardContent className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-surface-muted p-3.5 text-center">
                    <p className="text-xl font-semibold text-fg">{(leads ?? []).filter((l) => l.status === 'converted').length}</p>
                    <p className="mt-0.5 text-xs text-fg-muted">Converted</p>
                  </div>
                  <div className="rounded-xl bg-surface-muted p-3.5 text-center">
                    <p className="text-xl font-semibold text-fg">
                      {(leads ?? []).filter((l) => l.status !== 'converted' && l.status !== 'not_interested').length}
                    </p>
                    <p className="mt-0.5 text-xs text-fg-muted">Active Leads</p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader title="Activity" subtitle="Recent actions by this associate" />
                <CardContent className="divide-y divide-border">
                  {ownActivity.length === 0 ? (
                    <p className="py-6 text-center text-sm text-fg-muted">No recent activity.</p>
                  ) : (
                    ownActivity.map((event) => <ActivityItem key={event.id} event={event} />)
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </PageContainer>

      <Modal
        open={actionOpen !== null}
        onClose={() => setActionOpen(null)}
        title={actionOpen === 'warn' ? 'Issue Warning' : 'Deactivate Associate'}
        subtitle={name}
        footer={
          <>
            <Button variant="secondary" onClick={() => setActionOpen(null)}>
              Cancel
            </Button>
            <Button
              variant={actionOpen === 'deactivate' ? 'danger' : 'primary'}
              loading={submitting}
              disabled={actionOpen === 'warn' && !reason.trim()}
              onClick={() => (actionOpen === 'warn' ? issueWarning() : applyStatus('inactive', reason || undefined))}
            >
              {actionOpen === 'warn' ? 'Issue Warning' : 'Deactivate'}
            </Button>
          </>
        }
      >
        {actionOpen === 'warn' && (
          <Input
            label="Title"
            placeholder="Low conversion rate"
            value={warningTitle}
            onChange={(e) => setWarningTitle(e.target.value)}
            wrapperClassName="mb-3"
          />
        )}
        <Textarea
          label={actionOpen === 'warn' ? 'Message' : 'Reason'}
          placeholder={actionOpen === 'warn' ? 'Please improve your conversion rate over the next 30 days…' : 'Reason for deactivation…'}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Modal>

      <CredentialsModal
        open={newCreds !== null}
        onClose={() => setNewCreds(null)}
        title="New password set"
        email={newCreds?.email ?? ''}
        password={newCreds?.password ?? ''}
      />

      {can.moveAssociate && (
        <MoveAssociateModal open={moveOpen} onClose={() => setMoveOpen(false)} associateId={id} associateName={name} onMoved={() => setRefreshKey((k) => k + 1)} />
      )}
      <UpgradeAssociateModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} associateId={id} associateName={name} />
    </>
  )
}
