import { useState } from 'react'
import { FileDown, FileSpreadsheet, FileText } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useUiStore } from '@/store/uiStore'
import { exportCsv, exportExcel, exportPdf, type ExportSection } from '@/lib/export'
import { errorMessage } from '@/lib/errors'

interface ExportButtonsProps {
  fileName: string
  title: string
  /** Fetches everything matching the filters, not just the page on screen. */
  build: () => Promise<{ info: string[]; sections: ExportSection[] }>
}

export function ExportButtons({ fileName, title, build }: ExportButtonsProps) {
  const addToast = useUiStore((s) => s.addToast)
  const [busy, setBusy] = useState<'csv' | 'excel' | 'pdf' | null>(null)

  async function run(kind: 'csv' | 'excel' | 'pdf') {
    setBusy(kind)
    try {
      const { info, sections } = await build()
      if (sections.every((s) => s.rows.length === 0)) {
        addToast({ title: 'Nothing to export', description: 'No rows match these filters.', variant: 'danger' })
        return
      }
      if (kind === 'csv') await exportCsv(fileName, sections)
      else await (kind === 'excel' ? exportExcel : exportPdf)(fileName, title, info, sections)
    } catch (err) {
      addToast({ title: 'Could not export', description: errorMessage(err), variant: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" loading={busy === 'csv'} disabled={busy !== null} onClick={() => run('csv')}>
        <FileDown className="size-4" /> CSV
      </Button>
      <Button size="sm" variant="secondary" loading={busy === 'excel'} disabled={busy !== null} onClick={() => run('excel')}>
        <FileSpreadsheet className="size-4" /> Excel
      </Button>
      <Button size="sm" variant="secondary" loading={busy === 'pdf'} disabled={busy !== null} onClick={() => run('pdf')}>
        <FileText className="size-4" /> PDF
      </Button>
    </div>
  )
}
