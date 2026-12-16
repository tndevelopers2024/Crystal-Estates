import { emailProblem, nameProblem, phoneProblem } from '../lib/validate.js'
import { Router } from 'express'
import { getDb } from '../config/db.js'
import { actorOf } from '../lib/land.js'
import { buildPlotActivityWorkbook } from '../lib/plotActivityExport.js'
import { resolvePlotLink } from '../lib/paymentLinks.js'
import { plotLedger, matchPlot, overpayProblem } from '../lib/plotMoney.js'
import { parseRupees } from '../lib/brokers.js'
import { ensureCustomerIndexes, logCustomerActivity, phoneKey, emailKey, upsertCustomerFromLead } from '../lib/customers.js'
import { preparePayment, storePayment, syncCustomerPaymentTotals, findDuplicate } from './customers.js'

/**
 * Plot-wise activity log.
 *
 * Every plot change (status, price, booking, boundary, add/remove) and every
 * payment is stored as its own document in `plot_activity`, so a plot's full
 * history can be rebuilt at any time. Existing collections are only read.
 *
 * Document shape:
 * {
 *   id, propertyId, propertyName, phase, plotUid, plotNo,
 *   type: 'created' | 'deleted' | 'status' | 'booking' | 'payment' | 'update' | 'note',
 *   title, changes: [{ field, from, to }],
 *   amount, mode, referenceNo, paidOn,      // payments only
 *   actor: { name, email },
 *   createdAt
 * }
 */

const router = Router()
const COLLECTION = 'plot_activity'
// Buyer details live here, never on the public plot documents
const BOOKINGS = 'plot_bookings'
const PAYMENT_STATUS = ['Received', 'Pending clearance', 'Failed']
const ACTIVITY_TYPES = new Set(['created', 'deleted', 'status', 'booking', 'payment', 'update', 'note'])

const TRACKED_FIELDS = [
  ['status', 'Status'],
  ['pricePerSqFt', 'Price / sq.ft'],
  ['areaSqFt', 'Area (sq.ft)'],
  ['totalAmount', 'Total plot amount'],
  ['price', 'Price'],
  ['facing', 'Facing'],
  ['area', 'Area'],
  ['dimensions', 'Dimensions'],
  ['width', 'Width'],
  ['length', 'Length'],
  ['frontage', 'Frontage'],
  ['rearWidth', 'Rear Width'],
  ['leftSideLength', 'Left Side Length'],
  ['rightSideLength', 'Right Side Length'],
  ['roadWidth', 'Road width'],
  ['type', 'Plot type'],
  ['surveyNo', 'Survey no.'],
  ['plotNo', 'Plot number'],
]

const BOOKING_FIELDS = [
  ['buyerName', 'Buyer'],
  ['phone', 'Buyer phone'],
  ['email', 'Buyer email'],
  ['bookedOn', 'Booking date'],
  ['totalPrice', 'Agreed price'],
  ['notes', 'Booking notes'],
]

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())

/** Stable identity for a plot across saves: uid first, then phase + number. */
export function plotKey(p) {
  if (p?.uid) return `uid:${p.uid}`
  return `no:${norm(p?.phase).toLowerCase()}#${norm(p?.plotNo).toLowerCase()}`
}

function sanitizeActor(actor) {
  if (!actor || typeof actor !== 'object') return { name: 'CRM user', email: '' }
  return {
    name: norm(actor.name).slice(0, 120) || 'CRM user',
    email: norm(actor.email).slice(0, 160),
  }
}

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Compare two plot lists and write one activity record per change.
 * Called from PATCH /api/plots/:id. Never throws (logging must not block saves).
 */
export async function logPlotChanges(db, propertyDoc, oldPlots = [], newPlots = [], actor) {
  try {
    if (!propertyDoc) return 0
    const who = sanitizeActor(actor)
    const base = {
      propertyId: propertyDoc.id || propertyDoc.projectId,
      propertyName: propertyDoc.name || propertyDoc.projectName || '',
    }
    const now = Date.now()
    const records = []
    const push = (plot, type, title, changes = []) =>
      records.push({
        id: `pa-${now}-${records.length}-${Math.random().toString(36).slice(2, 7)}`,
        ...base,
        phase: plot.phase || null,
        plotUid: plot.uid || null,
        plotNo: norm(plot.plotNo),
        type,
        title,
        changes,
        actor: who,
        createdAt: new Date(),
      })

    const oldMap = new Map(oldPlots.map((p) => [plotKey(p), p]))
    const newMap = new Map(newPlots.map((p) => [plotKey(p), p]))

    // Re-imported layouts can give the same plots new uids. Fall back to
    // phase + plot number so they log as updates, not delete + add.
    const numKey = (p) => `${norm(p?.phase).toLowerCase()}#${norm(p?.plotNo).toLowerCase()}`
    const unmatchedOldByNum = new Map()
    for (const [key, p] of oldMap) {
      if (!newMap.has(key)) {
        const nk = numKey(p)
        if (!unmatchedOldByNum.has(nk)) unmatchedOldByNum.set(nk, [])
        unmatchedOldByNum.get(nk).push(key)
      }
    }
    const matchedOldKeys = new Set()

    for (const [key, next] of newMap) {
      let prev = oldMap.get(key)
      if (prev) {
        matchedOldKeys.add(key)
      } else {
        const candidates = unmatchedOldByNum.get(numKey(next))
        const oldKey = candidates && candidates.shift()
        if (oldKey) {
          prev = oldMap.get(oldKey)
          matchedOldKeys.add(oldKey)
        }
      }
      if (!prev) {
        push(next, 'created', `Plot ${norm(next.plotNo)} added`, [])
        continue
      }

      const changes = []
      for (const [field, label] of TRACKED_FIELDS) {
        if (norm(prev[field]) !== norm(next[field])) {
          changes.push({ field, label, from: norm(prev[field]), to: norm(next[field]) })
        }
      }
      if (norm(prev.svgPath) !== norm(next.svgPath)) {
        changes.push({ field: 'svgPath', label: 'Boundary', from: prev.svgPath ? 'set' : 'none', to: next.svgPath ? 'updated' : 'removed' })
      }

      if (changes.length > 0) {
        const statusChange = changes.find((c) => c.field === 'status')
        const title = statusChange
          ? `Status changed: ${statusChange.from || '—'} → ${statusChange.to || '—'}`
          : `Plot details updated (${changes.map((c) => c.label).join(', ')})`
        push(next, statusChange ? 'status' : 'update', title, changes)
      }
    }

    for (const [key, prev] of oldMap) {
      if (!matchedOldKeys.has(key)) push(prev, 'deleted', `Plot ${norm(prev.plotNo)} removed`, [])
    }

    if (records.length > 0) await db.collection(COLLECTION).insertMany(records)
    return records.length
  } catch (err) {
    console.warn('Plot activity logging failed:', err.message)
    return 0
  }
}

/**
 * GET /api/plot-activity?propertyId=…&plotUid=…&plotNo=…&phase=…&limit=…
 * Returns activity newest-first. With a plot filter it also returns legacy
 * payments and leads that reference the plot by number (read-only).
 */
router.get('/', async (req, res) => {
  try {
    const { propertyId, plotUid, plotNo, phase } = req.query
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000)
    if (!propertyId) return res.status(400).json({ success: false, error: 'propertyId is required' })

    const db = await getDb()
    const property = await db
      .collection('featured_plots')
      .findOne({ $or: [{ id: propertyId }, { projectId: propertyId }] }, { projection: { _id: 0, id: 1, projectId: 1, name: 1, projectName: 1 } })

    const ids = [propertyId, property?.id, property?.projectId].filter(Boolean)
    const filter = { propertyId: { $in: ids } }

    if (plotUid || plotNo) {
      const or = []
      if (plotUid) or.push({ plotUid })
      if (plotNo) {
        // Also match by phase + number so history survives uid changes
        // (e.g. a re-imported layout). Duplicate plot numbers in one phase share it.
        const byNo = { plotNo: norm(plotNo) }
        if (phase) byNo.phase = phase
        or.push(byNo)
      }
      filter.$or = or
    }

    const activities = await db
      .collection(COLLECTION)
      .find(filter, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray()

    let legacyPayments = []
    let relatedLeads = []
    let relatedVisits = []
    let documents = []
    const propName = property?.name || property?.projectName
    if (plotNo && propName) {
      const plotRe = new RegExp(`(^|[^0-9A-Za-z])${escapeRegex(norm(plotNo))}([^0-9A-Za-z]|$)`, 'i')
      const propRe = new RegExp(escapeRegex(propName), 'i')
      legacyPayments = await db
        .collection('payments')
        .find({ property: propRe, unitAllotted: plotRe, plotLinked: { $ne: true } }, { projection: { _id: 0 } })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray()
      relatedLeads = await db
        .collection('leads')
        .find(
          { property: propRe, unit: plotRe },
          { projection: { _id: 0, id: 1, name: 1, phone: 1, email: 1, stage: 1, unit: 1, followUpDate: 1, source: 1, advanceReceived: 1, budgetFormatted: 1, notes: 1, createdAt: 1, updatedAt: 1 } },
        )
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray()

      const leadIds = relatedLeads.map((l) => l.id).filter(Boolean)
      const visitOr = [{ property: propRe, notes: plotRe }]
      if (leadIds.length > 0) visitOr.push({ leadId: { $in: leadIds } })
      relatedVisits = await db
        .collection('site_visits')
        .find({ $or: visitOr }, { projection: { _id: 0 } })
        .sort({ visitDate: -1, createdAt: -1 })
        .limit(50)
        .toArray()

      const docOr = []
      if (plotUid) docOr.push({ plotUid })
      docOr.push({ plotNo: norm(plotNo), ...(phase ? { phase } : {}) })
      documents = await db
        .collection('plot_documents')
        .find({ propertyId: { $in: ids }, $or: docOr }, { projection: { _id: 0, fileId: 0 } })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray()
    }

    let booking = null
    if (plotUid || plotNo) {
      const bdoc = await db.collection(BOOKINGS).findOne(
        { propertyId: { $in: ids }, ...(plotUid ? { plotUid } : { plotNo: norm(plotNo), phase: phase || null }) },
        { projection: { _id: 0 } },
      )
      booking = bdoc?.booking || null
    }

    // What was sent to customers for this plot, and the receipts / statements made for it
    let shares = []
    let generatedDocuments = []
    if (plotUid || plotNo) {
      const where = [plotUid && { plotUid }, plotNo && { plotNo: norm(plotNo), ...(phase ? { phase: { $in: [phase, null, ''] } } : {}) }].filter(Boolean)
      shares = await db.collection('document_shares').find({ propertyId: { $in: ids }, $or: where }, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(100).toArray()
      generatedDocuments = await db.collection('customer_documents').find({ propertyId: { $in: ids }, $or: where }, { projection: { _id: 0, snapshot: 0 } }).sort({ createdAt: -1 }).limit(50).toArray()
    }

    return res.json({ success: true, activities, legacyPayments, relatedLeads, relatedVisits, documents, shares, generatedDocuments, booking })
  } catch (err) {
    console.error('Error fetching plot activity:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

const bookingKey = (b) => b.plotUid || `${b.phase || ''}#${b.plotNo}`

/**
 * GET /api/plot-activity/summary?propertyId=…
 * Returns per-plot activity counts and latest activity timestamps for a project.
 */
router.get('/summary', async (req, res) => {
  try {
    const { propertyId } = req.query
    if (!propertyId) return res.status(400).json({ success: false, error: 'propertyId is required' })
    const db = await getDb()
    const property = await db
      .collection('featured_plots')
      .findOne({ $or: [{ id: propertyId }, { projectId: propertyId }] }, { projection: { _id: 0, id: 1, projectId: 1 } })
    const ids = [propertyId, property?.id, property?.projectId].filter(Boolean)

    const rows = await db
      .collection(COLLECTION)
      .aggregate([
        { $match: { propertyId: { $in: ids } } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: { plotUid: '$plotUid', plotNo: '$plotNo', phase: '$phase' },
            count: { $sum: 1 },
            lastAt: { $first: '$createdAt' },
            lastTitle: { $first: '$title' },
          },
        },
      ])
      .toArray()

    return res.json({
      success: true,
      summary: rows.map((r) => ({
        plotUid: r._id.plotUid || null,
        plotNo: r._id.plotNo || '',
        phase: r._id.phase || null,
        count: r.count,
        lastAt: r.lastAt,
        lastTitle: r.lastTitle,
      })),
    })
  } catch (err) {
    console.error('Error fetching plot activity summary:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * GET /api/plot-activity/export?propertyId=…&scope=single|selected|project&phase=…&plotUids=…&plotNos=…
 * Streams a multi-sheet Excel (.xlsx) report for the selected plot(s) or full project.
 */
router.get('/export', async (req, res) => {
  try {
    const { propertyId, scope = 'project', phase = '', plotUids = '', plotNos = '' } = req.query
    if (!propertyId) return res.status(400).json({ success: false, error: 'propertyId is required' })

    const db = await getDb()
    const built = await buildPlotActivityWorkbook(db, {
      propertyId: String(propertyId),
      scope: ['single', 'selected', 'project'].includes(scope) ? scope : 'project',
      phase: String(phase || ''),
      plotUids: String(plotUids || '').split(',').map((s) => s.trim()).filter(Boolean),
      plotNos: String(plotNos || '').split(',').map((s) => s.trim()).filter(Boolean),
      by: actorOf(req).name,
    })

    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.set('Content-Disposition', `attachment; filename="${built.filename}"; filename*=UTF-8''${encodeURIComponent(built.filename)}`)
    res.set('Access-Control-Expose-Headers', 'Content-Disposition')
    res.set('Cache-Control', 'private, no-store')
    await built.workbook.xlsx.write(res)
    res.end()
  } catch (err) {
    console.error('Error exporting plot activity Excel:', err.message)
    if (!res.headersSent) {
      return res.status(err.status || 500).json({ success: false, error: err.message || 'Could not export plot activity.' })
    }
  }
})

/**
 * GET /api/plot-activity/bookings?propertyId=…
 * All bookings for a property, keyed by plot uid (or phase#plotNo). CRM only.
 */
router.get('/bookings', async (req, res) => {
  try {
    const { propertyId } = req.query
    if (!propertyId) return res.status(400).json({ success: false, error: 'propertyId is required' })
    const db = await getDb()
    const docs = await db.collection(BOOKINGS).find({ propertyId }, { projection: { _id: 0 } }).toArray()
    const bookings = Object.fromEntries(docs.map((d) => [bookingKey(d), d.booking]))
    return res.json({ success: true, bookings })
  } catch (err) {
    console.error('Error fetching plot bookings:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * PUT /api/plot-activity/booking
 * Create or update the booking (buyer, agreed price, date, notes) for one plot
 * and log every changed field as a 'booking' activity record.
 */
router.put('/booking', async (req, res) => {
  try {
    const { propertyId, propertyName, phase, plotUid, plotNo, booking, actor } = req.body || {}
    if (!propertyId || !norm(plotNo)) {
      return res.status(400).json({ success: false, error: 'propertyId and plotNo are required' })
    }
    if (!booking || !norm(booking.buyerName)) {
      return res.status(400).json({ success: false, error: "Buyer's name is required" })
    }
    const price = norm(booking.totalPrice)
    const bad =
      nameProblem(booking.buyerName, "buyer's name") || phoneProblem(booking.phone) || emailProblem(booking.email) ||
      (price && !(parseRupees(price) > 0) ? 'Enter the total plot amount as a number.' : null)
    if (bad) return res.status(400).json({ success: false, error: bad })

    const clean = {}
    for (const [field] of BOOKING_FIELDS) clean[field] = norm(booking[field]).slice(0, field === 'notes' ? 2000 : 200)
    if (booking.leadId) clean.leadId = norm(booking.leadId).slice(0, 80)
    if (booking.customerId) clean.customerId = norm(booking.customerId).slice(0, 80)

    const db = await getDb()
    const filter = { propertyId, ...(plotUid ? { plotUid } : { plotNo: norm(plotNo), phase: phase || null }) }
    const prevDoc = await db.collection(BOOKINGS).findOne(filter)
    const prev = prevDoc?.booking || {}

    const changes = []
    for (const [field, label] of BOOKING_FIELDS) {
      if (norm(prev[field]) !== norm(clean[field])) changes.push({ field: `booking.${field}`, label, from: norm(prev[field]), to: clean[field] })
    }

    await db.collection(BOOKINGS).updateOne(
      filter,
      {
        $set: { ...filter, plotNo: norm(plotNo), phase: phase || null, propertyName: norm(propertyName), booking: clean, updatedAt: new Date() },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true },
    )

    if (changes.length > 0) {
      await db.collection(COLLECTION).insertOne({
        id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        propertyId,
        propertyName: norm(propertyName),
        phase: phase || null,
        plotUid: plotUid || null,
        plotNo: norm(plotNo),
        type: 'booking',
        title: !norm(prev.buyerName) ? `Booked by ${clean.buyerName}` : 'Booking details updated',
        changes,
        actor: sanitizeActor(actor),
        createdAt: new Date(),
      })
    }

    return res.json({ success: true, booking: clean, changed: changes.length })
  } catch (err) {
    console.error('Error saving plot booking:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/** GET /api/plot-activity/ledger?propertyId=… — total, paid, balance and payment status of every plot. */
router.get('/ledger', async (req, res) => {
  try {
    const propertyId = norm(req.query.propertyId)
    if (!propertyId) return res.status(400).json({ success: false, error: 'propertyId is required' })
    const ledger = await plotLedger(await getDb(), propertyId)
    if (!ledger) return res.status(404).json({ success: false, error: 'Project not found' })
    return res.json({ success: true, ...ledger })
  } catch (err) {
    console.error('Plot ledger error:', err.message)
    return res.status(500).json({ success: false, error: 'Could not load the plot payments.' })
  }
})

const VALID_PLOT_STATUSES = ['Available', 'Booked', 'Sold', 'Blocked']
function normalizePlotStatus(raw) {
  const s = norm(raw).toLowerCase()
  return VALID_PLOT_STATUSES.find((v) => v.toLowerCase() === s) || null
}

function summarizePlotCounts(plots = []) {
  const st = (p) => norm(p?.status || 'Available').toLowerCase()
  const available = plots.filter((p) => st(p) === 'available').length
  return {
    totalPlots: plots.length,
    availablePlots: available,
    available,
    booked: plots.filter((p) => ['booked', 'reserved'].includes(st(p))).length,
    sold: plots.filter((p) => ['sold', 'registered'].includes(st(p))).length,
  }
}

/** Update a single plot's status across plots/layouts/phases, sync layout_metadata, and log to plot_activity. */
async function updatePlotStatusInDb(db, link, nextStatus, { onlyFromAvailable = false, actor = null } = {}) {
  const prop = await db.collection('featured_plots').findOne({ $or: [{ id: link.propertyId }, { projectId: link.propertyId }] }, { projection: { _id: 0 } })
  if (!prop) return { error: 'Project not found', statusCode: 404 }
  const same = (p, phase) =>
    (link.plotUid && p.uid === link.plotUid) ||
    (norm(p.plotNo).toLowerCase() === norm(link.plotNo).toLowerCase() && (!link.phase || !(p.phase || phase) || norm(p.phase || phase).toLowerCase() === norm(link.phase).toLowerCase()))

  let matched = false
  let prevStatus = null
  const nowIso = new Date().toISOString()
  const apply = (list, phase) =>
    list.map((p) => {
      if (!same(p, phase)) return p
      matched = true
      if (prevStatus === null) prevStatus = norm(p.status) || 'Available'
      if (onlyFromAvailable && !/^(available)?$/i.test(norm(p.status))) return p
      return { ...p, status: nextStatus, updatedAt: nowIso }
    })

  const set = { updatedAt: new Date() }
  let allPlots = Array.isArray(prop.plots) ? apply(prop.plots) : null
  if (allPlots) set.plots = allPlots
  for (const key of ['layouts', 'phases']) {
    if (Array.isArray(prop[key])) {
      set[key] = prop[key].map((l) => {
        if (!Array.isArray(l?.plots)) return l
        const nextList = apply(l.plots, l.name)
        const cs = summarizePlotCounts(nextList)
        return { ...l, plots: nextList, totalPlots: cs.totalPlots, availablePlots: cs.availablePlots }
      })
      if (!allPlots && key === 'layouts') allPlots = set[key].flatMap((l) => l.plots || [])
    }
  }
  if (!matched) return { error: `Plot ${link.plotNo} not found`, statusCode: 404 }
  if (allPlots) Object.assign(set, summarizePlotCounts(allPlots))

  await db.collection('featured_plots').updateOne(prop.id ? { id: prop.id } : { projectId: prop.projectId }, { $set: set })

  const layoutSlug = norm(prop.layoutSlug || prop.slug)
  if (layoutSlug && set.plots) {
    const metaSet = { plots: set.plots, updatedAt: new Date() }
    if (set.layouts) metaSet.layouts = set.layouts
    if (set.phases) metaSet.phases = set.phases
    await db.collection('layout_metadata').updateMany({ slug: layoutSlug }, { $set: metaSet }).catch(() => {})
  }

  if (!onlyFromAvailable && prevStatus && prevStatus !== nextStatus) {
    await db.collection(COLLECTION).insertOne({
      id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      propertyId: prop.id || prop.projectId,
      propertyName: norm(prop.name),
      phase: link.phase || null,
      plotUid: link.plotUid || null,
      plotNo: norm(link.plotNo),
      type: 'status',
      title: `Status changed to ${nextStatus}`,
      changes: [{ field: 'status', label: 'Status', from: prevStatus, to: nextStatus }],
      actor: sanitizeActor(actor),
      createdAt: new Date(),
    })
  }
  return { success: true, status: nextStatus, previousStatus: prevStatus, propertyId: prop.id || prop.projectId, plotNo: norm(link.plotNo), plotUid: link.plotUid || null }
}

/** Show a booked plot as Booked in the project (only moves it on from Available). */
async function markPlotBooked(db, link) {
  await updatePlotStatusInDb(db, link, 'Booked', { onlyFromAvailable: true })
}

/** PATCH /api/plot-activity/status — update one plot's status from any CRM plot picker. */
router.patch('/status', async (req, res) => {
  try {
    const { propertyId, plotUid, plotNo, phase, status, actor } = req.body || {}
    if (!propertyId || !norm(plotNo)) {
      return res.status(400).json({ success: false, error: 'propertyId and plotNo are required' })
    }
    const nextStatus = normalizePlotStatus(status)
    if (!nextStatus) {
      return res.status(400).json({ success: false, error: `Status must be one of: ${VALID_PLOT_STATUSES.join(', ')}` })
    }
    const result = await updatePlotStatusInDb(await getDb(), { propertyId, plotUid, plotNo, phase }, nextStatus, { actor })
    if (result.error) return res.status(result.statusCode || 400).json({ success: false, error: result.error })
    return res.json(result)
  } catch (err) {
    console.error('Error updating plot status:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/plot-activity/book
 * { propertyId, plotUid, plotNo, phase, booking: { buyerName, phone, email, bookedOn, totalPrice, notes, leadId },
 *   advance: { amount, mode, referenceNo, paidOn, status, note }, clientRequestId }
 * Books a plot and records the advance in one step: the buyer becomes (or is matched to) a customer,
 * the advance is a payment of that customer on that plot, and the plot is marked Booked.
 */
router.post('/book', async (req, res) => {
  try {
    const body = req.body || {}
    const info = body.booking || {}
    const adv = body.advance || {}
    const db = await getDb()
    const pl = await resolvePlotLink(db, body)
    if (pl.error) return res.status(400).json({ success: false, error: pl.error.replace('this payment is for', 'you are booking') })
    const link = pl.link

    const buyerName = norm(info.buyerName).slice(0, 120)
    const phone = norm(info.phone).slice(0, 40)
    const email = norm(info.email).slice(0, 160)
    const total = parseRupees(info.totalPrice)
    if (!buyerName) return res.status(400).json({ success: false, error: "Enter the buyer's name." })
    if (!phone && !email) return res.status(400).json({ success: false, error: 'Add the buyer’s phone number or email.' })
    const contactBad = nameProblem(buyerName, "buyer's name") || phoneProblem(info.phone) || emailProblem(info.email)
    if (contactBad) return res.status(400).json({ success: false, error: contactBad })
    if (!(total > 0)) return res.status(400).json({ success: false, error: 'Enter the total plot amount.' })
    const hasAdvance = norm(adv.amount) !== ''
    const advance = hasAdvance ? Number(String(adv.amount).replace(/,/g, '')) : 0
    if (hasAdvance && !(advance > 0)) return res.status(400).json({ success: false, error: 'Enter a valid advance amount.' })

    // A repeated submit returns the first result instead of a second payment
    const requestId = norm(body.clientRequestId).slice(0, 80)
    if (requestId) {
      const done = await db.collection('payments').findOne({ clientRequestId: requestId }, { projection: { _id: 0 } })
      if (done) return res.json({ success: true, duplicate: true, payment: done, customerId: done.customerId })
    }

    const ledger = await plotLedger(db, link.propertyId)
    const plot = matchPlot(ledger.plots, link)
    const sameBuyer = plot?.buyer && ((phoneKey(plot.phone) && phoneKey(plot.phone) === phoneKey(phone)) || plot.buyer.toLowerCase() === buyerName.toLowerCase())
    if (plot?.buyer && !sameBuyer) return res.status(409).json({ success: false, error: `Plot ${link.plotNo} is already booked by ${plot.buyer}.` })
    if (/sold|block/i.test(plot?.rawStatus || '') && !plot?.buyer) return res.status(409).json({ success: false, error: `Plot ${link.plotNo} is ${plot.rawStatus}; change its status before booking it.` })
    const alreadyPaid = plot?.paid || 0
    const counts = !adv.status || adv.status === 'Received'
    if (total < alreadyPaid) return res.status(400).json({ success: false, error: `₹${alreadyPaid.toLocaleString('en-IN')} is already received on this plot, so the total can't be lower than that.` })
    if (counts && advance > total - alreadyPaid) return res.status(400).json({ success: false, error: `The advance is more than the balance of ₹${(total - alreadyPaid).toLocaleString('en-IN')}.` })

    const actor = { name: norm(req.user?.name).slice(0, 120) || 'CRM user', email: norm(req.user?.email).slice(0, 160) }
    const now = new Date()
    await ensureCustomerIndexes(db)
    const lead = norm(info.leadId) ? await db.collection('leads').findOne({ id: norm(info.leadId) }, { projection: { _id: 0 } }) : null
    if (norm(info.leadId) && !lead) return res.status(400).json({ success: false, error: 'The linked lead no longer exists.' })
    let customer = lead ? (await upsertCustomerFromLead(db, lead, { actor, reason: 'Plot booked' }))?.customer : null
    if (!customer) {
      const dup = await findDuplicate(db, { phone, email })
      if (dup) customer = await db.collection('customers').findOne({ id: dup.id }, { projection: { _id: 0 } })
    }
    if (!customer) {
      customer = {
        id: `cust-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`,
        name: buyerName, phone, email, address: '', city: '', notes: '', tags: [], status: 'active',
        ...(phoneKey(phone) ? { phoneKey: phoneKey(phone) } : {}),
        emailKey: emailKey(email),
        source: 'Plot booking', isDirectCustomer: true, referral: null, dealValue: null, assignedAgent: null,
        leadIds: [], primaryLeadId: null, interests: [], activityCount: 0, totalPaid: 0, paymentsCount: 0,
        lastActivityAt: now, convertedAt: now, createdBy: actor, createdAt: now, updatedAt: now,
      }
      await db.collection('customers').insertOne({ ...customer })
      await logCustomerActivity(db, customer.id, { type: 'profile', title: 'Customer profile created from a plot booking', source: 'auto' }, actor)
    }

    // The advance is validated before anything about the booking is saved
    let prepared = null
    if (advance) {
      const pr = await preparePayment(db, { amount: advance, paidOn: adv.paidOn, mode: adv.mode, referenceNo: adv.referenceNo, status: adv.status, note: adv.note, paymentFor: adv.paymentFor || 'Booking advance', ...link })
      if (pr.error) return res.status(400).json({ success: false, error: pr.error })
      prepared = { ...pr.payment, ...(lead ? { leadId: lead.id } : {}), ...(requestId ? { clientRequestId: requestId } : {}) }
    }

    const existing = (await db.collection(BOOKINGS).find({ propertyId: link.propertyId }, { projection: { _id: 0 } }).toArray()).find((d) => matchPlot([{ uid: link.plotUid, plotNo: link.plotNo, phase: link.phase }], d))
    const filter = existing ? { propertyId: existing.propertyId, plotNo: existing.plotNo, phase: existing.phase ?? null } : { propertyId: link.propertyId, ...(link.plotUid ? { plotUid: link.plotUid } : { plotNo: link.plotNo, phase: link.phase || null }) }
    const booking = {
      buyerName, phone, email,
      bookedOn: norm(info.bookedOn) || existing?.booking?.bookedOn || now.toISOString().slice(0, 10),
      totalPrice: String(total),
      notes: norm(info.notes).slice(0, 2000) || existing?.booking?.notes || '',
      ...(lead ? { leadId: lead.id } : {}),
      customerId: customer.id,
    }
    await db.collection(BOOKINGS).updateOne(
      filter,
      { $set: { ...filter, plotUid: link.plotUid, plotNo: link.plotNo, phase: link.phase || null, propertyName: link.property, booking, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true },
    )
    await db.collection(COLLECTION).insertOne({
      id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      propertyId: link.propertyId, propertyName: link.property, phase: link.phase || null, plotUid: link.plotUid, plotNo: link.plotNo,
      type: 'booking',
      title: existing?.booking?.buyerName ? 'Booking details updated' : `Booked by ${buyerName}`,
      note: `Total plot amount ₹${total.toLocaleString('en-IN')}`,
      customerId: customer.id, customerName: buyerName, leadId: lead?.id || null,
      changes: [], actor, createdAt: now,
    })
    await markPlotBooked(db, link)

    if (!(customer.interests || []).some((i) => i.propertyId === link.propertyId && String(i.plotNo || '') === String(link.plotNo))) {
      await db.collection('customers').updateOne({ id: customer.id }, { $push: { interests: { propertyId: link.propertyId, property: link.property, plotNo: link.plotNo, plotUid: link.plotUid, phase: link.phase, assignedAt: now } } })
    }
    await logCustomerActivity(db, customer.id, { type: 'property', title: `Booked Plot ${link.plotNo}, ${link.property}`, details: `Total ₹${total.toLocaleString('en-IN')}`, propertyId: link.propertyId, property: link.property, source: 'auto' }, actor)

    let payment = null
    if (prepared) {
      payment = await storePayment(db, customer, prepared, actor, now)
      if (lead) {
        await db.collection('leads').updateOne(
          { id: lead.id },
          { $push: { payments: payment, activity: { $each: [{ id: `act-${Date.now()}`, text: `Booking advance of ${payment.amountFormatted} for Plot ${link.plotNo}`, time: 'Just now', createdAt: now }], $position: 0 } }, $set: { advanceReceived: payment.amountFormatted, unit: `Plot ${link.plotNo}`, updatedAt: now } },
        )
      }
      await syncCustomerPaymentTotals(db, customer)
    }
    const after = await plotLedger(db, link.propertyId)
    return res.status(201).json({ success: true, booking, customerId: customer.id, payment, plot: matchPlot(after.plots, link) })
  } catch (err) {
    console.error('Plot booking error:', err.message)
    return res.status(500).json({ success: false, error: 'Could not book the plot. Please try again.' })
  }
})

/**
 * POST /api/plot-activity
 * Record a payment or note against one plot.
 */
router.post('/', async (req, res) => {
  try {
    const { propertyId, propertyName, phase, plotUid, plotNo, type = 'note', title, amount, mode, referenceNo, paidOn, note, actor, documentIds, clientRequestId, status, leadId, customerId } = req.body || {}

    if (!propertyId || !norm(plotNo)) {
      return res.status(400).json({ success: false, error: 'propertyId and plotNo are required' })
    }
    if (!ACTIVITY_TYPES.has(type) || !['payment', 'note'].includes(type)) {
      return res.status(400).json({ success: false, error: 'Only payment and note entries can be added manually' })
    }

    const requestId = norm(clientRequestId).slice(0, 80)
    if (requestId) {
      const db0 = await getDb()
      const existing = await db0.collection(COLLECTION).findOne({ clientRequestId: requestId }, { projection: { _id: 0 } })
      if (existing) return res.json({ success: true, activity: existing, duplicate: true })
    }

    const record = {
      id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ...(requestId ? { clientRequestId: requestId } : {}),
      propertyId,
      propertyName: norm(propertyName),
      phase: phase || null,
      plotUid: plotUid || null,
      plotNo: norm(plotNo),
      type,
      changes: [],
      actor: sanitizeActor(actor),
      createdAt: new Date(),
    }

    if (type === 'payment') {
      const num = Number(amount)
      if (!Number.isFinite(num) || num <= 0) {
        return res.status(400).json({ success: false, error: 'A valid payment amount is required' })
      }
      record.amount = num
      record.mode = norm(mode) || 'Bank transfer'
      record.referenceNo = norm(referenceNo)
      record.paidOn = norm(paidOn) || new Date().toISOString().slice(0, 10)
      record.note = norm(note).slice(0, 500)
      record.title = norm(title) || `Payment of ₹${num.toLocaleString('en-IN')} received`
      // Only "Received" money counts towards the balance
      record.status = PAYMENT_STATUS.includes(status) ? status : 'Received'
      // Every payment belongs to a customer, a project and a plot
      const db1 = await getDb()
      if (norm(leadId)) {
        const lead = await db1.collection('leads').findOne({ id: norm(leadId) }, { projection: { _id: 0, id: 1, name: 1, customerId: 1 } })
        if (!lead) return res.status(400).json({ success: false, error: 'The linked customer no longer exists' })
        record.leadId = lead.id
        record.customerId = lead.customerId || null
        record.customerName = lead.name
      } else if (norm(customerId)) {
        const cust = await db1.collection('customers').findOne({ id: norm(customerId) }, { projection: { _id: 0, id: 1, name: 1 } })
        if (!cust) return res.status(400).json({ success: false, error: 'The linked customer no longer exists' })
        record.customerId = cust.id
        record.customerName = cust.name
      } else {
        return res.status(400).json({ success: false, error: 'Choose the customer this payment is from.' })
      }
      const pl = await resolvePlotLink(db1, { propertyId, plotUid, plotNo, phase })
      if (pl.error) return res.status(400).json({ success: false, error: pl.error })
      record.propertyName = pl.link.property || record.propertyName
      const over = await overpayProblem(db1, pl.link, { amount: record.amount, status: record.status })
      if (over) return res.status(400).json({ success: false, error: over })
      // Plot documents chosen to go with this payment (ids from plot_documents)
      if (Array.isArray(documentIds)) {
        const ids = documentIds.map((d) => norm(d).slice(0, 60)).filter(Boolean).slice(0, 20)
        if (ids.length) record.documentIds = ids
      }
    } else {
      const text = norm(note || title).slice(0, 1000)
      if (!text) return res.status(400).json({ success: false, error: 'Note text is required' })
      record.note = text
      record.title = 'Note added'
    }

    const db = await getDb()
    await db.collection(COLLECTION).insertOne(record)
    const { _id, ...clean } = record
    return res.status(201).json({ success: true, activity: clean })
  } catch (err) {
    console.error('Error recording plot activity:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * PATCH /api/plot-activity/:id
 * Correct a payment or note entered on a plot (history entries made by the system can't be edited).
 */
router.patch('/:id', async (req, res) => {
  try {
    const db = await getDb()
    const entry = await db.collection(COLLECTION).findOne({ id: req.params.id })
    if (!entry || !['payment', 'note'].includes(entry.type) || entry.paymentId) {
      return res.status(404).json({ success: false, error: 'Only payments and notes added on the plot can be edited here' })
    }
    const b = req.body || {}
    const set = {}
    if (entry.type === 'payment') {
      if (b.amount !== undefined) {
        const n = Number(b.amount)
        if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ success: false, error: 'A valid payment amount is required' })
        set.amount = n
        set.title = `Payment of ₹${n.toLocaleString('en-IN')} received`
      }
      if (b.mode !== undefined) set.mode = norm(b.mode)
      if (b.referenceNo !== undefined) set.referenceNo = norm(b.referenceNo)
      if (b.paidOn !== undefined) set.paidOn = norm(b.paidOn)
      if (b.note !== undefined) set.note = norm(b.note).slice(0, 500)
      if (b.status !== undefined) {
        if (!PAYMENT_STATUS.includes(b.status)) return res.status(400).json({ success: false, error: 'Choose Received, Pending clearance or Failed' })
        set.status = b.status
      }
    } else {
      const t = norm(b.note).slice(0, 1000)
      if (!t) return res.status(400).json({ success: false, error: 'The note cannot be empty' })
      set.note = t
    }
    await db.collection(COLLECTION).updateOne({ id: entry.id }, { $set: { ...set, editedAt: new Date(), editedBy: sanitizeActor(b.actor) } })
    const fresh = await db.collection(COLLECTION).findOne({ id: entry.id }, { projection: { _id: 0 } })
    return res.json({ success: true, activity: fresh })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
})

/** DELETE /api/plot-activity/:id - remove a payment or note entered on a plot (recorded in the history). */
router.delete('/:id', async (req, res) => {
  try {
    const db = await getDb()
    const entry = await db.collection(COLLECTION).findOne({ id: req.params.id })
    if (!entry || !['payment', 'note'].includes(entry.type) || entry.paymentId) {
      return res.status(404).json({ success: false, error: 'Only payments and notes added on the plot can be deleted here' })
    }
    await db.collection(COLLECTION).deleteOne({ id: entry.id })
    await db.collection(COLLECTION).insertOne({
      id: `pa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      propertyId: entry.propertyId,
      propertyName: entry.propertyName,
      phase: entry.phase || null,
      plotUid: entry.plotUid || null,
      plotNo: entry.plotNo,
      type: 'update',
      title: entry.type === 'payment' ? `Payment of ₹${Number(entry.amount).toLocaleString('en-IN')} deleted` : 'Note deleted',
      changes: [],
      actor: sanitizeActor(req.body?.actor),
      createdAt: new Date(),
    })
    return res.json({ success: true })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
})

export default router
