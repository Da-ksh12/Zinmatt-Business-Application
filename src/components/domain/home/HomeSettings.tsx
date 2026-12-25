import { useEffect, useState } from 'react'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Input, Select } from '@/components/ui/Input'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAsync } from '@/hooks/useAsync'
import { useUiStore } from '@/store/uiStore'
import { useSessionStore } from '@/store/sessionStore'
import { errorMessage } from '@/lib/errors'
import { getHomeBanner, getHomeTargets, saveHomeBanner, saveHomeTargets } from '@/services/home/homeService'

/** What associates see on their Home: the orange banner, the targets, and
 * whether the leaderboard is shown. Admin only; the database refuses anyone else. */
export function HomeSettings() {
  const addToast = useUiStore((s) => s.addToast)
  const organizationId = useSessionStore((s) => s.access?.organizationId)
  const [refresh, setRefresh] = useState(0)
  const { data, error } = useAsync(async () => ({ banner: await getHomeBanner(), targets: await getHomeTargets() }), [refresh])
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!data) return
    setForm({
      active: String(data.banner?.active ?? false),
      title: data.banner?.title ?? '',
      text: data.banner?.text ?? '',
      buttonLabel: data.banner?.buttonLabel ?? '',
      buttonUrl: data.banner?.buttonUrl ?? '',
      monthlyTarget: data.targets?.monthlyCommissionTarget ? String(data.targets.monthlyCommissionTarget) : '',
      callTarget: data.targets?.dailyCallTarget ? String(data.targets.dailyCallTarget) : '',
      showLeaderboard: String(data.targets?.showLeaderboard ?? true),
    })
  }, [data])

  const bind = (key: string) => ({
    value: form?.[key] ?? '',
    onChange: (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f)),
  })

  async function save() {
    if (!form || !organizationId) return
    const fail = (title: string) => addToast({ title, variant: 'danger' })
    const url = form.buttonUrl.trim()
    if (url && !(url.startsWith('/') || /^https?:\/\//i.test(url))) return fail('The button link must start with https:// (or / for a page inside the app)')
    if (form.active === 'true' && !form.title.trim()) return fail('Write the banner heading, or switch the banner off')
    const monthly = form.monthlyTarget.trim() ? Number(form.monthlyTarget) : undefined
    const calls = form.callTarget.trim() ? Number(form.callTarget) : undefined
    if (monthly !== undefined && !(monthly > 0)) return fail('The monthly target must be more than 0, or empty')
    if (calls !== undefined && !(calls > 0 && Number.isInteger(calls))) return fail('The daily call target must be a whole number above 0, or empty')
    setSaving(true)
    try {
      await saveHomeBanner(organizationId, { active: form.active === 'true', title: form.title.trim(), text: form.text.trim(), buttonLabel: form.buttonLabel.trim(), buttonUrl: url })
      await saveHomeTargets(organizationId, { monthlyCommissionTarget: monthly, dailyCallTarget: calls, showLeaderboard: form.showLeaderboard === 'true' })
      addToast({ title: 'Home screen saved', description: 'Associates see it the next time they open Home.', variant: 'success' })
      setRefresh((k) => k + 1)
    } catch (err) {
      addToast({ title: 'Could not save', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader title="Associate Home screen" subtitle="The orange banner, the targets and the leaderboard" />
      <CardContent>
        {error ? (
          <p className="text-sm text-danger-strong">{errorMessage(error)}</p>
        ) : !form ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Banner"
              {...bind('active')}
              wrapperClassName="sm:col-span-2"
              options={[{ value: 'false', label: 'Off' }, { value: 'true', label: 'Show on every associate’s Home' }]}
            />
            <Input label="Banner heading" placeholder="MEGA INCENTIVE: …" {...bind('title')} wrapperClassName="sm:col-span-2" />
            <Input label="Banner text (optional)" {...bind('text')} wrapperClassName="sm:col-span-2" />
            <Input label="Button label" placeholder="View Offer Details" {...bind('buttonLabel')} />
            <Input label="Button link" placeholder="https://…" {...bind('buttonUrl')} hint="Leave empty for a banner without a button." />
            <Input label="Monthly commission target (₹)" type="number" {...bind('monthlyTarget')} hint="Shown under each associate’s monthly earnings. Empty = not shown." />
            <Input label="Daily calls target" type="number" {...bind('callTarget')} hint="Shows Calls: 3/12 in My Ranking. Empty = just the count." />
            <Select
              label="Leaderboard"
              {...bind('showLeaderboard')}
              wrapperClassName="sm:col-span-2"
              options={[{ value: 'true', label: 'Show Top 5 and ranking to associates' }, { value: 'false', label: 'Hide (associates never receive other associates’ names or earnings)' }]}
            />
            <div className="flex justify-end sm:col-span-2">
              <Button onClick={save} loading={saving}>Save Home screen</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
