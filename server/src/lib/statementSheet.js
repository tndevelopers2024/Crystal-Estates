/**
 * "Payment statement" sheet: one block per customer and plot, in the office's
 * own register layout — a ruled grid where each payment has its own line (amount
 * and date) and the customer, plot, total and balance cells span the block.
 */

const GREEN = 'FF0F3D2E'
const SOFT = 'FFE2EDE8'
const LINE = 'FF7C8A83'
const MONEY = String.raw`[>=10000000]##\,##\,##\,##0;[>=100000]##\,##\,##0;##,##0`
const thin = { style: 'thin', color: { argb: LINE } }
const BORDER = { top: thin, left: thin, bottom: thin, right: thin }
const STATUS_FILL = { 'Fully Paid': 'FFD9F2E3', 'Partially Paid': 'FFFEF3C7', Booked: 'FFE0F2FE', Sold: 'FFEDE9FE', Available: 'FFF3F4F6', Blocked: 'FFF3F4F6' }

const COLUMNS = [
  { key: 'sno', header: 'S.No', width: 7, align: 'center', merge: true },
  { key: 'name', header: 'Customer Name', width: 28, merge: true, wrap: true },
  { key: 'phone', header: 'Phone Number', width: 16, align: 'center', merge: true },
  { key: 'project', header: 'Project Name', width: 24, merge: true, wrap: true },
  { key: 'plot', header: 'Plot Number', width: 10, align: 'center', merge: true },
  { key: 'rate', header: 'Rate (₹ / sq.ft)', width: 12, align: 'center', merge: true, money: true },
  { key: 'area', header: 'Area (sq.ft)', width: 11, align: 'center', merge: true, num: true },
  { key: 'total', header: 'Total Plot Amount (₹)', width: 17, align: 'right', merge: true, money: true, sum: true },
  { key: 'status', header: 'Payment Status', width: 15, align: 'center', merge: true },
  { key: 'amount', header: 'Payment (₹)', width: 15, align: 'right', money: true },
  { key: 'date', header: 'Payment Date', width: 24 },
  { key: 'paid', header: 'Advance Amount Paid (₹)', width: 17, align: 'right', merge: true, money: true, sum: true },
  { key: 'balance', header: 'Remaining Balance Due (₹)', width: 18, align: 'right', merge: true, money: true, sum: true },
]

const asDate = (v) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? `${v}T00:00:00Z` : v)
  return Number.isNaN(d.getTime()) ? null : d
}
const longDate = (v) => {
  const d = asDate(v)
  return d ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''
}
const isCounted = (s) => !['Pending', 'Pending clearance', 'Failed', 'Bounced', 'Refunded', 'Cancelled'].includes(s)

/** entries: [{ name, phone, project, plot, rate, area, total, status, paid, balance, payments: [{ amount, paidOn, status }] }] */
export function addStatementSheet(wb, { entries, subtitle }) {
  const ws = wb.addWorksheet('Payment statement', {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: false }],
    properties: { tabColor: { argb: GREEN } },
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
  })
  ws.pageSetup.printTitlesRow = '4:4'
  const n = COLUMNS.length
  COLUMNS.forEach((c, i) => (ws.getColumn(i + 1).width = c.width))
  ws.mergeCells(1, 1, 1, n)
  Object.assign(ws.getCell(1, 1), { value: 'Crystal Estates — Customer Payment Statement', font: { name: 'Calibri', size: 16, bold: true, color: { argb: GREEN } }, alignment: { vertical: 'middle' } })
  ws.getRow(1).height = 28
  ws.mergeCells(2, 1, 2, n)
  Object.assign(ws.getCell(2, 1), { value: subtitle, font: { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF6B7280' } } })
  const head = ws.getRow(4)
  head.height = 36
  COLUMNS.forEach((c, i) => {
    Object.assign(head.getCell(i + 1), {
      value: c.header,
      font: { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } },
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } },
      alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
      border: BORDER,
    })
  })

  let row = 5
  entries.forEach((e, index) => {
    const lines = e.payments.length ? e.payments : [null]
    const first = row
    const last = row + lines.length - 1
    lines.forEach((pay, i) => {
      const r = ws.getRow(first + i)
      r.height = lines.length === 1 ? 32 : 21
      COLUMNS.forEach((c, ci) => {
        const cell = r.getCell(ci + 1)
        let value = null
        if (c.key === 'amount') value = pay ? Number(pay.amount) : null
        else if (c.key === 'date') value = pay ? `${longDate(pay.paidOn)}${isCounted(pay.status) ? '' : ` (${pay.status})`}` : 'No payment yet'
        else if (i === 0) value = c.key === 'sno' ? index + 1 : (e[c.key] ?? null)
        cell.value = value === '' ? null : value
        if (c.money) cell.numFmt = MONEY
        else if (c.num) cell.numFmt = '#,##0.##'
        cell.font = { name: 'Calibri', size: 11, bold: c.key === 'name' || c.key === 'balance', color: { argb: c.key === 'balance' && e.balance > 0 ? 'FFB91C1C' : pay && !isCounted(pay.status) && (c.key === 'amount' || c.key === 'date') ? 'FF92400E' : 'FF111827' } }
        cell.alignment = { vertical: 'middle', horizontal: c.align || 'left', wrapText: Boolean(c.wrap), indent: c.align ? 0 : 1 }
        cell.border = BORDER
      })
    })
    if (STATUS_FILL[e.status]) ws.getCell(first, COLUMNS.findIndex((c) => c.key === 'status') + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: STATUS_FILL[e.status] } }
    if (last > first) COLUMNS.forEach((c, ci) => c.merge && ws.mergeCells(first, ci + 1, last, ci + 1))
    row = last + 1
  })

  if (!entries.length) {
    ws.mergeCells(row, 1, row, n)
    Object.assign(ws.getCell(row, 1), { value: 'No customers to show.', alignment: { horizontal: 'center' }, border: BORDER })
    return ws
  }

  const totals = ws.getRow(row)
  totals.height = 24
  const received = entries.reduce((s, e) => s + e.payments.filter((p) => isCounted(p.status)).reduce((t, p) => t + Number(p.amount || 0), 0), 0)
  COLUMNS.forEach((c, i) => {
    const cell = totals.getCell(i + 1)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } }
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: GREEN } }
    cell.border = BORDER
    cell.alignment = { vertical: 'middle', horizontal: c.align || 'left', indent: c.align ? 0 : 1 }
    if (c.money) cell.numFmt = MONEY
    if (c.sum) cell.value = Math.round(entries.reduce((s, e) => s + (Number(e[c.key]) || 0), 0) * 100) / 100
    if (c.key === 'amount') cell.value = Math.round(received * 100) / 100
    if (c.key === 'name') cell.value = 'Total'
    if (c.key === 'date') cell.value = 'received'
  })
  return ws
}
