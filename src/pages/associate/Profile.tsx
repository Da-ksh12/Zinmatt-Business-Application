import { useState } from 'react'
import {
  AtSign,
  Briefcase,
  Clock,
  Globe,
  Link2,
  Play,
  User,
} from 'lucide-react'
import { Header } from '@/components/layout/Header'
import { PageContainer } from '@/components/layout/PageContainer'
import { Card, CardContent, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { AvatarUploader } from '@/components/domain/AvatarUploader'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { useAuthStore, useCurrentUser } from '@/store/authStore'
import { useSessionStore } from '@/store/sessionStore'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient'
import { formatDate } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { errorMessage } from '@/lib/errors'

const GENDER_OPTIONS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
]

const WORK_AREA_OPTIONS = [
  { value: 'lead_generation', label: 'Lead Generation' },
  { value: 'webinar_hosting', label: 'Webinar Hosting' },
  { value: 'student_success', label: 'Student Success' },
  { value: 'sales', label: 'Sales & Conversion' },
]

const WORKING_HOURS_OPTIONS = [
  { value: '09:00-18:00', label: '09:00 AM - 06:00 PM' },
  { value: '10:00-19:00', label: '10:00 AM - 07:00 PM' },
  { value: '11:00-20:00', label: '11:00 AM - 08:00 PM' },
]

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

// Demo-mode starting values only. Real mode starts from what the user has
// actually saved (never invented text).
const DEMO_DETAILS: Record<string, unknown> = {
  bio: 'Helping students build better careers through digital skills.',
  about: 'I am passionate about helping students learn in-demand skills. I enjoy connecting with new people and guiding them towards the right courses.',
  dob: '1996-03-12',
  gender: 'male',
  location: 'Jaipur, Rajasthan',
  experience: '2',
  workArea: 'lead_generation',
  quote: 'Continuous learning today, better opportunities tomorrow.',
  workingHours: '09:00-18:00',
  workingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
}

export function ProfilePage() {
  const user = useCurrentUser()
  const profile = useAuthStore((s) => s.profile)
  const addToast = useUiStore((s) => s.addToast)

  const d: Record<string, unknown> = isSupabaseConfigured ? (profile?.details ?? {}) : DEMO_DETAILS
  const str = (k: string, fallback = '') => (typeof d[k] === 'string' ? (d[k] as string) : fallback)

  const [fullName, setFullName] = useState(user.name)
  const [phone, setPhone] = useState(user.phone)
  const [bio, setBio] = useState(str('bio'))
  const [about, setAbout] = useState(str('about'))
  const [dob, setDob] = useState(str('dob'))
  const [gender, setGender] = useState(str('gender', 'prefer_not_to_say'))
  const [location, setLocation] = useState(str('location'))
  const [experience, setExperience] = useState(str('experience'))
  const [workArea, setWorkArea] = useState(str('workArea', 'lead_generation'))
  const [linkedin, setLinkedin] = useState(str('linkedin'))
  const [instagram, setInstagram] = useState(str('instagram'))
  const [youtube, setYoutube] = useState(str('youtube'))
  const [website, setWebsite] = useState(str('website'))
  const [quote, setQuote] = useState(str('quote'))
  const [workingHours, setWorkingHours] = useState(str('workingHours', '09:00-18:00'))
  const [workingDays, setWorkingDays] = useState<string[]>(Array.isArray(d.workingDays) ? (d.workingDays as string[]) : [])
  const [saving, setSaving] = useState(false)

  function toggleDay(day: string) {
    setWorkingDays((prev) => (prev.includes(day) ? prev.filter((x) => x !== day) : [...prev, day]))
  }

  async function handleSave() {
    if (!isSupabaseConfigured || !supabase) {
      addToast({ title: 'Demo workspace', description: 'Profile changes are not saved in demo mode.', variant: 'default' })
      return
    }
    if (!fullName.trim()) {
      addToast({ title: 'Name is required', variant: 'danger' })
      return
    }
    setSaving(true)
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          full_name: fullName.trim(),
          phone: phone.trim() || null,
          details: { bio, about, dob, gender, location, experience, workArea, linkedin, instagram, youtube, website, quote, workingHours, workingDays },
        })
        .eq('id', user.id)
      if (error) throw error
      // Re-read the saved row into the app-wide stores so the header/sidebar
      // name updates immediately and the change is proven persisted.
      await useSessionStore.getState().resolveNow()
      addToast({ title: 'Profile saved', description: 'Your admin will see the latest changes.', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not save profile', description: errorMessage(err), variant: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Header
        title="My Profile"
        subtitle="This information will be visible to your admin"
        actions={
          <Button onClick={handleSave} loading={saving}>
            Save
          </Button>
        }
      />
      <PageContainer className="max-w-2xl space-y-5">
        <Card>
          <CardContent className="flex items-center gap-4">
            <AvatarUploader size="lg" withButtons={false} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-semibold text-fg">{user.name}</h2>
                <Badge tone="primary">Associate</Badge>
              </div>
              <input
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Add a short bio…"
                className="mt-1 w-full min-w-0 bg-transparent text-sm text-fg-muted placeholder:text-fg-subtle focus:outline-none"
              />
            </div>
            <Badge tone="success" className="shrink-0">
              Active
            </Badge>
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Basic Information"
            subtitle="Add your personal and contact details"
            action={<User className="size-[18px] text-fg-subtle" />}
          />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            <Input label="Phone Number" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label="Email ID (login)" value={user.email} disabled wrapperClassName="sm:col-span-2" />
            <Input label="Date of Birth" type="date" value={dob} onChange={(e) => setDob(e.target.value)} />
            <Select label="Gender" value={gender} onChange={(e) => setGender(e.target.value)} options={GENDER_OPTIONS} />
            <Input label="Location" value={location} onChange={(e) => setLocation(e.target.value)} wrapperClassName="sm:col-span-2" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Professional Information"
            subtitle="Tell us about your role and experience"
            action={<Briefcase className="size-[18px] text-fg-subtle" />}
          />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Role" defaultValue="Associate" disabled />
            <Input label="Joining Date" value={formatDate(user.joinedDate)} disabled />
            <Input
              label="Experience (in years)"
              type="number"
              min={0}
              value={experience}
              onChange={(e) => setExperience(e.target.value)}
            />
            <Select label="Primary Work Area" value={workArea} onChange={(e) => setWorkArea(e.target.value)} options={WORK_AREA_OPTIONS} />
            <Input label="Tagline" value={quote} onChange={(e) => setQuote(e.target.value.slice(0, 120))} placeholder="A line about what you do" wrapperClassName="sm:col-span-2" />
            <Textarea
              label="Bio / About You"
              value={about}
              onChange={(e) => setAbout(e.target.value.slice(0, 300))}
              rows={3}
              wrapperClassName="sm:col-span-2"
              hint={`${about.length}/300`}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Social Links"
            subtitle="Add your social profiles to help others know you better"
            action={<Link2 className="size-[18px] text-fg-subtle" />}
          />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SocialInput icon={Link2} iconClass="text-[#0A66C2]" placeholder="linkedin.com/in/username" value={linkedin} onChange={setLinkedin} />
            <SocialInput icon={AtSign} iconClass="text-[#E1306C]" placeholder="instagram.com/username" value={instagram} onChange={setInstagram} />
            <SocialInput icon={Play} iconClass="text-[#FF0000]" placeholder="youtube.com/@username" value={youtube} onChange={setYoutube} />
            <SocialInput icon={Globe} iconClass="text-fg-muted" placeholder="https://yourwebsite.com" value={website} onChange={setWebsite} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader
            title="Availability"
            subtitle="Let your admin know your working preferences"
            action={<Clock className="size-[18px] text-fg-subtle" />}
          />
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select label="Working Hours" value={workingHours} onChange={(e) => setWorkingHours(e.target.value)} options={WORKING_HOURS_OPTIONS} />
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Working Days</p>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((day) => (
                  <button
                    key={day}
                    onClick={() => toggleDay(day)}
                    className={cn(
                      'flex size-9 items-center justify-center rounded-full border text-xs font-semibold transition-colors',
                      workingDays.includes(day)
                        ? 'border-primary bg-primary-tint text-primary'
                        : 'border-border text-fg-muted hover:bg-surface-muted',
                    )}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </PageContainer>
    </>
  )
}

function SocialInput({
  icon: Icon,
  iconClass,
  placeholder,
  value,
  onChange,
}: {
  icon: typeof Link2
  iconClass: string
  placeholder: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3">
      <Icon className={cn('size-4 shrink-0', iconClass)} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-11 w-full min-w-0 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
      />
    </div>
  )
}
