import crypto from 'crypto'

/**
 * Shared rules for payment records.
 *
 * Every payment belongs to a customer, a project and a plot. The same link
 * is validated here for every way of recording one (lead, customer profile,
 * plot page) and mirrored into the plot's own history in `plot_activity`.
 */

export const PAYMENT_STATUSES = ['Received', 'Pending clearance', 'Failed']
const NOT_RECEIVED = new Set(['Pending', 'Pending clearance', 'Failed', 'Bounced', 'Refunded', 'Cancelled'])
/** Only money that has actually arrived counts towards totals and balances. */
export const countsAsReceived = (p) => !NOT_RECEIVED.has(p?.status)

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())

/** Every plot of a listing (phases/layouts first, then the flat list). */
export function plotsOfListing(prop) {
  const out = []
  for (const group of [prop?.layouts, prop?.phases]) {
    if (!Array.isArray(group)) continue
    for (const ph of group) for (const p of Array.isArray(ph?.plots) ? ph.plots : []) out.push({ ...p, phase: p.phase || ph.name || '' })
  }
  if (!out.length && Array.isArray(prop?.plots)) out.push(...prop.plots)
  return out
}

/**
 * Check that the project exists and the plot is one of its plots.
 * Returns { link } with the canonical ids or { error } ready to show.
 */
export async function resolvePlotLink(db, { propertyId, plotUid, plotNo, phase } = {}) {
  const pid = norm(propertyId)
  const no = norm(plotNo)
  if (!pid) return { error: 'Select the project this payment is for.' }
  if (!no) return { error: 'Select the plot this payment is for.' }
  const prop = await db.collection('featured_plots').findOne(
    { $or: [{ id: pid }, { projectId: pid }] },
    { projection: { _id: 0, id: 1, projectId: 1, name: 1, plots: 1, layouts: 1, phases: 1 } },
  )
  if (!prop) return { error: 'That project no longer exists.' }
  const all = plotsOfListing(prop)
  let found = null
  if (all.length) {
    const uid = norm(plotUid)
    const ph = norm(phase)
    const sameNo = (p) => norm(p.plotNo).toLowerCase() === no.toLowerCase()
    // a stale uid never wins over the plot number that was actually chosen
    found = all.find((p) => uid && norm(p.uid) === uid && sameNo(p)) || all.find((p) => sameNo(p) && (!ph || !p.phase || norm(p.phase) === ph))
    if (!found) return { error: `Plot ${no} is not part of ${prop.name || 'this project'}.` }
  }
  return {
    link: {
      propertyId: prop.id || prop.projectId,
      property: prop.name || '',
      plotUid: norm(plotUid) || norm(found?.uid) || null,
      plotNo: norm(found?.plotNo ?? no),
      phase: norm(phase) || norm(found?.phase) || null,
    },
  }
}

/** Fields stored on a payment so it can be found from its plot. */
export const plotFieldsOf = (link) => ({
  propertyId: link.propertyId,
  property: link.property,
  plotUid: link.plotUid,
  plotNo: link.plotNo,
  phase: link.phase,
  plotLinked: true,
  unitAllotted: `Plot ${link.plotNo}`,
})

/** Copy of a payment in the plot's own history (so each plot has a complete record). */
export async function mirrorPaymentToPlot(db, payment, { actor, customerName, title } = {}) {
  if (!payment.plotLinked) return null
  const entry = {
    id: `pa-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    propertyId: payment.propertyId,
    propertyName: payment.property,
    phase: payment.phase || null,
    plotUid: payment.plotUid || null,
    plotNo: payment.plotNo,
    type: 'payment',
    title: title || `${payment.paymentFor} of ${payment.amountFormatted} from ${customerName || payment.customerName || payment.leadName || 'customer'}`,
    amount: payment.amount,
    mode: payment.mode,
    referenceNo: payment.referenceNo || '',
    paidOn: payment.paidOn,
    note: payment.paymentFor,
    status: payment.status || 'Received',
    paymentId: payment.id,
    leadId: payment.leadId || null,
    customerId: payment.customerId || null,
    customerName: customerName || payment.customerName || payment.leadName || '',
    ...(payment.documentIds?.length ? { documentIds: payment.documentIds } : {}),
    changes: [],
    actor: actor?.name ? { name: String(actor.name).slice(0, 120), email: String(actor.email || '').slice(0, 160) } : { name: 'CRM user', email: '' },
    createdAt: new Date(),
  }
  await db.collection('plot_activity').insertOne(entry)
  return entry
}

/** Log a change (edit/removal) to a plot's history for a payment that was linked to it. */
export async function logPlotPaymentChange(db, payment, title, { actor, changes = [] } = {}) {
  if (!payment?.plotLinked) return
  await db.collection('plot_activity').insertOne({
    id: `pa-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    propertyId: payment.propertyId,
    propertyName: payment.property,
    phase: payment.phase || null,
    plotUid: payment.plotUid || null,
    plotNo: payment.plotNo,
    type: 'update',
    title,
    paymentLogId: payment.id,
    changes,
    actor: actor?.name ? { name: String(actor.name).slice(0, 120), email: String(actor.email || '').slice(0, 160) } : { name: 'CRM user', email: '' },
    createdAt: new Date(),
  })
}
