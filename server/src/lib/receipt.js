import crypto from 'crypto'
import { createPdf, wrap, fit, A4 } from './pdf.js'
import { loadCentralPayments } from './centralPayments.js'
import { plotLedger, matchPlot } from './plotMoney.js'
import { countsAsReceived } from './paymentLinks.js'
import { round2 } from './land.js'

/**
 * PDF receipts. Every payment record has exactly one receipt number, derived from
 * its id, and the PDF is built from the live records whenever it is downloaded or
 * printed, so it is always available and never out of date.
 */

const BUSINESS = {
  name: 'Crystal Estates',
  tagline: 'Assets Creator',
  address: 'No. 9, A.K.R. Nagar Main Road, Crystal Tower, Ground Floor A, Valasaravakkam, Chennai 600087',
  contact: '+91 94440 00000  |  info@crystalestates.in',
}
const GREEN = '#0f3d2e'
const GOLD = '#b8964e'
const MUTED = '#6b7280'
const COMMISSION = new Set(['Broker Commission', 'Land Commission'])

const day = (v) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? `${v}T00:00:00Z` : v)
  return Number.isNaN(d.getTime()) ? String(v || '-') : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
const rs = (n) => (n === null || n === undefined || n === '' ? '-' : `Rs. ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)

export function receiptNumber(payment) {
  const date = String(payment.paidOn || (payment.createdAt ? new Date(payment.createdAt).toISOString() : '')).slice(0, 10).replace(/-/g, '') || '00000000'
  const tail = crypto.createHash('sha1').update(String(payment.id)).digest('hex').slice(0, 8).toUpperCase()
  return `CE-${COMMISSION.has(payment.sourceModule) ? 'V' : 'R'}-${date}-${tail}`
}

/** Amount in words, Indian numbering. */
export function inWords(value) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`)
  const three = (n) => `${n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${two(n % 100)}`
  const whole = Math.floor(Math.abs(Number(value) || 0))
  const paise = Math.round((Math.abs(Number(value) || 0) - whole) * 100)
  const say = (n) => {
    const parts = []
    if (n >= 10000000) parts.push(`${say(Math.floor(n / 10000000))} Crore`)
    const l = Math.floor((n % 10000000) / 100000)
    const t = Math.floor((n % 100000) / 1000)
    const r = n % 1000
    if (l) parts.push(`${two(l)} Lakh`)
    if (t) parts.push(`${two(t)} Thousand`)
    if (r) parts.push(three(r))
    return parts.join(' ')
  }
  return `Rupees ${whole ? say(whole) : 'Zero'}${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

/** Everything the receipt shows, from the current records. */
export async function receiptData(db, paymentId) {
  const all = await loadCentralPayments(db)
  const payment = all.find((p) => p.id === paymentId)
  if (!payment) return null
  const commission = COMMISSION.has(payment.sourceModule)
  const who = (p) => p.customerId || p.leadId || p.leadName

  let total = null
  let history = []
  const ledger = !commission && payment.propertyId && payment.plotNo && payment.sourceModule !== 'Land Management' ? await plotLedger(db, payment.propertyId) : null
  const plot = ledger ? matchPlot(ledger.plots, payment) : null
  if (plot) {
    total = plot.total
    history = plot.payments.map((p) => ({ ...p }))
  } else if (!commission) {
    const sameDeal = all.filter(
      (p) =>
        p.sourceModule === payment.sourceModule &&
        (payment.sourceModule === 'Land Management' ? p.propertyId === payment.propertyId && p.plotNo === payment.plotNo : who(p) === who(payment) && !COMMISSION.has(p.sourceModule)),
    )
    total = payment.dealValue ?? null
    history = sameDeal.map((p) => ({ id: p.id, paidOn: p.paidOn, amount: Number(p.amount) || 0, mode: p.mode, referenceNo: p.referenceNo, status: p.status, paymentFor: p.paymentFor }))
  }
  history.sort((a, b) => String(a.paidOn).localeCompare(String(b.paidOn)))
  // the position as it stood after this payment, so an old receipt doesn't include later money
  const upTo = history.slice(0, history.findIndex((h) => h.id === payment.id) + 1 || history.length)
  const paidTillDate = round2(upTo.filter(countsAsReceived).reduce((s, p) => s + p.amount, 0))
  const paidNow = round2(history.filter(countsAsReceived).reduce((s, p) => s + p.amount, 0))
  return {
    number: receiptNumber(payment),
    commission,
    payment,
    total,
    paidTillDate,
    balance: total != null ? round2(Math.max(total - paidTillDate, 0)) : null,
    currentBalance: total != null ? round2(Math.max(total - paidNow, 0)) : null,
    history: upTo,
  }
}

export function renderReceipt(data) {
  const { payment: p, commission } = data
  const pdf = createPdf()
  const L = 42
  const R = A4.w - 42
  const received = countsAsReceived(p)
  const heading = commission ? 'COMMISSION VOUCHER' : 'PAYMENT RECEIPT'

  pdf.box(0, 0, A4.w, 96, { fill: GREEN })
  pdf.text(BUSINESS.name, L, 40, { size: 22, bold: true, color: '#ffffff' })
  pdf.text(BUSINESS.tagline.toUpperCase(), L, 55, { size: 8, bold: true, color: GOLD })
  pdf.text(BUSINESS.address, L, 72, { size: 8, color: '#d7e3dd' })
  pdf.text(BUSINESS.contact, L, 84, { size: 8, color: '#d7e3dd' })
  pdf.text(heading, R, 40, { size: 13, bold: true, color: '#ffffff', align: 'right' })
  pdf.text(data.number, R, 56, { size: 10, color: '#ffffff', align: 'right' })
  pdf.text(`Date: ${day(p.paidOn || p.createdAt)}`, R, 70, { size: 9, color: '#d7e3dd', align: 'right' })

  let y = 126
  const field = (label, value, x, yy, width) => {
    pdf.text(label.toUpperCase(), x, yy, { size: 7.5, bold: true, color: MUTED })
    wrap(value || '-', width, 10.5, true, 2).forEach((line, i) => pdf.text(line, x, yy + 14 + i * 13, { size: 10.5, bold: true }))
  }
  const col = (R - L) / 2
  field(commission ? 'Paid to' : 'Received from', commission ? p.brokerName || p.leadName : p.leadName, L, y, col - 12)
  field('Phone', commission ? p.brokerPhone : p.customerPhone, L + col, y, col)
  y += 46
  field('Project', p.property, L, y, col - 12)
  field('Plot', p.plotNo ? `Plot ${p.plotNo}${p.phase ? ` (${p.phase})` : ''}` : p.unitAllotted, L + col, y, col)
  y += 46
  field('Towards', p.paymentFor, L, y, col - 12)
  field('Payment method', p.mode, L + col, y, col)
  y += 46
  field('Transaction / reference no.', p.referenceNo, L, y, col - 12)
  field('Payment status', p.status || 'Received', L + col, y, col)
  y += 48

  pdf.box(L, y, R - L, 70, { fill: received ? '#e2ede8' : '#fef3c7' })
  pdf.text(commission ? 'AMOUNT PAID' : received ? 'AMOUNT RECEIVED' : 'AMOUNT (NOT YET RECEIVED)', L + 16, y + 20, { size: 8, bold: true, color: received ? GREEN : '#92400e' })
  pdf.text(rs(p.amount), L + 16, y + 44, { size: 22, bold: true, color: received ? GREEN : '#92400e' })
  wrap(inWords(p.amount), R - L - 32, 9, false, 1).forEach((line) => pdf.text(line, L + 16, y + 61, { size: 9, color: '#374151' }))
  y += 86

  if (!commission) {
    const w = (R - L - 16) / 3
    ;[
      ['Total plot amount', rs(data.total)],
      ['Paid up to this receipt', rs(data.paidTillDate)],
      ['Balance due', rs(data.balance)],
    ].forEach(([label, value], i) => {
      const x = L + i * (w + 8)
      pdf.box(x, y, w, 46, { stroke: '#d5dcd8' })
      pdf.text(label.toUpperCase(), x + 10, y + 17, { size: 7.5, bold: true, color: MUTED })
      pdf.text(value, x + 10, y + 35, { size: 12, bold: true, color: i === 2 && data.balance > 0 ? '#b91c1c' : '#111827' })
    })
    y += 66
  }

  if (!commission && data.history.length) {
    const columns = [
      ['Date', L + 8, 'left', 70],
      ['Towards', L + 84, 'left', 124],
      ['Method', L + 214, 'left', 100],
      ['Reference', L + 318, 'left', 72],
      ['Status', L + 396, 'left', 46],
      ['Amount', R - 8, 'right', 70],
    ]
    const header = () => {
      pdf.box(L, y, R - L, 20, { fill: GREEN })
      columns.forEach(([name, x, align]) => pdf.text(name, x, y + 13.5, { size: 8, bold: true, color: '#ffffff', align }))
      y += 20
    }
    pdf.text('PAYMENT HISTORY', L, y, { size: 8, bold: true, color: MUTED })
    y += 8
    header()
    data.history.forEach((h, i) => {
      if (y > A4.h - 120) {
        pdf.addPage()
        y = 48
        header()
      }
      if (h.id === p.id) pdf.box(L, y, R - L, 18, { fill: '#e2ede8' })
      else if (i % 2) pdf.box(L, y, R - L, 18, { fill: '#f6f8f7' })
      const status = h.status === 'Pending clearance' ? 'Pending' : h.status || 'Received'
      ;[day(h.paidOn), h.paymentFor, h.mode, h.referenceNo || '-', status, rs(h.amount)].forEach((value, c) => {
        const [, x, align, width] = columns[c]
        pdf.text(fit(value, width, 8), x, y + 12.5, { size: 8, bold: c === 5, align })
      })
      y += 18
    })
    pdf.line(L, y, R, y)
    y += 20
  }

  if (p.note) {
    pdf.text('NOTE', L, y, { size: 7.5, bold: true, color: MUTED })
    wrap(`${p.noteLabel && p.noteLabel !== 'Note' ? `${p.noteLabel}: ` : ''}${p.note}`, R - L, 9, false, 3).forEach((line, i) => pdf.text(line, L, y + 14 + i * 12, { size: 9 }))
    y += 52
  }

  const foot = Math.max(y + 40, A4.h - 96)
  if (foot > A4.h - 60) pdf.addPage()
  const fy = foot > A4.h - 60 ? 120 : foot
  pdf.line(R - 160, fy, R, fy, { color: '#9ca3af' })
  pdf.text('Authorised signatory', R - 80, fy + 13, { size: 8.5, color: MUTED, align: 'center' })
  pdf.text(received ? 'This is a computer-generated receipt.' : 'Valid as proof of payment only once the amount is received.', L, fy + 13, { size: 8.5, color: MUTED })
  pdf.text(`Generated ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}`, L, fy + 26, { size: 8, color: MUTED })

  return pdf.toBuffer({ title: `${heading} ${data.number}` })
}
