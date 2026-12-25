// Printable HTML documents (receipts and bills), downloaded as files.
import { useUiStore } from '@/store/uiStore'
import { saveBlob } from '@/lib/saveFile'
import { rupeesInWords, stateName } from '@/lib/gst'
import type { GstInvoice, PayoutSlip } from '@/services/operations/operationsService'
import { formatCurrency, formatDate, paymentModeLabel } from '@/lib/utils'

export function saveHtml(html: string, filename: string): Promise<void> {
  return saveBlob(new Blob([html], { type: 'text/html;charset=utf-8;' }), filename).catch((err) => {
    useUiStore.getState().addToast({ title: 'Could not save the file', description: err instanceof Error ? err.message : undefined, variant: 'danger' })
  })
}

export const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const DOC_STYLE = `body{font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;color:#1a1a1a}
h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:28px 0 0;color:#666}.muted{color:#666;font-size:13px;margin:2px 0}
table{width:100%;border-collapse:collapse;margin-top:12px}
td{padding:8px 0;border-bottom:1px solid #eee;font-size:14px}
td:last-child{text-align:right;font-weight:600}
.total{font-size:16px;font-weight:700;border-top:2px solid #1a1a1a;border-bottom:none!important}`

export function page(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>${DOC_STYLE}</style></head><body>${body}</body></html>`
}

export function row(label: string, value: string, cls = ''): string {
  return `<tr${cls ? ` class="${cls}"` : ''}><td>${escape(label)}</td><td>${escape(value)}</td></tr>`
}

export function buildReceiptHtml(r: {
  receiptNumber: string
  issuedAt: string
  studentName: string
  courseName: string
  amount: number
  refunded: number
  mode: string
  reference?: string
  remaining: number
}): string {
  return page(
    r.receiptNumber,
    `<h1>Zinmatt</h1>
<p class="muted">Receipt ${escape(r.receiptNumber)} &middot; ${escape(formatDate(r.issuedAt, { withTime: true }))}</p>
<table>
${row('Student', r.studentName)}
${row('Course', r.courseName)}
${row('Payment mode', paymentModeLabel(r.mode))}
${r.reference ? row('Reference', r.reference) : ''}
${row('Amount received', formatCurrency(r.amount), 'total')}
${r.refunded ? row('Refunded later', formatCurrency(r.refunded)) : ''}
${row('Remaining balance', formatCurrency(r.remaining))}
</table>`,
  )
}

const lines = (...items: (string | null | undefined)[]) => items.filter(Boolean).map((t) => `<p class="muted">${escape(t as string)}</p>`).join('')

export function buildGstInvoiceHtml(g: GstInvoice): string {
  const half = Number(g.gst_percent) / 2
  const tax = Number(g.igst) > 0
    ? row(`IGST ${Number(g.gst_percent)}%`, formatCurrency(g.igst))
    : row(`CGST ${half}%`, formatCurrency(g.cgst)) + row(`SGST ${half}%`, formatCurrency(g.sgst))
  return page(
    g.invoice_number,
    `<h1>${escape(g.supplier_name)}</h1>
${lines(g.supplier_address, `GSTIN: ${g.supplier_gstin}`, `State: ${g.supplier_state_name || stateName(g.supplier_state_code)} (${g.supplier_state_code})`)}
<h2>${g.cancelled_at ? 'CANCELLED ' : ''}TAX INVOICE</h2>
<p class="muted">No. ${escape(g.invoice_number)} &middot; Date ${escape(formatDate(g.invoice_date))}</p>
<h2>BILL TO</h2>
<p>${escape(g.customer_name)}</p>
${lines(g.customer_address, g.customer_phone, g.customer_gstin ? `GSTIN: ${g.customer_gstin}` : null)}
${lines(`Place of supply: ${g.place_state_name || stateName(g.place_state_code)} (${g.place_state_code})`)}
<table>
${row(`${g.description} (SAC ${g.sac_code})`, formatCurrency(g.taxable))}
${row('Taxable value', formatCurrency(g.taxable))}
${tax}
${row('Total', formatCurrency(g.total), 'total')}
</table>
<p class="muted">${escape(rupeesInWords(Number(g.total)))}</p>
<p class="muted">Tax payable on reverse charge: No</p>
${g.cancelled_at ? lines(`Cancelled on ${formatDate(g.cancelled_at)}: ${g.cancel_reason ?? ''}`) : ''}
<p style="margin-top:48px;text-align:right">For ${escape(g.supplier_name)}<br><br><br>Authorised signatory</p>`,
  )
}

export function buildPayoutSlipHtml(p: PayoutSlip): string {
  const bank = p.account_number ? `${p.account_holder ?? ''} · ${p.bank_name ?? 'Bank'} · A/c ${p.account_number} · IFSC ${p.ifsc ?? ''}` : p.upi_id ? `UPI ${p.upi_id}` : 'No bank details saved'
  const detail = p.lines
    .map((l) => row(`${l.paid_on ? formatDate(l.paid_on) : ''} · ${l.student_name} · ${l.course_name}${l.payment_amount ? ` · on ${formatCurrency(l.payment_amount)}` : ''}`, formatCurrency(l.commission)))
    .join('')
  return page(
    p.slip_number,
    `<h1>${escape(p.company_name)}</h1>
${lines(p.company_address, p.company_gstin ? `GSTIN: ${p.company_gstin}` : null)}
<h2>COMMISSION SLIP</h2>
<p class="muted">No. ${escape(p.slip_number)} &middot; Paid ${escape(formatDate(p.paid_at, { withTime: true }))}</p>
<h2>PAID TO</h2>
<p>${escape(p.associate_name)}${p.associate_code ? ` (${escape(p.associate_code)})` : ''}</p>
${lines(p.sub_franchise_name ? `Sub-franchise: ${p.sub_franchise_name}` : p.franchise_name ? `Franchise: ${p.franchise_name}` : null, p.associate_phone, p.pan ? `PAN: ${p.pan}` : 'PAN not recorded', bank)}
<table>
${row('Commission (gross)', formatCurrency(p.gross_amount))}
${row(`Less TDS ${Number(p.tds_rate)}%`, formatCurrency(p.tds_amount))}
${row('Net paid', formatCurrency(p.net_amount), 'total')}
</table>
<p class="muted">${escape(rupeesInWords(Number(p.net_amount)))}</p>
${lines(`Method: ${p.method.replace('_', ' ')}${p.reference ? ` · Reference ${p.reference}` : ''}`)}
${detail ? `<h2>COMMISSION COVERED</h2><table>${detail}</table>` : ''}`,
  )
}
