/** The student's side of a KYC link. No sign-in: the long random token in the
 * link is the only key, checked by the database on every call. It can add a
 * student's own Aadhaar or PAN and nothing else; it never returns a document,
 * a number or contact details. Deploy with --no-verify-jwt. */
import { handleCorsPreflight } from '../_shared/utils/cors.ts'
import { HttpError, json, withErrorHandling } from '../_shared/utils/response.ts'
import { createServiceClient } from '../_shared/utils/supabaseClient.ts'

const MAX_BYTES = 10 * 1024 * 1024

/** The type is read from the file itself, not from what the browser says. */
function detect(bytes: Uint8Array): { ext: string; mime: string } | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b)
  if (starts(0xff, 0xd8, 0xff)) return { ext: 'jpg', mime: 'image/jpeg' }
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { ext: 'png', mime: 'image/png' }
  if (starts(0x25, 0x50, 0x44, 0x46)) return { ext: 'pdf', mime: 'application/pdf' }
  return null
}

const plain = (message: string) => {
  const text = message.replace(/^[A-Z][A-Z0-9_]{3,}:\s*/, '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

interface Lookup {
  student_id: string
  first_name: string
  has_aadhaar: boolean
  has_pan: boolean
  expires_at: string
  gst_number: string | null
  status: string
  note: string | null
}

Deno.serve(
  withErrorHandling(async (req) => {
    const preflight = handleCorsPreflight(req)
    if (preflight) return preflight
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    // The size is known before the body is read, so a huge upload is turned away early.
    const length = Number(req.headers.get('content-length') ?? 0)
    if (!length) throw new HttpError(411, 'The request could not be read.')
    if (length > MAX_BYTES + 64 * 1024) throw new HttpError(413, 'The file is larger than 10 MB.')

    let fields: Record<string, string> = {}
    let file: File | null = null
    if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await req.formData()
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') fields[key] = value
        else if (key === 'file') file = value
      }
    } else {
      fields = await req.json().catch(() => ({}))
    }

    const token = String(fields.token ?? '')
    if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(404, 'This link is not valid. Ask for a new one.')
    const admin = createServiceClient()
    // deno-lint-ignore no-explicit-any
    const db = admin as any
    const lookup = async (): Promise<Lookup> => {
      const { data, error } = await db.rpc('kyc_link_lookup', { p_token: token })
      if (error) throw new HttpError(404, plain(error.message))
      return data as Lookup
    }

    const link = await lookup()
    if (fields.action === 'gst') {
      const { error } = await db.rpc('kyc_link_set_gst', { p_token: token, p_gstin: String(fields.gstNumber ?? '') })
      if (error) throw new HttpError(400, plain(error.message))
    }
    if (fields.action === 'submit') {
      const type = String(fields.documentType ?? '')
      if (type !== 'aadhaar' && type !== 'pan') throw new HttpError(400, 'Unknown document.')
      const number = String(fields.number ?? '').trim()
      let path: string | null = null
      if (file) {
        if (file.size > MAX_BYTES) throw new HttpError(413, 'The file is larger than 10 MB.')
        const bytes = new Uint8Array(await file.arrayBuffer())
        const kind = detect(bytes)
        if (!kind) throw new HttpError(400, 'Choose a JPG, PNG or PDF file.')
        path = `${link.student_id}/${type}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${kind.ext}`
        const { error } = await admin.storage.from('kyc-documents').upload(path, bytes, { contentType: kind.mime, upsert: false })
        if (error) throw new HttpError(500, 'The file could not be saved. Try again.')
      }
      const { error } = await db.rpc('kyc_link_submit', { p_token: token, p_document_type: type, p_number: number || null, p_file_path: path })
      if (error) {
        if (path) await admin.storage.from('kyc-documents').remove([path])
        throw new HttpError(400, plain(error.message))
      }
    }

    const now = fields.action === 'submit' || fields.action === 'gst' ? await lookup() : link
    return json({ firstName: now.first_name, hasAadhaar: now.has_aadhaar, hasPan: now.has_pan, expiresAt: now.expires_at, gstNumber: now.gst_number, status: now.status, note: now.note })
  }),
)
