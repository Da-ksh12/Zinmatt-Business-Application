// Payment receipts as PDF files.
import { saveBlob } from '@/lib/saveFile'
import { formatDate, paymentModeLabel } from '@/lib/utils'

export interface ReceiptData {
  receiptNumber: string
  paymentCode?: string
  issuedAt: string
  studentName: string
  courseName: string
  amount: number
  refunded?: number
  mode: string
  reference?: string | null
  remaining?: number
}

// The built-in PDF fonts have no rupee sign, so amounts are written "Rs".
const rs = (n: number) => `Rs ${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

export async function downloadReceiptPdf(r: ReceiptData) {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'mm', format: 'a5' })
  const left = 14
  const right = doc.internal.pageSize.getWidth() - 14

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.text('Zinmatt', left, 18)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(100)
  doc.text(`Receipt ${r.receiptNumber}`, left, 25)
  doc.text(formatDate(r.issuedAt, { withTime: true }), right, 25, { align: 'right' })
  doc.setTextColor(20)

  const rows: [string, string][] = [
    ...(r.paymentCode ? ([['Payment ID', r.paymentCode]] as [string, string][]) : []),
    ['Student', r.studentName],
    ['Course', r.courseName],
    ['Payment mode', paymentModeLabel(r.mode)],
    ...(r.reference ? ([['Reference', r.reference]] as [string, string][]) : []),
    ['Amount received', rs(r.amount)],
    ...(r.refunded ? ([['Refunded later', rs(r.refunded)]] as [string, string][]) : []),
    ...(r.remaining === undefined ? [] : ([['Remaining balance', rs(r.remaining)]] as [string, string][])),
  ]
  let y = 36
  doc.setDrawColor(220)
  for (const [label, value] of rows) {
    const strong = label === 'Amount received'
    doc.setFont('helvetica', strong ? 'bold' : 'normal')
    doc.setFontSize(strong ? 12 : 10)
    const lines = doc.splitTextToSize(value, 75) as string[]
    doc.text(label, left, y)
    doc.text(lines, right, y, { align: 'right' })
    y += 5 * lines.length + 3
    doc.line(left, y - 4, right, y - 4)
    y += 2
  }
  await saveBlob(doc.output('blob'), `${r.receiptNumber}.pdf`)
}
