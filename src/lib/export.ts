/** Excel and PDF downloads. The libraries are loaded only when someone
 * actually exports, so pages stay quick. */

import { saveBlob } from '@/lib/saveFile'

export type ExportValue = string | number | null | undefined

export interface ExportColumn<T> {
  header: string
  value: (row: T) => ExportValue
  /** Approximate width in characters (Excel). */
  width?: number
  /** Add this column up in the totals line. */
  total?: boolean
}

export interface ExportSection<T = unknown> {
  heading?: string
  columns: ExportColumn<T>[]
  rows: T[]
}

// Each section has its own row type; this keeps call sites type-checked.
export function section<T>(columns: ExportColumn<T>[], rows: T[], heading?: string): ExportSection {
  return { columns, rows, heading } as unknown as ExportSection
}

const round = (n: number) => Math.round(n * 100) / 100

function totalsRow(s: ExportSection): ExportValue[] | null {
  if (!s.columns.some((c) => c.total) || s.rows.length === 0) return null
  return s.columns.map((c, i) => (c.total ? round(s.rows.reduce<number>((sum, r) => sum + Number(c.value(r) ?? 0), 0)) : i === 0 ? 'Total' : ''))
}

export async function exportExcel(fileName: string, title: string, info: string[], sections: ExportSection[]) {
  const { default: writeExcelFile } = await import('write-excel-file/browser')
  const text = (value: ExportValue, bold = false) => ({ value: String(value ?? ''), type: String, ...(bold ? { fontWeight: 'bold' as const } : {}) })
  const cell = (value: ExportValue, bold = false) =>
    typeof value === 'number'
      ? { value: round(value), type: Number, format: Number.isInteger(round(value)) ? '#,##0' : '#,##0.00', ...(bold ? { fontWeight: 'bold' as const } : {}) }
      : text(value, bold)

  const data: unknown[][] = [[text(title, true)], ...info.map((line) => [text(line)]), []]
  for (const s of sections) {
    if (s.heading) data.push([text(s.heading, true)])
    data.push(s.columns.map((c) => text(c.header, true)))
    for (const r of s.rows) data.push(s.columns.map((c) => cell(c.value(r))))
    const totals = totalsRow(s)
    if (totals) data.push(totals.map((v) => cell(v, true)))
    data.push([])
  }
  const widest = Math.max(...sections.map((s) => s.columns.length))
  const columns = Array.from({ length: widest }, (_, i) => ({ width: Math.max(...sections.map((s) => s.columns[i]?.width ?? 14)) }))
  await saveBlob(await writeExcelFile(data as never, { columns }).toBlob(), `${fileName}.xlsx`)
}

// A cell starting with = + - or @ would be run as a formula by a spreadsheet.
function csvCell(value: ExportValue): string {
  if (typeof value === 'number') return String(round(value))
  const raw = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(raw) && !/^[+-]?[\d\s,.]+$/.test(raw) ? `'${raw}` : raw
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Plain rows for Excel, Tally or anything else; no title or totals. */
export function exportCsv(fileName: string, sections: ExportSection[]): Promise<void> {
  const lines: string[] = []
  for (const s of sections) {
    if (sections.length > 1 && s.heading) lines.push(csvCell(s.heading))
    lines.push(s.columns.map((c) => csvCell(c.header)).join(','))
    for (const r of s.rows) lines.push(s.columns.map((c) => csvCell(c.value(r))).join(','))
    if (sections.length > 1) lines.push('')
  }
  // The byte-order mark makes Excel read names and ₹ correctly.
  return saveBlob(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${fileName}.csv`)
}

// The built-in PDF fonts have no rupee sign, so amounts are written "Rs".
function pdfValue(value: ExportValue): string {
  if (typeof value !== 'number') return String(value ?? '').replace(/₹/g, 'Rs ')
  const n = round(value)
  return n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
}

export async function exportPdf(fileName: string, title: string, info: string[], sections: ExportSection[]) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  doc.setFontSize(14)
  doc.text(title, 10, 12)
  doc.setFontSize(9)
  info.forEach((line, i) => doc.text(pdfValue(line), 10, 18 + i * 4.5))
  let y = 20 + info.length * 4.5
  for (const s of sections) {
    if (s.heading) {
      doc.setFontSize(10)
      doc.text(s.heading, 10, y + 2)
      y += 4
    }
    const totals = totalsRow(s)
    autoTable(doc, {
      startY: y,
      margin: { left: 10, right: 10 },
      head: [s.columns.map((c) => c.header)],
      body: s.rows.map((r) => s.columns.map((c) => pdfValue(c.value(r)))),
      foot: totals ? [totals.map(pdfValue)] : undefined,
      showFoot: 'lastPage',
      styles: { fontSize: 7, cellPadding: 1.4, overflow: 'linebreak' },
      headStyles: { fillColor: [234, 76, 16] },
      footStyles: { fillColor: [240, 240, 240], textColor: 20 },
    })
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6
    if (y > 185) {
      doc.addPage()
      y = 12
    }
  }
  await saveBlob(doc.output('blob'), `${fileName}.pdf`)
}
