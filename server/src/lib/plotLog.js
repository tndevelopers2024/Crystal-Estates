import crypto from 'crypto'
import { resolvePlotLink } from './paymentLinks.js'

/**
 * Site visits and follow-ups belong to a customer and, when known, a project and plot.
 * These helpers find that plot and write the matching entry in the plot's own history.
 */

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())

/**
 * The plot an action is about: the one named explicitly, else the plot stored on the lead,
 * else the plot in the lead's "Plot 12" unit. Returns the canonical link or null.
 */
export async function plotFor(db, lead, explicit = {}) {
  const tries = []
  if (norm(explicit.plotNo)) tries.push({ propertyId: explicit.propertyId || lead?.propertyId, plotUid: explicit.plotUid, plotNo: explicit.plotNo, phase: explicit.phase })
  if (norm(lead?.plotNo)) tries.push({ propertyId: lead.propertyId, plotUid: lead.plotUid, plotNo: lead.plotNo, phase: lead.phase })
  const m = String(lead?.unit || '').match(/plot\s*#?\s*([0-9A-Za-z()/-]+)/i)
  if (m) tries.push({ propertyId: lead?.propertyId, plotNo: m[1] })
  for (const t of tries) {
    if (!t.propertyId) continue
    const r = await resolvePlotLink(db, t)
    if (r.link) return r.link
  }
  return null
}

/** One entry in a plot's history. `entry`: { type, title, note, leadId, customerId, customerName, refs } */
export async function logPlotEvent(db, link, entry, actor) {
  if (!link?.plotNo) return null
  const doc = {
    id: `pa-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    propertyId: link.propertyId,
    propertyName: link.property,
    phase: link.phase || null,
    plotUid: link.plotUid || null,
    plotNo: link.plotNo,
    type: entry.type || 'note',
    title: entry.title,
    note: entry.note || '',
    leadId: entry.leadId || null,
    customerId: entry.customerId || null,
    customerName: entry.customerName || '',
    ...(entry.refs || {}),
    changes: [],
    actor: actor?.name ? { name: String(actor.name).slice(0, 120), email: String(actor.email || '').slice(0, 160) } : { name: 'CRM user', email: '' },
    createdAt: new Date(),
  }
  await db.collection('plot_activity').insertOne(doc)
  return doc
}
