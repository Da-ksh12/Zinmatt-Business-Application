import { useRef, useState } from 'react'
import { Camera, Loader2 } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { useCurrentUser } from '@/store/authStore'
import { useSessionStore } from '@/store/sessionStore'
import { useUiStore } from '@/store/uiStore'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { errorMessage } from '@/lib/errors'
import { AVATAR_ACCEPT, removeAvatar, uploadAvatar } from '@/services/profile/avatarService'

interface AvatarUploaderProps {
  size?: 'lg' | 'xl'
  /** Show "Change photo" / "Remove" buttons next to the picture. */
  withButtons?: boolean
}

/** The signed-in user's own photo: pick -> crop/shrink in the browser ->
 * upload to the private-write `avatars` bucket -> saved on their profile. */
export function AvatarUploader({ size = 'xl', withButtons = true }: AvatarUploaderProps) {
  const user = useCurrentUser()
  const addToast = useUiStore((s) => s.addToast)
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  function pick() {
    if (!isSupabaseConfigured) {
      addToast({ title: 'Demo workspace', description: 'Photos are not saved in demo mode.', variant: 'default' })
      return
    }
    inputRef.current?.click()
  }

  async function refresh() {
    await useSessionStore.getState().resolveNow()
  }

  async function handleFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      await uploadAvatar(user.id, file)
      await refresh()
      addToast({ title: 'Profile photo updated', variant: 'success' })
    } catch (err) {
      addToast({ title: 'Could not upload the photo', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function handleRemove() {
    setBusy(true)
    try {
      await removeAvatar(user.id)
      await refresh()
      addToast({ title: 'Profile photo removed', variant: 'default' })
    } catch (err) {
      addToast({ title: 'Could not remove the photo', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-4">
      <div className="relative shrink-0">
        <Avatar name={user.name} color={user.avatarColor} src={user.avatarUrl} size={size} />
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45">
            <Loader2 className="size-5 animate-spin text-white" />
          </div>
        )}
        <button
          type="button"
          onClick={pick}
          disabled={busy}
          aria-label="Change profile photo"
          className="absolute -bottom-0.5 -right-0.5 flex size-7 items-center justify-center rounded-full border-2 border-surface bg-primary text-fg-on-primary shadow-sm transition-transform hover:scale-105 disabled:opacity-60"
        >
          <Camera className="size-3.5" />
        </button>
        <input ref={inputRef} type="file" accept={AVATAR_ACCEPT} className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
      </div>
      {withButtons && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={pick} disabled={busy}>
              {user.avatarUrl ? 'Change photo' : 'Upload photo'}
            </Button>
            {user.avatarUrl && (
              <Button variant="ghost" size="sm" onClick={handleRemove} disabled={busy}>
                Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-fg-subtle">JPG, PNG or WebP. Cropped to a square automatically.</p>
        </div>
      )}
    </div>
  )
}
