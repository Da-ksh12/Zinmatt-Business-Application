import { supabase } from '@/lib/supabaseClient'

const BUCKET = 'avatars'
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_INPUT_BYTES = 8 * 1024 * 1024
const OUTPUT_SIZE = 512

export const AVATAR_ACCEPT = ACCEPTED_TYPES.join(',')

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured (see .env.local.example).')
  return supabase
}

/** Center-crops to a square and downsizes, so a 12 MP phone photo becomes a
 * ~50 KB avatar (fast everywhere, and always inside the bucket's 2 MB limit). */
async function toSquareJpeg(file: File): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('That image could not be read. Try a different JPG, PNG or WebP photo.')
  }
  const side = Math.min(bitmap.width, bitmap.height)
  const size = Math.min(OUTPUT_SIZE, side)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not process the image.')
  ctx.fillStyle = '#ffffff' // JPEG has no transparency
  ctx.fillRect(0, 0, size, size)
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size)
  bitmap.close()
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not process that image.'))), 'image/jpeg', 0.86)
  })
}

/** Deletes every stored photo of this user except `keepPath`. Best effort: a
 * failed cleanup must never fail an otherwise successful upload. */
async function removeOtherPhotos(userId: string, keepPath?: string) {
  try {
    const client = requireClient()
    const { data } = await client.storage.from(BUCKET).list(userId)
    const stale = (data ?? []).map((f) => `${userId}/${f.name}`).filter((p) => p !== keepPath)
    if (stale.length) await client.storage.from(BUCKET).remove(stale)
  } catch {
    // leftover files are harmless (only ever reachable through an old URL)
  }
}

/** Uploads a new profile photo and points profiles.avatar_url at it. Returns the public URL. */
export async function uploadAvatar(userId: string, file: File): Promise<string> {
  const client = requireClient()
  if (!ACCEPTED_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.')
  if (file.size > MAX_INPUT_BYTES) throw new Error('That image is too large. Choose one under 8 MB.')

  const blob = await toSquareJpeg(file)
  const path = `${userId}/${Date.now()}.jpg`
  const { error: uploadError } = await client.storage.from(BUCKET).upload(path, blob, {
    contentType: 'image/jpeg',
    cacheControl: '31536000',
    upsert: false,
  })
  if (uploadError) throw uploadError

  const url = client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
  const { error: saveError } = await client.from('profiles').update({ avatar_url: url }).eq('id', userId)
  if (saveError) {
    await client.storage.from(BUCKET).remove([path])
    throw saveError
  }
  await removeOtherPhotos(userId, path)
  return url
}

export async function removeAvatar(userId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('profiles').update({ avatar_url: null }).eq('id', userId)
  if (error) throw error
  await removeOtherPhotos(userId)
}
