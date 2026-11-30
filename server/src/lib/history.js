import { BROKER_ACTIVITY, BROKER_PAYMENTS } from './brokers.js'
import { countsAsReceived } from './paymentLinks.js'

/**
 * One shape for every kind of activity the CRM records, so exports and screens can show the
 * COMPLETE history of a customer, a plot or a payment, not just the latest entry.
 *
 * row: { when, source, type, title, details, customer, project, plot, amount, status, broker, by, key }
 * sources: Customer timeline · Lead log · Plot history · Broker log · Site visit · Payment record
 */

export const ACTIVITY_LABEL = {
  call: 'Call',
  followup: 'Follow-up',
  meeting: 'Meeting',
  visit: 'Site visit',
  status: 'Status change',
  payment: 'Payment',
  property: 'Property',
  note: 'Note',
  whatsapp: 'WhatsApp',
  email: 'Email',
  document: 'Document',
  profile: 'Profile',
  other: 'Other',
  created: 'Plot added',
  deleted: 'Plot removed',
  booking: 'Booking',
  update: 'Update',
  assigned: 'Broker assigned',
  removed: 'Broker removed',
  commission_set: 'Commission change',
  commission_payment: 'Commission payment',
  referral: 'Referral',
  updated: 'Details changed',
}

const actorName = (a) => (a && typeof a === 'object' ? a.name || '' : a || '')
const dateOf = (v) => {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}
const money = (n) => (n === null || n === undefined || n === '' ? '' : Number(n))

/** Embedded activity of a lead ({ text, createdAt }). */
export function leadLogRows(lead, { customer = '' } = {}) {
  return (lead?.activity || []).map((a, i) => ({
    key: `lead:${lead.id}:${a.id || i}`,
    when: dateOf(a.createdAt),
    source: 'Lead log',
    type: 'Lead activity',
    title: a.text || a.title || '',
    details: '',
    customer: customer || lead.name || '',
    project: lead.property && !/general enquiry/i.test(lead.property) ? lead.property : '',
    plot: '',
    amount: '',
    status: '',
    broker: '',
    by: actorName(a.actor),
  }))
}

/** The customer's own timeline (customer_activity). */
export function customerTimelineRows(entries, { customerName, projectName }) {
  return entries.map((a) => ({
    key: `cust:${a.id}`,
    when: dateOf(a.occurredAt || a.createdAt),
    source: 'Customer timeline',
    type: ACTIVITY_LABEL[a.type] || a.type,
    title: a.title,
    details: a.details || '',
    customer: customerName(a),
    project: projectName(a.propertyId, a.property),
    plot: (String(a.details || '').match(/Plot\s+([0-9A-Za-z()/-]+)/i) || [])[1] ? `Plot ${String(a.details).match(/Plot\s+([0-9A-Za-z()/-]+)/i)[1]}` : '',
    amount: money(a.amount),
    status: '',
    broker: '',
    by: actorName(a.actor),
    paymentId: a.paymentId || null,
  }))
}

/** A plot's history (plot_activity). */
export function plotHistoryRows(entries, { projectName }) {
  return entries.map((a) => ({
    key: `plot:${a.id}`,
    when: dateOf(a.createdAt),
    source: 'Plot history',
    type: ACTIVITY_LABEL[a.type] || a.type || 'Update',
    title: a.title || '',
    details: [
      a.note,
      ...(Array.isArray(a.changes) ? a.changes.map((c) => `${c.label || c.field}: ${c.from || '—'} → ${c.to || '—'}`) : []),
      a.type === 'payment' && [a.mode, a.referenceNo && `Ref ${a.referenceNo}`, a.paidOn && `Paid ${a.paidOn}`].filter(Boolean).join(' · '),
      a.shareChannel && `Shared via ${a.shareChannel === 'email' ? 'email' : a.shareChannel === 'link' ? 'link' : 'WhatsApp'}${a.shareStatus ? ` (${a.shareStatus})` : ''}`,
    ].filter(Boolean).join(' · '),
    customer: a.customerName || '',
    project: projectName(a.propertyId, a.propertyName),
    plot: a.plotNo ? `Plot ${a.plotNo}${a.phase ? ` · ${a.phase}` : ''}` : '',
    amount: a.type === 'payment' ? money(a.amount) : '',
    status: a.type === 'payment' ? a.status || 'Received' : a.shareStatus || '',
    broker: '',
    by: actorName(a.actor),
    paymentId: a.paymentId || a.paymentLogId || null,
  }))
}

/** Everything recorded about the brokers on these deals. */
export async function brokerLogRows(db, { leadIds = [], customerIds = [], ownerKeys = [], brokerName }) {
  const or = []
  if (leadIds.length) or.push({ 'refs.leadId': { $in: leadIds } })
  if (customerIds.length) or.push({ 'refs.customerId': { $in: customerIds } })
  if (ownerKeys.length) or.push({ 'refs.ownerKey': { $in: ownerKeys } })
  if (!or.length) return []
  const entries = await db.collection(BROKER_ACTIVITY).find({ $or: or }, { projection: { _id: 0 } }).sort({ at: -1 }).toArray()
  return entries.map((a) => ({
    key: `broker:${a.id}`,
    when: dateOf(a.at),
    source: 'Broker log',
    type: ACTIVITY_LABEL[a.type] || a.type,
    title: a.title,
    details: [a.details, ...(Array.isArray(a.changes) ? a.changes.map((c) => `${c.label || c.field}: ${c.from || '—'} → ${c.to || '—'}`) : [])].filter(Boolean).join(' · '),
    customer: a.refs?.label || a.refs?.leadName || a.refs?.customerName || '',
    project: a.refs?.propertyName || a.refs?.property || '',
    plot: a.refs?.plotNo ? `Plot ${a.refs.plotNo}` : '',
    amount: '',
    status: '',
    broker: brokerName(a.brokerId),
    by: actorName(a.by),
  }))
}

/** Site visits as events: when they were booked and what happened. */
export function visitRows(visits, { projectName }) {
  return visits.map((v) => ({
    key: `visit:${v.id}`,
    when: dateOf(v.createdAt) || dateOf(v.visitDate),
    source: 'Site visit',
    type: 'Site visit',
    title: `Site visit ${v.status || 'Scheduled'} for ${[v.dateLabel || v.visitDate, v.visitTime].filter(Boolean).join(' ')}`,
    details: [v.cabPickup && 'Cab pickup requested', v.notes].filter(Boolean).join(' · '),
    customer: v.leadName || '',
    project: projectName(v.propertyId, v.property),
    plot: '',
    amount: '',
    status: v.status || 'Scheduled',
    broker: '',
    by: actorName(v.assignedAgent) || v.source || '',
  }))
}

/** Payments that were saved before their history was recorded still appear in the log. */
export function paymentRecordRows(payments, { loggedIds, projectName }) {
  return payments
    .filter((p) => !loggedIds.has(p.id))
    .map((p) => ({
      key: `pay:${p.id}`,
      when: dateOf(p.createdAt) || dateOf(p.paidOn),
      source: 'Payment record',
      type: 'Payment',
      title: `${p.paymentFor || 'Payment'} of ₹${Number(p.amount || 0).toLocaleString('en-IN')} (${p.status || 'Received'})`,
      details: [p.mode, p.referenceNo && `Ref ${p.referenceNo}`, p.paidOn && `Paid ${p.paidOn}`, p.note].filter(Boolean).join(' · '),
      customer: p.customerName || p.leadName || '',
      project: projectName(p.propertyId, p.property),
      plot: p.plotNo ? `Plot ${p.plotNo}` : '',
      amount: money(p.amount),
      status: p.status || 'Received',
      broker: '',
      by: actorName(p.createdBy),
    }))
}

/** Newest first, no duplicates. */
export function sortHistory(rows) {
  const seen = new Set()
  return rows
    .filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)))
    .sort((a, b) => (b.when?.getTime() || 0) - (a.when?.getTime() || 0))
}

/** Commission payments (broker_commission_payments) on these deals, with who it was for. */
export async function commissionPaymentsFor(db, { leadIds = [], customerIds = [], ownerKeys = [] }) {
  const or = []
  if (leadIds.length) or.push({ 'refs.leadId': { $in: leadIds } })
  if (customerIds.length) or.push({ 'refs.customerId': { $in: customerIds } })
  if (ownerKeys.length) or.push({ ownerKey: { $in: ownerKeys } })
  if (!or.length) return []
  return db.collection(BROKER_PAYMENTS).find({ $or: or }, { projection: { _id: 0 } }).sort({ date: 1, createdAt: 1 }).toArray()
}

export { countsAsReceived }
