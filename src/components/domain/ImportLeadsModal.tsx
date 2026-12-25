import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { cn } from '@/lib/utils'
import { mockApi } from '@/services/mockApi'
import { useAuthStore } from '@/store/authStore'
import { useUiStore } from '@/store/uiStore'
import { LEAD_SOURCES, CAMPAIGNS, randomEmail, randomName, randomPhone } from '@/data/mock/generators'
import { isSupabaseConfigured } from '@/lib/supabaseClient'
import { commitLeadImport, createLeadImport, parseCsv, type ParsedImportRow } from '@/services/leads/leadService'
import type { Lead } from '@/data/types'
import { errorMessage } from '@/lib/errors'

type Step = 'upload' | 'mapping' | 'validation' | 'preview' | 'importing' | 'done'

const STEPS: { key: Step; label: string }[] = [
  { key: 'upload', label: 'Upload' },
  { key: 'mapping', label: 'Mapping' },
  { key: 'validation', label: 'Validation' },
  { key: 'preview', label: 'Preview' },
  { key: 'importing', label: 'Import' },
]

interface PreviewRow {
  name: string
  phone: string
  email?: string
  status: 'valid' | 'duplicate' | 'invalid'
}

function fakePreviewRows(): PreviewRow[] {
  const rows: PreviewRow[] = Array.from({ length: 5 }).map(() => {
    const { first, last, full } = randomName()
    return { name: full, phone: randomPhone(), email: randomEmail(first, last), status: 'valid' }
  })
  rows[3] = { ...rows[3], status: 'duplicate' }
  rows[4] = { ...rows[4], name: '(missing name)', status: 'invalid' }
  return rows
}

const previewTone = { valid: 'success', duplicate: 'warning', invalid: 'danger' } as const

interface ImportLeadsModalProps {
  open: boolean
  onClose: () => void
  onImported: (leads: Lead[]) => void
}

export function ImportLeadsModal({ open, onClose, onImported }: ImportLeadsModalProps) {
  const associateId = useAuthStore((s) => s.currentAssociateId)
  const addToast = useUiStore((s) => s.addToast)
  const [step, setStep] = useState<Step>('upload')
  const [fileName, setFileName] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)

  // Real pipeline state (only populated when isSupabaseConfigured)
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([])
  const [importId, setImportId] = useState<string | null>(null)
  const [counts, setCounts] = useState({ valid: 0, duplicate: 0, invalid: 0 })
  const [createdCount, setCreatedCount] = useState(0)
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([])

  useEffect(() => {
    if (!open) {
      setStep('upload')
      setFileName(null)
      setProgress(0)
      setParsedRows([])
      setImportId(null)
      setCreatedCount(0)
    }
  }, [open])

  async function handleFile(file: File) {
    setFileName(file.name)
    if (!isSupabaseConfigured) {
      setStep('mapping')
      return
    }
    const text = await file.text()
    const rows = parseCsv(text)
    setParsedRows(rows)
    setStep('mapping')
  }

  async function runValidation() {
    if (!isSupabaseConfigured) {
      setCounts({ valid: 22, duplicate: 1, invalid: 2 })
      setPreviewRows(fakePreviewRows())
      setStep('validation')
      return
    }
    try {
      const result = await createLeadImport(fileName ?? 'leads.csv', parsedRows)
      setImportId(result.import_id)
      setCounts({ valid: result.valid_rows, duplicate: result.duplicate_rows, invalid: result.invalid_rows })
      setPreviewRows(
        parsedRows.slice(0, 10).map((r) => ({ name: r.name || '(missing name)', phone: r.phone, email: r.email, status: 'valid' })),
      )
      setStep('validation')
    } catch (err) {
      addToast({ title: 'Import validation failed', description: errorMessage(err), variant: 'danger' })
    }
  }

  useEffect(() => {
    if (step !== 'importing') return
    setProgress(0)
    const interval = setInterval(() => {
      setProgress((p) => {
        if (p >= 100) {
          clearInterval(interval)
          return 100
        }
        return p + 8
      })
    }, 110)
    return () => clearInterval(interval)
  }, [step])

  useEffect(() => {
    if (step !== 'importing' || progress < 100) return
    ;(async () => {
      if (isSupabaseConfigured && importId) {
        try {
          const result = await commitLeadImport(importId)
          setCreatedCount(result.created_rows)
          onImported([])
          setStep('done')
        } catch (err) {
          addToast({ title: 'Import failed', description: errorMessage(err), variant: 'danger' })
          setStep('validation')
        }
        return
      }

      const created = await Promise.all(
        Array.from({ length: 22 }).map(async () => {
          const { first, last, full } = randomName()
          const result = await mockApi.addLead({
            name: full,
            phone: randomPhone(),
            email: randomEmail(first, last),
            source: LEAD_SOURCES[Math.floor(Math.random() * LEAD_SOURCES.length)],
            campaign: CAMPAIGNS[Math.floor(Math.random() * CAMPAIGNS.length)],
            associateId,
          })
          return result.lead
        }),
      )
      const createdLeads = created.filter((l): l is Lead => Boolean(l))
      setCreatedCount(createdLeads.length)
      onImported(createdLeads)
      setStep('done')
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, progress])

  const stepIndex = STEPS.findIndex((s) => s.key === step)

  return (
    <Modal open={open} onClose={onClose} title="Import Leads" subtitle="From CSV or Excel" size="lg">
      {step !== 'done' && (
        <div className="mb-6 flex items-center gap-2">
          {STEPS.map((s, i) => (
            <div key={s.key} className="flex flex-1 items-center gap-2">
              <div
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  i < stepIndex ? 'bg-success text-fg-on-solid' : i === stepIndex ? 'bg-primary text-fg-on-primary' : 'bg-surface-muted text-fg-subtle',
                )}
              >
                {i < stepIndex ? <Check className="size-3.5" /> : i + 1}
              </div>
              <span className={cn('hidden text-xs font-medium sm:block', i === stepIndex ? 'text-fg' : 'text-fg-subtle')}>{s.label}</span>
              {i < STEPS.length - 1 && <div className={cn('h-px flex-1', i < stepIndex ? 'bg-success' : 'bg-border')} />}
            </div>
          ))}
        </div>
      )}

      {step === 'upload' && (
        <label className="flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-border-strong px-6 py-14 text-center transition-colors hover:border-primary/40 hover:bg-primary-tint/40">
          <input
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleFile(file)
            }}
          />
          <div className="flex size-12 items-center justify-center rounded-full bg-primary-tint text-primary">
            <UploadCloud className="size-6" />
          </div>
          <p className="text-sm font-medium text-fg">Drop your CSV or Excel file here</p>
          <p className="text-xs text-fg-muted">or click to browse — up to 10,000 rows</p>
          {!isSupabaseConfigured && (
            <Button
              size="sm"
              variant="secondary"
              className="mt-1"
              onClick={(e) => {
                e.preventDefault()
                setFileName('sample_leads_oct.csv')
                setStep('mapping')
              }}
            >
              Use sample file
            </Button>
          )}
        </label>
      )}

      {step === 'mapping' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm text-fg-muted">
            <FileSpreadsheet className="size-4 shrink-0 text-primary" />
            {fileName} · {isSupabaseConfigured ? `${parsedRows.length} rows detected` : '25 rows detected'}
          </div>
          <p className="text-sm text-fg-muted">
            {isSupabaseConfigured
              ? 'Columns named name/phone/email/source/campaign (or common variants like full_name, mobile, utm_source) are detected automatically.'
              : 'Map each column from your file to a Zinmatt field.'}
          </p>
          <div className="flex justify-end">
            <Button onClick={() => void runValidation()}>Continue</Button>
          </div>
        </div>
      )}

      {step === 'validation' && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-success-tint p-4 text-center">
              <p className="text-2xl font-semibold text-success-strong">{counts.valid}</p>
              <p className="mt-1 text-xs text-success-strong">Valid</p>
            </div>
            <div className="rounded-xl bg-warning-tint p-4 text-center">
              <p className="text-2xl font-semibold text-warning-strong">{counts.duplicate}</p>
              <p className="mt-1 text-xs text-warning-strong">Duplicate</p>
            </div>
            <div className="rounded-xl bg-danger-tint p-4 text-center">
              <p className="text-2xl font-semibold text-danger-strong">{counts.invalid}</p>
              <p className="mt-1 text-xs text-danger-strong">Invalid</p>
            </div>
          </div>
          <p className="text-sm text-fg-muted">
            Duplicate rows match an existing phone number and will be skipped. Invalid rows are missing a required field.
          </p>
          <div className="flex justify-end">
            <Button onClick={() => setStep('preview')} disabled={counts.valid === 0}>
              Review Preview
            </Button>
          </div>
        </div>
      )}

      {step === 'preview' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-surface-muted text-left text-xs text-fg-muted">
                  <th className="px-3.5 py-2 font-medium">Name</th>
                  <th className="hidden px-3.5 py-2 font-medium sm:table-cell">Phone</th>
                  <th className="px-3.5 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.map((row, i) => (
                  <tr key={`${row.phone}-${i}`} className="border-t border-border">
                    <td className="px-3.5 py-2.5 text-fg">{row.name}</td>
                    <td className="hidden px-3.5 py-2.5 text-fg-muted sm:table-cell">{row.phone}</td>
                    <td className="px-3.5 py-2.5">
                      <Badge tone={previewTone[row.status]} className="capitalize">
                        {row.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <Button onClick={() => setStep('importing')}>Import {counts.valid} Leads</Button>
          </div>
        </div>
      )}

      {step === 'importing' && (
        <div className="flex flex-col items-center gap-4 py-10 text-center">
          <div className="h-2 w-full max-w-xs overflow-hidden rounded-full bg-surface-muted">
            <motion.div className="h-full rounded-full bg-primary" animate={{ width: `${progress}%` }} transition={{ ease: 'linear' }} />
          </div>
          <p className="text-sm text-fg-muted">Importing leads… {progress}%</p>
        </div>
      )}

      {step === 'done' && (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <div className="flex size-14 items-center justify-center rounded-full bg-success-tint text-success-strong">
            <CheckCircle2 className="size-7" />
          </div>
          <p className="text-[15px] font-semibold text-fg">{createdCount} leads imported</p>
          <p className="max-w-xs text-sm text-fg-muted">They've been added to your pipeline as new leads, ready to be assigned a webinar.</p>
          <Button
            className="mt-2"
            onClick={() => {
              addToast({ title: 'Import complete', description: `${createdCount} leads added to your pipeline.`, variant: 'success' })
              onClose()
            }}
          >
            Done
          </Button>
        </div>
      )}
    </Modal>
  )
}
