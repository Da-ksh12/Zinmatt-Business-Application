import { saveBlob } from '@/lib/saveFile'
import { type ClassValue, clsx } from 'clsx'

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/** The last 10 digits of a phone number -- what identifies a person across
 * "+91 98765 43210" and "9876543210". Mirrors app.phone_key() (migration
 * 0137); keep the two in step. */
export function phoneKey(phone?: string): string | undefined {
  const digits = (phone ?? '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : undefined
}

/** Splits a UTC timestamptz (as the backend always stores it -- see
 * docs/followup-engine.md, "store UTC, display local") into the browser's
 * local calendar date + wall-clock time, for the date/time-pair fields the
 * UI already works with (FollowUp.date/time, etc). Deliberately uses the
 * runtime's own local timezone rather than hardcoding 'Asia/Kolkata', same
 * as formatDate's toLocaleString below -- correct for this app's actual
 * users without baking a timezone assumption into the frontend. */
export function toLocalDateAndTime(iso: string): { date: string; time: string } {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  }
}

/** "14:30" -> "2:30 PM". Falls back to the raw input if it isn't HH:MM. */
export function formatTime12h(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!match) return time
  const hour = Number(match[1])
  const period = hour >= 12 ? 'PM' : 'AM'
  const hour12 = hour % 12 === 0 ? 12 : hour % 12
  return `${hour12}:${match[2]} ${period}`
}

/** `opts.compact` is accepted (many call sites still pass it) but ignored --
 * the user explicitly wants exact figures everywhere (e.g. "20001"), never
 * abbreviated forms like "20K"/"1.2L"/"2Cr". */
export function formatCurrency(amount: number, _opts?: { compact?: boolean }): string {
  // Whole rupees show without decimals; anything with paise shows them, so
  // commission and TDS never look as if they don't add up.
  const hasPaise = Math.round(amount * 100) % 100 !== 0
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: hasPaise ? 2 : 0,
  }).format(amount)
}

export function formatDate(date: string | Date, opts?: { withTime?: boolean }): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const base: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
  if (opts?.withTime) {
    return d.toLocaleString('en-IN', { ...base, hour: 'numeric', minute: '2-digit', hour12: true })
  }
  return d.toLocaleDateString('en-IN', base)
}

export function formatRelativeTime(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const diffMs = d.getTime() - Date.now()
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Tomorrow'
  if (diffDays === -1) return 'Yesterday'
  if (diffDays > 1 && diffDays < 7) return `In ${diffDays} days`
  if (diffDays < -1 && diffDays > -7) return `${Math.abs(diffDays)} days ago`
  return formatDate(d)
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** The business-timezone "today" (Asia/Kolkata), as a YYYY-MM-DD date
 * string -- for date-range filters/dashboards. Never the browser's local
 * timezone (brief section 22/38: "today" must correspond to the business
 * timezone, not the browser timezone). Mirrors the file-local helper of
 * the same name in src/services/students/studentService.ts and the
 * server-side app.ist_day_start() idiom. */
export function istToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

export function istDateOffset(days: number): string {
  const [y, m, d] = istToday().split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function exportToCsv(filename: string, rows: Record<string, string | number>[]): Promise<void> {
  if (rows.length === 0) return Promise.resolve()
  const headers = Object.keys(rows[0])
  const escape = (value: string | number) => {
    const str = String(value)
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
  }
  const csv = [headers.join(','), ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))].join('\n')
  return saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename)
}

/** Reads every page of a list, so totals never silently stop at a page limit. */
export async function fetchAll<T>(page: (index: number) => Promise<T[]>, pageSize: number): Promise<T[]> {
  const all: T[] = []
  for (let i = 0; i < 500; i++) {
    const rows = await page(i)
    all.push(...rows)
    if (rows.length < pageSize) return all
  }
  throw new Error('Too many records to load at once. Narrow the filters.')
}

const PAYMENT_MODE_LABELS: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', bank_transfer: 'Bank transfer', razorpay: 'Razorpay',
  online: 'Online', cheque: 'Cheque', manual_emi: 'EMI',
}

/** How a payment method reads on screen, on receipts and in exports. */
export function paymentModeLabel(method: string | null | undefined): string {
  return method ? (PAYMENT_MODE_LABELS[method] ?? method) : ''
}
