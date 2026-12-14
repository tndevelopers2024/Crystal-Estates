import { parseRupees, BOOKINGS } from './brokers.js'
import { countsAsReceived, plotsOfListing } from './paymentLinks.js'
import { round2 } from './land.js'

/**
 * The money position of every plot of a project, worked out in one place so the
 * plot screens, the pickers, receipts and exports always agree.
 *
 *   total   = agreed price on the booking, else the plot's listed price
 *   paid    = payments actually received on the plot (pending / failed excluded)
 *   balance = total - paid
 *   status  = Available · Booked · Partially Paid · Fully Paid · Sold · Blocked
 */

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())
const lower = (v) => norm(v).toLowerCase()
const amountOf = (v) => {
  const n = parseRupees(v)
  return n != null && n > 0 ? n : null
}

/** Extract numeric square footage from e.g. 1200, "1200 sq.ft", "1,200". Ignores non-sqft units. */
export function parseSqFt(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  const s = String(value).trim().toLowerCase().replace(/,/g, '')
  if (/cent|acre|hectare|ground|sq\.?\s*m|sq\.?\s*yd/.test(s)) return null
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(?:sq\.?\s*ft|sqft|sft|ft2)?$/)
  if (!m) return null
  const n = parseFloat(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Dynamic per-plot pricing breakdown: pricePerSqFt, areaSqFt, and auto-calculated totalAmount. */
export function plotPricing(plot) {
  const areaSqFt = Number(plot?.areaSqFt) > 0 ? Number(plot.areaSqFt) : parseSqFt(plot?.area)
  const pricePerSqFt = Number(plot?.pricePerSqFt) > 0 ? Number(plot.pricePerSqFt) : null
  const calculatedTotal =
    pricePerSqFt && areaSqFt
      ? round2(pricePerSqFt * areaSqFt)
      : Number(plot?.totalAmount) > 0
        ? round2(Number(plot.totalAmount))
        : null
  return { areaSqFt, pricePerSqFt, calculatedTotal }
}

export function plotStatusOf({ rawStatus, buyer, total, paid }) {
  const raw = lower(rawStatus)
  if (paid > 0) return total != null && paid >= total ? 'Fully Paid' : 'Partially Paid'
  if (/sold|registered/.test(raw)) return 'Sold'
  if (buyer || /book|reserv/.test(raw)) return 'Booked'
  if (/block|hold/.test(raw)) return 'Blocked'
  return 'Available'
}

/** The one plot a record (payment or booking) belongs to, so nothing is counted twice. */
export function matchPlot(plots, rec) {
  const no = lower(rec.plotNo)
  if (!no && !rec.plotUid) return null
  const sameNo = (p) => lower(p.plotNo) === no
  return (
    plots.find((p) => rec.plotUid && p.uid === rec.plotUid && (!no || sameNo(p))) ||
    plots.find((p) => sameNo(p) && rec.phase && lower(p.phase) === lower(rec.phase)) ||
    plots.find((p) => sameNo(p) && (!rec.phase || !p.phase)) ||
    null
  )
}

export async function plotLedger(db, propertyId) {
  const property = await db.collection('featured_plots').findOne(
    { $or: [{ id: propertyId }, { projectId: propertyId }] },
    { projection: { _id: 0, id: 1, projectId: 1, name: 1, plots: 1, layouts: 1, phases: 1 } },
  )
  if (!property) return null
  const ids = [...new Set([propertyId, property.id, property.projectId].filter(Boolean))]
  const [bookings, payments, plotEntries] = await Promise.all([
    db.collection(BOOKINGS).find({ propertyId: { $in: ids } }, { projection: { _id: 0 } }).toArray(),
    db.collection('payments').find({ propertyId: { $in: ids } }, { projection: { _id: 0 } }).toArray(),
    db.collection('plot_activity').find({ propertyId: { $in: ids }, type: 'payment' }, { projection: { _id: 0 } }).toArray(),
  ])

  const plots = plotsOfListing(property).map((p) => ({ ...p, plotNo: norm(p.plotNo), phase: norm(p.phase) }))
  const buckets = new Map(plots.map((p) => [p, { booking: null, payments: [] }]))
  for (const b of bookings) {
    const p = matchPlot(plots, b)
    if (p) buckets.get(p).booking = b.booking || null
  }
  const addPayment = (rec) => {
    const p = matchPlot(plots, rec)
    if (!p) return
    buckets.get(p).payments.push({
      id: rec.id,
      paidOn: norm(rec.paidOn) || (rec.createdAt ? new Date(rec.createdAt).toISOString().slice(0, 10) : ''),
      amount: Number(rec.amount) || 0,
      mode: rec.mode || '',
      referenceNo: rec.referenceNo || '',
      status: rec.status || 'Received',
      paymentFor: rec.paymentFor || rec.note || 'Payment',
      customer: rec.customerName || rec.leadName || '',
      customerId: rec.customerId || null,
      leadId: rec.leadId || null,
    })
  }
  payments.filter((p) => p.plotNo).forEach(addPayment)
  // entries written straight on a plot; copies of a payment (paymentId) are already counted above
  plotEntries.filter((a) => !a.paymentId).forEach(addPayment)

  return {
    property: { id: property.id || property.projectId, name: property.name || '' },
    plots: plots.map((p) => {
      const { booking, payments: list } = buckets.get(p)
      list.sort((a, b) => String(a.paidOn).localeCompare(String(b.paidOn)))
      const paid = round2(list.filter(countsAsReceived).reduce((s, x) => s + x.amount, 0))
      const awaiting = round2(list.filter((x) => x.status === 'Pending clearance' || x.status === 'Pending').reduce((s, x) => s + x.amount, 0))
      const agreed = amountOf(booking?.totalPrice)
      const { areaSqFt, pricePerSqFt, calculatedTotal } = plotPricing(p)
      const total = agreed ?? calculatedTotal ?? amountOf(p.price)
      const buyer = norm(booking?.buyerName)
      return {
        uid: p.uid || null,
        plotNo: p.plotNo,
        phase: p.phase || null,
        area: p.area || '',
        areaSqFt,
        pricePerSqFt,
        total,
        totalSource: agreed != null ? 'booking' : total != null ? 'list' : null,
        paid,
        awaiting,
        balance: total != null ? round2(Math.max(total - paid, 0)) : null,
        status: plotStatusOf({ rawStatus: p.status, buyer, total, paid }),
        rawStatus: p.status || 'Available',
        buyer,
        phone: norm(booking?.phone),
        leadId: booking?.leadId || null,
        customerId: booking?.customerId || null,
        payments: list,
      }
    }),
  }
}

/**
 * Money received on a plot can't exceed its agreed price.
 * Returns a message when `amount` would overpay, else null. Plots with no agreed price are not limited.
 */
export async function overpayProblem(db, link, { amount, status = 'Received', excludeId = null }) {
  if (!link?.plotNo || !countsAsReceived({ status })) return null
  const ledger = await plotLedger(db, link.propertyId)
  const plot = ledger && matchPlot(ledger.plots, link)
  if (!plot || plot.totalSource !== 'booking') return null
  const others = plot.payments.filter((p) => p.id !== excludeId && countsAsReceived(p)).reduce((s, p) => s + p.amount, 0)
  const room = round2(Math.max(plot.total - others, 0))
  return Number(amount) > room ? `This is more than the balance of ₹${room.toLocaleString('en-IN')} on Plot ${plot.plotNo}.` : null
}
