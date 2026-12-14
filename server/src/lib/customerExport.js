import ExcelJS from 'exceljs'
import { today, round2, commissionAmount } from './land.js'
import { PARTIES, BOOKINGS, parseRupees } from './brokers.js'
import { addSheet } from './landExport.js'
import { addStatementSheet } from './statementSheet.js'
import { plotStatusOf, plotPricing } from './plotMoney.js'
import { countsAsReceived, plotsOfListing } from './paymentLinks.js'
import { phoneKey } from './customers.js'
import { customerTimelineRows, leadLogRows, plotHistoryRows, brokerLogRows, visitRows, paymentRecordRows, sortHistory, commissionPaymentsFor } from './history.js'

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const STAGES = { new: 'New', contacted: 'Contacted', followup: 'Follow-up', sitevisit: 'Site visit', sitevisitdone: 'Visit done', negotiation: 'Negotiation', won: 'Won', lost: 'Lost' }
const ACTIVITY = { call: 'Call', followup: 'Follow-up', meeting: 'Meeting', visit: 'Site visit', status: 'Status change', payment: 'Payment', property: 'Property', note: 'Note', whatsapp: 'WhatsApp', email: 'Email', document: 'Document', profile: 'Profile', other: 'Other' }
const commissionText = (c) => (!c ? '' : c.type === 'percent' ? `${c.value}%` : `₹${Number(c.value || 0).toLocaleString('en-IN')} fixed`)
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 50)
let canonId = (x) => x
const keyOf = (propertyId, plotNo) => `${canonId(propertyId) || ''}#${String(plotNo ?? '').toLowerCase()}`
const actorName = (a) => (a && typeof a === 'object' ? a.name || '' : a || '')

/**
 * Excel export of customers: everything the CRM holds about them, one workbook.
 *   scope: { ids?: [customerId…] }  → exactly those customers (one or several)
 *          { q, status }            → the list as filtered on the Customers page
 * Sheets: Summary, Profile, Plots & projects, Payments, Site visits, Activity log,
 * Documents, Sharing history, Leads. Every row names its customer, project and plot.
 */
export async function buildCustomerWorkbook(db, { ids = [], q = '', status = 'all', by = 'CRM user' } = {}) {
  const filter = {}
  if (ids.length) filter.id = { $in: ids }
  else {
    if (status === 'active') filter.status = { $ne: 'archived' }
    else if (status === 'archived') filter.status = 'archived'
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i')
      filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { city: rx }, { 'interests.property': rx }]
    }
  }

  const customers = await db.collection('customers').find(filter, { projection: { _id: 0 } }).sort({ name: 1 }).toArray()
  const cids = customers.map((c) => c.id)
  const leadIds = [...new Set(customers.flatMap((c) => c.leadIds || []))]
  const phones = new Set(customers.map((c) => phoneKey(c.phone)).filter(Boolean))

  const [leads, payments, activity, visits, bookingDocs, plotLog, generated, shares, brokers, listings] = await Promise.all([
    db.collection('leads').find({ id: { $in: leadIds } }, { projection: { _id: 0, payments: 0, upcomingFollowUps: 0 } }).toArray(),
    db.collection('payments').find({ $or: [{ customerId: { $in: cids } }, { leadId: { $in: leadIds } }] }, { projection: { _id: 0 } }).sort({ paidOn: 1, createdAt: 1 }).toArray(),
    db.collection('customer_activity').find({ customerId: { $in: cids } }, { projection: { _id: 0 } }).sort({ occurredAt: -1, createdAt: -1 }).toArray(),
    db.collection('site_visits').find({}, { projection: { _id: 0 } }).sort({ visitDate: 1, createdAt: 1 }).toArray(),
    db.collection(BOOKINGS).find({}, { projection: { _id: 0 } }).toArray(),
    db.collection('plot_activity').find({ $or: [{ customerId: { $in: cids } }, { leadId: { $in: leadIds } }] }, { projection: { _id: 0 } }).toArray(),
    db.collection('customer_documents').find({}, { projection: { _id: 0, token: 0 } }).sort({ createdAt: 1 }).toArray(),
    db.collection('document_shares').find({}, { projection: { _id: 0 } }).sort({ createdAt: 1 }).toArray(),
    db.collection(PARTIES).find({ type: 'broker' }, { projection: { _id: 0, id: 1, name: 1, phone: 1, email: 1 } }).toArray(),
    db.collection('featured_plots').find({}, { projection: { _id: 0, id: 1, projectId: 1, name: 1, location: 1, plots: 1, layouts: 1, phases: 1 } }).toArray(),
  ])
  const propIds = new Set()
  for (const p of payments) if (p.propertyId) propIds.add(p.propertyId)
  for (const l of leads) if (l.propertyId) propIds.add(l.propertyId)
  for (const b of bookingDocs) if (b.propertyId) propIds.add(b.propertyId)
  const plotLogAll = propIds.size ? await db.collection('plot_activity').find({ propertyId: { $in: [...propIds] } }, { projection: { _id: 0 } }).toArray() : []
  const leadById = new Map(leads.map((l) => [l.id, l]))
  const brokerById = new Map(brokers.map((b) => [b.id, b]))
  const listingById = new Map()
  for (const l of listings) {
    if (l.id) listingById.set(l.id, l)
    if (l.projectId) listingById.set(l.projectId, l)
  }
  canonId = (id) => listingById.get(id)?.id || id
  const projectName = (id, fallback) => listingById.get(id)?.name || fallback || ''
  const canon = (id) => listingById.get(id)?.id || id || ''
  const brokerName = (id) => brokerById.get(id)?.name || ''
  const bookingKey = (b) => `booking:${b.propertyId}:${b.plotUid || `${b.phase || ''}#${b.plotNo}`}`
  const plotInfo = (propertyId, plotNo, plotUid) => {
    const l = listingById.get(propertyId)
    if (!l) return null
    return plotsOfListing(l).find((p) => (plotUid && p.uid === plotUid) || String(p.plotNo).toLowerCase() === String(plotNo).toLowerCase()) || null
  }

  const leadsOf = (c) => c.leadIds || []
  const ownsPayment = (c, p) => p.customerId === c.id || (p.leadId && leadsOf(c).includes(p.leadId))
  const ownsVisit = (c, v) => (v.leadId && leadsOf(c).includes(v.leadId)) || (phoneKey(c.phone) && phoneKey(v.leadPhone) === phoneKey(c.phone))
  const ownsBooking = (c, b) => (b.booking?.leadId && leadsOf(c).includes(b.booking.leadId)) || (phoneKey(c.phone) && phoneKey(b.booking?.phone) === phoneKey(c.phone))
  const ownsShare = (c, s) => s.recipient?.customerId === c.id || (s.recipient?.leadId && leadsOf(c).includes(s.recipient.leadId))
  const ownsDoc = (c, d) => d.snapshot?.customer?.leadId && leadsOf(c).includes(d.snapshot.customer.leadId)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'Crystal Estates CRM'
  wb.created = new Date()
  const scope = ids.length === 1 ? `Customer: ${customers[0]?.name || ''}` : ids.length ? `${customers.length} selected customers` : status === 'all' ? 'All customers' : status === 'active' ? 'Active customers' : 'Archived customers'
  const subtitle = (extra) => `Crystal Estates · ${scope}${!ids.length && q ? ` matching “${q}”` : ''} · Exported ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} by ${by}${extra ? ` · ${extra}` : ''}`
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

  const rows = { plots: [], payments: [], visits: [], activity: [], docs: [], shares: [], leads: [], summary: [], profile: [], brokers: [], commissions: [], statement: [] }

  for (const c of customers) {
    const pays = payments.filter((p) => ownsPayment(c, p))
    const received = round2(pays.filter(countsAsReceived).reduce((s, p) => s + (Number(p.amount) || 0), 0))
    const awaiting = round2(pays.filter((p) => p.status === 'Pending clearance').reduce((s, p) => s + (Number(p.amount) || 0), 0))
    const ownLeads = leadsOf(c).map((id) => leadById.get(id)).filter(Boolean)
    const leadDeals = ownLeads.filter((l) => l.dealValue != null)
    const deal = c.dealValue != null ? Number(c.dealValue) : leadDeals.length ? leadDeals.reduce((s, l) => s + Number(l.dealValue), 0) : null
    const brokerId = c.referral?.brokerId || ownLeads.map((l) => l.referral?.brokerId).find(Boolean)
    const broker = brokerId ? brokerById.get(brokerId) : null
    const commission = commissionText(c.referral?.commission || ownLeads.map((l) => l.referral?.commission).find(Boolean))

    // Plots and projects linked to this customer from every record that names one
    const plotMap = new Map()
    const touch = (propertyId, plotNo, plotUid, phase, propertyName, from) => {
      if (!propertyId && !propertyName) return null
      const k = plotNo ? keyOf(propertyId, plotNo) : `${propertyId || propertyName}#`
      if (!plotMap.has(k)) plotMap.set(k, { propertyId, propertyName, plotNo: plotNo ? String(plotNo) : '', plotUid, phase, from: new Set(), booking: null })
      const e = plotMap.get(k)
      e.from.add(from)
      return e
    }
    for (const p of pays) if (p.propertyId || p.property) touch(p.propertyId, p.plotNo, p.plotUid, p.phase, p.property, 'Payment')
    for (const b of bookingDocs.filter((x) => ownsBooking(c, x))) {
      const e = touch(b.propertyId, b.plotNo, b.plotUid, b.phase, b.propertyName, 'Booking')
      if (e) e.booking = b.booking
    }
    for (const a of plotLog.filter((x) => x.customerId === c.id || (x.leadId && leadsOf(c).includes(x.leadId)))) touch(a.propertyId, a.plotNo, a.plotUid, a.phase, a.propertyName, 'Plot activity')
    for (const l of ownLeads) {
      if (!l.propertyId && (!l.property || /general enquiry/i.test(l.property))) continue
      const m = String(l.unit || '').match(/plot\s*#?\s*([0-9A-Za-z()/-]+)/i)
      touch(l.propertyId, m?.[1], null, null, l.property, 'Lead')
    }
    const plotLines = []
    for (const e of plotMap.values()) {
      const info = e.plotNo ? plotInfo(e.propertyId, e.plotNo, e.plotUid) : null
      const pricing = info ? plotPricing(info) : { areaSqFt: null, pricePerSqFt: null, calculatedTotal: null }
      const onPlot = pays.filter((p) => e.plotNo && keyOf(p.propertyId, p.plotNo) === keyOf(e.propertyId, e.plotNo))
      const got = round2(onPlot.filter(countsAsReceived).reduce((s, p) => s + (Number(p.amount) || 0), 0))
      const agreed = parseRupees(e.booking?.totalPrice)
      const line = {
        customer: c.name,
        phone: c.phone,
        project: projectName(e.propertyId, e.propertyName),
        location: listingById.get(e.propertyId)?.location || '',
        plot: e.plotNo ? `Plot ${e.plotNo}` : 'Interested in project',
        phase: e.phase || info?.phase || '',
        plotStatus: info?.status || '',
        area: info?.area || '',
        areaSqFt: pricing.areaSqFt ?? null,
        facing: info?.facing || '',
        pricePerSqFt: pricing.pricePerSqFt ?? null,
        calculatedTotal: pricing.calculatedTotal ?? null,
        listPrice: pricing.calculatedTotal ?? parseRupees(info?.price),
        booking: e.booking ? `Booked by ${e.booking.buyerName}` : e.plotNo ? 'No booking recorded' : '',
        bookedOn: e.booking?.bookedOn || '',
        agreed: agreed ?? null,
        received: e.plotNo ? got : null,
        pending: e.plotNo && agreed != null ? round2(Math.max(agreed - got, 0)) : null,
        linkedFrom: [...e.from].join(', '),
      }
      plotLines.push(line)
      rows.plots.push(line)
    }

    // One block per plot for the payment statement (customers without a plot still get a line)
    {
      const onPlots = [...plotMap.values()].filter((e) => e.plotNo)
      const covered = new Set()
      const block = (e, mine) => {
        const info = e ? plotInfo(e.propertyId, e.plotNo, e.plotUid) : null
        const pricing = info ? plotPricing(info) : { areaSqFt: null, pricePerSqFt: null, calculatedTotal: null }
        const paid = round2(mine.filter(countsAsReceived).reduce((t, x) => t + (Number(x.amount) || 0), 0))
        const onlyDeal = onPlots.length <= 1 ? deal : null
        const total = parseRupees(e?.booking?.totalPrice) || (e ? onlyDeal || pricing.calculatedTotal || parseRupees(info?.price) : onlyDeal) || null
        const area = pricing.areaSqFt ?? (parseFloat(String(info?.area || '').replace(/,/g, '')) || null)
        rows.statement.push({
          name: c.name,
          phone: c.phone,
          project: e ? projectName(e.propertyId, e.propertyName) : [...new Set([...plotMap.values()].map((x) => projectName(x.propertyId, x.propertyName)).filter(Boolean))].join(', '),
          plot: e ? e.plotNo : '—',
          rate: pricing.pricePerSqFt ?? (total && area ? round2(total / area) : null),
          area,
          total,
          status: e ? plotStatusOf({ rawStatus: info?.status, buyer: e.booking?.buyerName, total, paid }) : paid > 0 ? (total && paid >= total ? 'Fully Paid' : 'Partially Paid') : 'No plot yet',
          paid,
          balance: total != null ? round2(Math.max(total - paid, 0)) : null,
          payments: mine.map((x) => ({ amount: Number(x.amount) || 0, paidOn: x.paidOn || x.createdAt, status: x.status || 'Received' })),
        })
      }
      for (const e of onPlots) {
        const mine = pays.filter((x) => x.plotNo && keyOf(x.propertyId, x.plotNo) === keyOf(e.propertyId, e.plotNo))
        mine.forEach((x) => covered.add(x.id))
        block(e, mine)
      }
      const loose = pays.filter((x) => !covered.has(x.id))
      if (loose.length || !onPlots.length) block(null, loose)
    }

    for (const p of pays) {
      rows.payments.push({
        customer: c.name,
        phone: c.phone,
        project: projectName(p.propertyId, p.property),
        plot: p.plotNo ? `Plot ${p.plotNo}${p.phase ? ` · ${p.phase}` : ''}` : 'No plot linked',
        date: p.paidOn || p.createdAt,
        paymentFor: p.paymentFor,
        mode: p.mode,
        reference: p.referenceNo,
        status: p.status || 'Received',
        amount: Number(p.amount) || 0,
        note: p.note,
        documents: (p.documentIds || []).length || null,
        recordedBy: actorName(p.createdBy),
        recordedOn: p.createdAt,
      })
    }

    const myVisits = visits.filter((v) => ownsVisit(c, v))
    for (const v of myVisits) {
      const lead = leadById.get(v.leadId)
      rows.visits.push({
        customer: c.name,
        phone: v.leadPhone || c.phone,
        date: v.visitDate,
        time: v.visitTime,
        project: projectName(v.propertyId, v.property),
        plot: lead?.unit && lead.unit !== 'Not allotted' ? lead.unit : '',
        status: v.status || 'Scheduled',
        agent: v.assignedAgent?.name || v.assignedAgent || '',
        cab: v.cabPickup ? 'Yes' : 'No',
        source: v.source || '',
        notes: v.notes,
        created: v.createdAt,
      })
    }

    const myActivity = activity.filter((a) => a.customerId === c.id)
    const myBookings = bookingDocs.filter((x) => ownsBooking(c, x))
    const ownerKeys = [`customer:${c.id}`, ...leadsOf(c).map((id) => `lead:${id}`), ...myBookings.map(bookingKey)]
    const hist = [
      ...customerTimelineRows(myActivity, { customerName: () => c.name, projectName }),
      ...ownLeads.flatMap((l) => leadLogRows(l, { customer: c.name })),
      ...visitRows(myVisits, { projectName }),
      ...(await brokerLogRows(db, { leadIds: leadsOf(c), customerIds: [c.id], ownerKeys, brokerName })).map((r) => ({ ...r, customer: r.customer || c.name })),
    ]
    // the history of every plot this customer is linked to (status changes, bookings, payments, documents sent)
    for (const e of plotMap.values()) {
      if (!e.plotNo) continue
      const onPlot = plotLogAll.filter((x) => keyOf(x.propertyId, x.plotNo) === keyOf(e.propertyId, e.plotNo))
      hist.push(...plotHistoryRows(onPlot, { projectName }))
    }
    const logged = new Set(hist.map((r) => r.paymentId).filter(Boolean))
    hist.push(...paymentRecordRows(pays, { loggedIds: logged, projectName }))
    const sortedHist = sortHistory(hist)
    const histCount = sortedHist.length
    for (const r of sortedHist) {
      rows.activity.push({
        customer: c.name,
        when: r.when,
        source: r.source,
        type: r.type,
        title: r.title,
        details: r.details,
        project: r.project,
        plot: r.plot,
        amount: r.amount,
        status: r.status,
        broker: r.broker,
        by: r.by,
      })
    }

    // Brokers on this customer's deals, with the commission payable, paid and pending
    const owners = []
    if (c.referral?.brokerId) owners.push({ key: `customer:${c.id}`, kind: 'Customer', ref: c.referral, deal, where: '' })
    for (const l of ownLeads) if (l.referral?.brokerId) owners.push({ key: `lead:${l.id}`, kind: 'Lead', ref: l.referral, deal: l.dealValue != null ? Number(l.dealValue) : null, where: [l.property, l.unit].filter((v) => v && v !== 'Not allotted' && !/general enquiry/i.test(v)).join(' · ') })
    for (const bk of myBookings) if (bk.referral?.brokerId) owners.push({ key: bookingKey(bk), kind: 'Plot booking', ref: bk.referral, deal: parseRupees(bk.booking?.totalPrice), where: `${projectName(bk.propertyId, bk.propertyName)} · Plot ${bk.plotNo}` })
    const commissionPays = await commissionPaymentsFor(db, { leadIds: leadsOf(c), customerIds: [c.id], ownerKeys })
    for (const o of owners) {
      const br = brokerById.get(o.ref.brokerId)
      const payable = o.ref.commission ? commissionAmount(o.ref.commission, o.deal) : 0
      const paidTo = commissionPays.filter((x) => x.ownerKey === o.key)
      const paid = round2(paidTo.reduce((t, x) => t + (Number(x.amount) || 0), 0))
      rows.brokers.push({
        customer: c.name,
        broker: br?.name || o.ref.brokerId,
        phone: br?.phone || '',
        email: br?.email || '',
        appliesTo: o.kind,
        where: o.where,
        terms: commissionText(o.ref.commission),
        deal: o.deal,
        payable,
        paid,
        pending: round2(Math.max(payable - paid, 0)),
        status: !(payable > 0) ? 'Not set' : paid <= 0 ? 'Pending' : paid >= payable ? 'Paid' : 'Part paid',
        assigned: o.ref.assignedAt,
      })
    }
    for (const x of commissionPays) {
      const br = brokerById.get(x.brokerId)
      rows.commissions.push({
        customer: c.name,
        broker: br?.name || x.brokerId,
        for: x.refs?.label || '',
        date: x.date || x.createdAt,
        amount: Number(x.amount) || 0,
        mode: x.mode,
        reference: x.referenceNo,
        note: x.note,
        by: actorName(x.by),
        recorded: x.createdAt,
      })
    }

    const myDocs = generated.filter((d) => ownsDoc(c, d))
    for (const d of myDocs) {
      rows.docs.push({
        customer: c.name,
        number: d.number,
        type: d.type,
        title: d.title,
        project: projectName(d.propertyId, d.snapshot?.project?.name),
        plot: d.plotNo ? `Plot ${d.plotNo}` : '',
        file: d.file?.name || '',
        sharedVia: (d.shares || []).map((s) => s.channel).join(', '),
        created: d.createdAt,
        by: actorName(d.createdBy),
      })
    }
    const myShares = shares.filter((s) => ownsShare(c, s))
    for (const s of myShares) {
      rows.shares.push({
        customer: c.name,
        when: s.sentAt || s.createdAt,
        documents: (s.documents || []).map((d) => d.label).join(', '),
        files: (s.documents || []).map((d) => d.name).join(', '),
        channel: s.channel === 'email' ? 'Email' : 'WhatsApp',
        to: s.to,
        status: s.status === 'sent' ? 'Sent' : 'Failed',
        project: projectName(s.propertyId, s.propertyName),
        plot: s.plotNo ? `Plot ${s.plotNo}` : '',
        payment: s.payment ? `${s.payment.paymentFor} ₹${Number(s.payment.amount || 0).toLocaleString('en-IN')}` : '',
        by: actorName(s.by),
        error: s.error,
        note: s.note,
      })
    }

    for (const l of ownLeads) {
      rows.leads.push({
        customer: c.name,
        project: l.property && !/general enquiry/i.test(l.property) ? l.property : '',
        unit: l.unit && l.unit !== 'Not allotted' ? l.unit : '',
        stage: STAGES[l.stage] || l.stage,
        source: l.source,
        agent: l.assignedAgent?.name || l.assignedAgent || '',
        broker: brokerById.get(l.referral?.brokerId)?.name || '',
        deal: l.dealValue,
        advance: l.advanceReceived,
        created: l.createdAt,
        updated: l.updatedAt,
        notes: l.notes,
      })
    }

    const lastPay = pays.filter(countsAsReceived).map((p) => p.paidOn).filter(Boolean).sort().pop()
    rows.summary.push({
      name: c.name,
      status: c.status === 'archived' ? 'Archived' : 'Active',
      source: c.source,
      broker: broker ? broker.name : 'Direct',
      commission,
      projects: [...new Set(plotLines.map((l) => l.project).filter(Boolean))].length,
      plots: plotLines.filter((l) => l.plotNo !== '' && l.plot.startsWith('Plot')).length,
      leads: ownLeads.length,
      visits: myVisits.length,
      paymentsCount: pays.length,
      docs: myDocs.length,
      shares: myShares.length,
      activities: histCount,
      deal,
      received,
      awaiting,
      pending: deal != null ? round2(Math.max(deal - received, 0)) : null,
      lastPayment: lastPay || null,
      lastActivity: c.lastActivityAt,
    })
    rows.profile.push({
      name: c.name,
      phone: c.phone,
      email: c.email,
      city: c.city,
      address: c.address,
      status: c.status === 'archived' ? 'Archived' : 'Active',
      source: c.source,
      broker: broker ? `${broker.name}${broker.phone ? ` (${broker.phone})` : ''}` : 'Direct customer',
      commission,
      tags: (c.tags || []).join(', '),
      interests: (c.interests || []).map((i) => i.property).filter(Boolean).join(', '),
      since: c.convertedAt || c.createdAt,
      createdBy: actorName(c.createdBy),
      updated: c.updatedAt,
      notes: c.notes,
    })
  }

  const dated = (header, key, type = 'date') => ({ header, key, type })
  addStatementSheet(wb, { entries: rows.statement, subtitle: subtitle(count(customers.length, 'customer')) })

  addSheet(wb, {
    name: 'Summary',
    title: 'Customer summary',
    subtitle: subtitle(count(customers.length, 'customer')),
    columns: [
      { header: 'Customer', key: 'name', width: 26 },
      { header: 'Status', key: 'status', width: 11 },
      { header: 'Source', key: 'source', width: 16 },
      { header: 'Broker', key: 'broker', width: 22 },
      { header: 'Commission', key: 'commission', width: 16 },
      { header: 'Projects', key: 'projects', type: 'int', total: true },
      { header: 'Plots', key: 'plots', type: 'int', total: true },
      { header: 'Leads', key: 'leads', type: 'int', total: true },
      { header: 'Site visits', key: 'visits', type: 'int', total: true },
      { header: 'Payments', key: 'paymentsCount', type: 'int', total: true },
      { header: 'Documents', key: 'docs', type: 'int', total: true },
      { header: 'Times shared', key: 'shares', type: 'int', total: true },
      { header: 'Activity entries', key: 'activities', type: 'int', total: true },
      { header: 'Agreed price (₹)', key: 'deal', type: 'money', total: true },
      { header: 'Received (₹)', key: 'received', type: 'money', total: true },
      { header: 'Awaiting clearance (₹)', key: 'awaiting', type: 'money', total: true },
      { header: 'Pending (₹)', key: 'pending', type: 'money', total: true },
      dated('Last payment', 'lastPayment'),
      dated('Last activity', 'lastActivity'),
    ],
    rows: rows.summary,
  })

  addSheet(wb, {
    name: 'Profile',
    title: 'Customer profile and contact details',
    subtitle: subtitle(count(rows.profile.length, 'customer')),
    columns: [
      { header: 'Customer', key: 'name', width: 26 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'City', key: 'city', width: 16 },
      { header: 'Address', key: 'address', width: 32, wrap: true },
      { header: 'Status', key: 'status', width: 11 },
      { header: 'Source', key: 'source', width: 16 },
      { header: 'Broker', key: 'broker', width: 28 },
      { header: 'Commission', key: 'commission', width: 16 },
      { header: 'Tags', key: 'tags', width: 20 },
      { header: 'Interested in', key: 'interests', width: 28, wrap: true },
      dated('Customer since', 'since'),
      { header: 'Added by', key: 'createdBy', width: 18 },
      dated('Last updated', 'updated'),
      { header: 'Notes', key: 'notes', width: 44, wrap: true },
    ],
    rows: rows.profile,
  })

  addSheet(wb, {
    name: 'Plots & projects',
    title: 'Projects and plots',
    subtitle: subtitle(count(rows.plots.length, 'project / plot link')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Project', key: 'project', width: 26 },
      { header: 'Location', key: 'location', width: 22 },
      { header: 'Plot', key: 'plot', width: 18 },
      { header: 'Phase', key: 'phase', width: 12 },
      { header: 'Plot status', key: 'plotStatus', width: 13 },
      { header: 'Area', key: 'area', width: 14 },
      { header: 'Total area (sq.ft)', key: 'areaSqFt', type: 'num', width: 16 },
      { header: 'Facing', key: 'facing', width: 11 },
      { header: 'Price / sq.ft (₹)', key: 'pricePerSqFt', type: 'money' },
      { header: 'Total plot amount (₹)', key: 'calculatedTotal', type: 'money', total: true },
      { header: 'List price (₹)', key: 'listPrice', type: 'money' },
      { header: 'Booking', key: 'booking', width: 26 },
      dated('Booked on', 'bookedOn'),
      { header: 'Agreed price (₹)', key: 'agreed', type: 'money', total: true },
      { header: 'Received (₹)', key: 'received', type: 'money', total: true },
      { header: 'Pending (₹)', key: 'pending', type: 'money', total: true },
      { header: 'Linked from', key: 'linkedFrom', width: 22 },
    ],
    rows: rows.plots,
  })

  addSheet(wb, {
    name: 'Payments',
    title: 'Payment records',
    subtitle: subtitle(count(rows.payments.length, 'payment')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Project', key: 'project', width: 26 },
      { header: 'Plot', key: 'plot', width: 16 },
      dated('Payment date', 'date'),
      { header: 'Payment for', key: 'paymentFor', width: 20 },
      { header: 'Method', key: 'mode', width: 22 },
      { header: 'Transaction / ref. no.', key: 'reference', width: 22 },
      { header: 'Status', key: 'status', width: 17 },
      { header: 'Amount (₹)', key: 'amount', type: 'money', total: true },
      { header: 'Notes', key: 'note', width: 34, wrap: true },
      { header: 'Documents sent with it', key: 'documents', type: 'int' },
      { header: 'Recorded by', key: 'recordedBy', width: 18 },
      dated('Recorded on', 'recordedOn', 'datetime'),
    ],
    rows: rows.payments,
  })

  addSheet(wb, {
    name: 'Site visits',
    title: 'Site visits',
    subtitle: subtitle(count(rows.visits.length, 'visit')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Phone', key: 'phone', width: 16 },
      dated('Visit date', 'date'),
      { header: 'Time', key: 'time', width: 12 },
      { header: 'Project', key: 'project', width: 26 },
      { header: 'Plot / unit', key: 'plot', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Assigned to', key: 'agent', width: 20 },
      { header: 'Cab pickup', key: 'cab', width: 11 },
      { header: 'Requested via', key: 'source', width: 16 },
      { header: 'Notes', key: 'notes', width: 36, wrap: true },
      dated('Booked on', 'created', 'datetime'),
    ],
    rows: rows.visits,
  })

  addSheet(wb, {
    name: 'Activity log',
    title: 'Complete activity and audit log',
    subtitle: subtitle(`${rows.activity.length} ${rows.activity.length === 1 ? 'entry' : 'entries'} from the customer timeline, lead log, plot history, broker log, visits and payments`),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      dated('Date & time', 'when', 'datetime'),
      { header: 'Source', key: 'source', width: 18 },
      { header: 'Type', key: 'type', width: 18 },
      { header: 'Activity', key: 'title', width: 46, wrap: true },
      { header: 'Details', key: 'details', width: 50, wrap: true },
      { header: 'Project', key: 'project', width: 24 },
      { header: 'Plot', key: 'plot', width: 14 },
      { header: 'Amount (₹)', key: 'amount', type: 'money' },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Broker', key: 'broker', width: 20 },
      { header: 'Done by', key: 'by', width: 18 },
    ],
    rows: rows.activity,
  })

  addSheet(wb, {
    name: 'Brokers',
    title: 'Brokers and commission',
    subtitle: subtitle(count(rows.brokers.length, 'broker link')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Broker', key: 'broker', width: 24 },
      { header: 'Broker phone', key: 'phone', width: 16 },
      { header: 'Broker email', key: 'email', width: 26 },
      { header: 'Applies to', key: 'appliesTo', width: 14 },
      { header: 'Project / plot', key: 'where', width: 30 },
      { header: 'Commission terms', key: 'terms', width: 18 },
      { header: 'Deal value (₹)', key: 'deal', type: 'money', total: true },
      { header: 'Commission payable (₹)', key: 'payable', type: 'money', total: true },
      { header: 'Commission paid (₹)', key: 'paid', type: 'money', total: true },
      { header: 'Commission pending (₹)', key: 'pending', type: 'money', total: true },
      { header: 'Status', key: 'status', width: 12 },
      dated('Assigned on', 'assigned'),
    ],
    rows: rows.brokers,
  })

  addSheet(wb, {
    name: 'Commission payments',
    title: 'Broker commission payments',
    subtitle: subtitle(count(rows.commissions.length, 'payment')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Broker', key: 'broker', width: 24 },
      { header: 'For', key: 'for', width: 28 },
      dated('Date', 'date'),
      { header: 'Amount (₹)', key: 'amount', type: 'money', total: true },
      { header: 'Method', key: 'mode', width: 18 },
      { header: 'Reference', key: 'reference', width: 20 },
      { header: 'Notes', key: 'note', width: 30, wrap: true },
      { header: 'Recorded by', key: 'by', width: 18 },
      dated('Recorded on', 'recorded', 'datetime'),
    ],
    rows: rows.commissions,
  })

  addSheet(wb, {
    name: 'Documents',
    title: 'Documents made for the customer',
    subtitle: subtitle(count(rows.docs.length, 'document')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Number', key: 'number', width: 14 },
      { header: 'Type', key: 'type', width: 22 },
      { header: 'Title', key: 'title', width: 28 },
      { header: 'Project', key: 'project', width: 24 },
      { header: 'Plot', key: 'plot', width: 12 },
      { header: 'Attached file', key: 'file', width: 24 },
      { header: 'Shared via', key: 'sharedVia', width: 18 },
      dated('Created', 'created', 'datetime'),
      { header: 'Created by', key: 'by', width: 18 },
    ],
    rows: rows.docs,
  })

  addSheet(wb, {
    name: 'Sharing history',
    title: 'Documents sent to the customer',
    subtitle: subtitle(count(rows.shares.length, 'send')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      dated('Date & time', 'when', 'datetime'),
      { header: 'Documents', key: 'documents', width: 30, wrap: true },
      { header: 'Files', key: 'files', width: 28, wrap: true },
      { header: 'Sent via', key: 'channel', width: 12 },
      { header: 'Sent to', key: 'to', width: 26 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Project', key: 'project', width: 24 },
      { header: 'Plot', key: 'plot', width: 12 },
      { header: 'With payment', key: 'payment', width: 26 },
      { header: 'Sent by', key: 'by', width: 18 },
      { header: 'Problem', key: 'error', width: 30, wrap: true },
      { header: 'Message', key: 'note', width: 30, wrap: true },
    ],
    rows: rows.shares,
  })

  addSheet(wb, {
    name: 'Leads',
    title: 'Linked leads',
    subtitle: subtitle(count(rows.leads.length, 'lead')),
    columns: [
      { header: 'Customer', key: 'customer', width: 24 },
      { header: 'Project', key: 'project', width: 26 },
      { header: 'Unit', key: 'unit', width: 14 },
      { header: 'Stage', key: 'stage', width: 16 },
      { header: 'Source', key: 'source', width: 16 },
      { header: 'Assigned to', key: 'agent', width: 20 },
      { header: 'Broker', key: 'broker', width: 22 },
      { header: 'Agreed price (₹)', key: 'deal', type: 'money', total: true },
      { header: 'Advance', key: 'advance', width: 14 },
      dated('Created', 'created'),
      dated('Updated', 'updated'),
      { header: 'Notes', key: 'notes', width: 36, wrap: true },
    ],
    rows: rows.leads,
  })

  const filename = ids.length === 1 ? `Customer-${safe(customers[0]?.name) || 'export'}-${today()}.xlsx` : ids.length ? `Customers-selected-${customers.length}-${today()}.xlsx` : `Customers-${today()}.xlsx`
  return { workbook: wb, filename, count: customers.length }
}
