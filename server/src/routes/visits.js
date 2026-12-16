import { cleanPhone, emailProblem, nameProblem, phoneProblem, textOf } from '../lib/validate.js'
import { Router } from 'express'
import { getDb } from '../config/db.js'
import { actorFromRequest } from '../lib/auth.js'
import { plotFor, logPlotEvent } from '../lib/plotLog.js'
import { CONTACTED_STAGES, STAGE_LABELS, logCustomerActivity, logForLead, safely, upsertCustomerFromLead } from '../lib/customers.js'

const router = Router()

function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'CE'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function formatVisitDateParts(dateStr, timeStr) {
  let d = new Date()
  const raw = String(dateStr || '').trim().toLowerCase()

  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, day] = dateStr.split('-').map(Number)
    d = new Date(y, m - 1, day)
  } else if (raw.includes('saturday')) {
    const curDay = d.getDay() // 0 is Sun, 6 is Sat
    const diff = (6 - curDay + 7) % 7 || 7
    d.setDate(d.getDate() + diff)
  } else if (raw.includes('sunday')) {
    const curDay = d.getDay()
    const diff = (7 - curDay) % 7 || 7
    d.setDate(d.getDate() + diff)
  } else if (raw.includes('weekday') || raw.includes('custom')) {
    d.setDate(d.getDate() + 1)
    if (d.getDay() === 0) d.setDate(d.getDate() + 1)
    if (d.getDay() === 6) d.setDate(d.getDate() + 2)
  } else if (raw.includes('tomorrow')) {
    d.setDate(d.getDate() + 1)
  } else {
    d.setDate(d.getDate() + 1)
  }

  const dateLabel = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const weekdayLabel = d.toLocaleDateString('en-US', { weekday: 'long' })

  let timeLabel = '11:00 am'
  if (timeStr) {
    const trimmed = String(timeStr).trim()
    if (/\b(am|pm)\b/i.test(trimmed)) {
      timeLabel = trimmed.replace(/^0/, '').toLowerCase()
    } else if (trimmed.includes(':')) {
      const [hStr, mStr] = trimmed.split(':')
      const h = parseInt(hStr, 10)
      const m = parseInt(mStr || '0', 10)
      const period = h >= 12 ? 'pm' : 'am'
      const displayH = h % 12 === 0 ? 12 : h % 12
      const displayM = String(m).padStart(2, '0')
      timeLabel = `${displayH}:${displayM} ${period}`
    }
  }

  const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`

  return { isoDate, dateLabel, weekdayLabel, timeLabel }
}

function parseFallbackDateParts(followUpStr = '') {
  const now = new Date()
  const lower = String(followUpStr || '').toLowerCase()
  const d = new Date(now)
  if (lower.includes('tomorrow')) {
    d.setDate(d.getDate() + 1)
  } else if (/\d{1,2}\s+[a-z]{3}/i.test(followUpStr)) {
    const match = followUpStr.match(/(\d{1,2})\s+([a-z]{3})/i)
    if (match) {
      const parsed = new Date(`${match[1]} ${match[2]} ${now.getFullYear()}`)
      if (!isNaN(parsed.getTime())) {
        return {
          isoDate: `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
            parsed.getDate()
          ).padStart(2, '0')}`,
          dateLabel: `${match[1]} ${match[2]}`,
          weekdayLabel: parsed.toLocaleDateString('en-US', { weekday: 'long' }),
          timeLabel: '11:00 am',
        }
      }
    }
  }
  return formatVisitDateParts(null, '11:00 AM')
}

/**
 * GET /api/visits
 * Returns all site visits from MongoDB, enriched with lead & property details
 */
router.get('/', async (req, res) => {
  try {
    const db = await getDb()
    const [rawVisits, leads, featuredPlots] = await Promise.all([
      db.collection('site_visits').find({}, { projection: { _id: 0 } }).sort({ visitDate: 1, createdAt: -1 }).toArray(),
      db.collection('leads').find({}, { projection: { _id: 0 } }).toArray(),
      db.collection('featured_plots').find({}, { projection: { _id: 0, id: 1, projectId: 1, name: 1, location: 1 } }).toArray(),
    ])

    const leadMap = new Map(leads.map((l) => [l.id, l]))
    const plotById = new Map()
    const plotByName = new Map()
    for (const p of featuredPlots) {
      if (p.id) plotById.set(p.id, p)
      if (p.projectId) plotById.set(p.projectId, p)
      if (p.name) plotByName.set(p.name.toLowerCase().trim(), p)
    }

    // Enrich stored visits with latest lead/plot details
    const visits = rawVisits.map((v) => {
      const lead = leadMap.get(v.leadId)
      const propName = v.property || lead?.property || 'Crystal Estates'
      const matchedPlot = (v.propertyId && plotById.get(v.propertyId)) || plotByName.get(propName.toLowerCase().trim())
      return {
        ...v,
        customerId: v.customerId || lead?.customerId || null,
        propertyId: v.propertyId || matchedPlot?.id || null,
        leadName: v.leadName || lead?.name || 'Lead',
        leadPhone: v.leadPhone || lead?.phone || '',
        leadEmail: v.leadEmail || lead?.email || '',
        leadInitials: v.leadInitials || getInitials(v.leadName || lead?.name),
        property: matchedPlot?.name || propName,
        location: v.location || matchedPlot?.location || 'Chennai',
        assignedAgent: v.assignedAgent || lead?.assignedAgent || {
          name: 'Crystal Admin',
          initials: 'CA',
          color: '#0B57D0',
        },
        lead: lead || null,
      }
    })

    // Sync any leads currently in "sitevisit" stage that have no visit record at all yet
    const anyVisitLeadIds = new Set(visits.map((v) => v.leadId))
    for (const lead of leads) {
      const stage = (lead.stage || '').toLowerCase().replace(/\s+/g, '')
      if (stage === 'sitevisit' && !anyVisitLeadIds.has(lead.id)) {
        const matchedPlot = (lead.propertyId && plotById.get(lead.propertyId)) || plotByName.get((lead.property || '').toLowerCase().trim())
        const parts = parseFallbackDateParts(lead.followUpDate)
        visits.push({
          id: `visit-lead-${lead.id}`,
          leadId: lead.id,
          customerId: lead.customerId || null,
          leadName: lead.name,
          leadPhone: lead.phone || '',
          leadEmail: lead.email || '',
          leadInitials: getInitials(lead.name),
          propertyId: matchedPlot?.id || lead.propertyId || null,
          property: matchedPlot?.name || lead.property || 'Crystal Estates',
          location: matchedPlot?.location || 'Chennai',
          visitDate: parts.isoDate,
          dateLabel: parts.dateLabel,
          weekdayLabel: parts.weekdayLabel,
          visitTime: parts.timeLabel,
          status: 'Confirmed',
          cabPickup: false,
          assignedAgent: lead.assignedAgent || {
            name: 'Crystal Admin',
            initials: 'CA',
            color: '#0B57D0',
          },
          notes: lead.notes || '',
          lead,
        })
      }
    }

    return res.json({
      success: true,
      total: visits.length,
      visits,
    })
  } catch (err) {
    console.error('Error fetching site visits:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * POST /api/visits
 * Schedule a new site visit (from CRM or Website) and sync lead stage/activity
 */
router.post('/', async (req, res) => {
  try {
    const {
      leadId,
      date,
      preferredDay,
      datePreference,
      time = '11:00 AM',
      status,
      cabPickup = false,
      location,
      propertyId,
      plotUid,
      plotNo,
      phase,
      property,
      project,
      interest,
      assignedAgent,
      notes = '',
      message = '',
      source = 'Website - Site Visit Request',
      moveToSiteVisit = true,
    } = req.body

    const db = await getDb()

    // 1. Resolve lead or create one automatically if website request
    let targetLead = null
    if (leadId) {
      targetLead = await db.collection('leads').findOne({ id: leadId }, { projection: { _id: 0 } })
    }

    const rawPhone = textOf(req.body.phone || req.body.leadPhone)
    const clientName = textOf(req.body.name || req.body.leadName || req.body.fullName)
    const clientEmail = textOf(req.body.email || req.body.leadEmail)
    // Details of a new person are checked; an existing lead keeps what is on record
    const bad = targetLead
      ? null
      : (clientName && nameProblem(clientName, 'customer name')) || phoneProblem(rawPhone) || emailProblem(clientEmail)
    if (bad) return res.status(400).json({ success: false, error: bad })
    const clientPhone = cleanPhone(rawPhone)
    const askedDate = textOf(date || preferredDay || datePreference)
    if (askedDate && !/\d|today|tomorrow|week|day/i.test(askedDate)) {
      return res.status(400).json({ success: false, error: 'Choose a valid visit date.' })
    }
    const propName = (property || project || interest || targetLead?.property || 'Crystal Estates').trim()
    const rawDate = date || preferredDay || datePreference || 'This Saturday'
    const customerNotes = (notes || message || '').trim()

    if (!targetLead) {
      // Look up existing lead by phone if available
      if (clientPhone) {
        targetLead = await db.collection('leads').findOne({ phone: { $in: [clientPhone, rawPhone] } }, { projection: { _id: 0 } })
      }

      if (!targetLead) {
        if (!clientName && !clientPhone) {
          return res.status(400).json({ success: false, error: 'Customer name or phone number is required' })
        }

        const newLeadId = `lead-${Date.now()}`
        let assigned = assignedAgent
        if (!assigned || !assigned.name) {
          const defaultUser = await db.collection('users').findOne({}, { projection: { name: 1, color: 1, initials: 1 } })
          assigned = defaultUser
            ? { name: defaultUser.name, initials: defaultUser.initials || 'CA', color: defaultUser.color || '#0B57D0' }
            : { name: 'Crystal Admin', initials: 'CA', color: '#0B57D0' }
        }

        const now = new Date()
        targetLead = {
          id: newLeadId,
          name: clientName || 'Website Lead',
          phone: clientPhone || '',
          email: clientEmail || '',
          property: propName,
          stage: 'sitevisit',
          source: source || 'Website - Site Visit Popup',
          budget: 0,
          budgetFormatted: 'TBD',
          assignedAgent: assigned,
          requirement: 'Site Visit',
          unit: 'Not allotted',
          followUpDate: rawDate,
          notes: customerNotes || `Requested site visit for ${propName} (${rawDate})`,
          upcomingFollowUps: [
            {
              id: `fu-${newLeadId}`,
              type: 'Site visit',
              title: `Site visit for ${propName} with ${clientName || 'customer'}`,
              when: rawDate,
              completed: false,
              createdAt: now,
            },
          ],
          activity: [
            {
              id: `act-${Date.now()}-new`,
              text: `Site visit requested via ${source} for ${propName}`,
              time: 'Just now',
              createdAt: now,
            },
          ],
          payments: [],
          createdAt: now,
          updatedAt: now,
        }

        await db.collection('leads').insertOne({ ...targetLead })
      }
    }

    // 2. Resolve plot/property from featured_plots (Properties DB)
    let matchedPlot = null
    if (propertyId) {
      matchedPlot = await db.collection('featured_plots').findOne(
        { $or: [{ id: String(propertyId) }, { projectId: String(propertyId) }] },
        { projection: { _id: 0, id: 1, name: 1, location: 1 } }
      )
    }
    if (!matchedPlot && propName) {
      matchedPlot = await db.collection('featured_plots').findOne(
        { name: { $regex: `^${propName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
        { projection: { _id: 0, id: 1, name: 1, location: 1 } }
      )
    }
    const resolvedPropName = matchedPlot?.name || propName
    const resolvedPropId = matchedPlot?.id || propertyId || targetLead?.propertyId || null
    const resolvedLocation = (location || matchedPlot?.location || 'Chennai').trim()

    // The plot the visit is about: the one chosen, else the plot on the lead
    const visitPlot = await plotFor(db, targetLead, { propertyId: resolvedPropId, plotUid, plotNo, phase })

    // 3. Date & time parts
    const { isoDate, dateLabel, weekdayLabel, timeLabel } = formatVisitDateParts(rawDate, time)

    // 4. Resolve agent
    const resolvedAgent = assignedAgent || targetLead?.assignedAgent || {
      name: 'Crystal Admin',
      initials: 'CA',
      color: '#0B57D0',
    }

    // 5. Initial status: Pending for website requests, Scheduled/Confirmed for CRM
    const initialStatus = status || (leadId ? 'Scheduled' : 'Pending')

    // 6. Create site visit record
    const newVisit = {
      id: `visit-${Date.now()}`,
      leadId: targetLead.id,
      customerId: targetLead.customerId || null,
      leadName: targetLead.name || clientName,
      leadPhone: targetLead.phone || clientPhone,
      leadEmail: targetLead.email || clientEmail,
      leadInitials: getInitials(targetLead.name || clientName),
      propertyId: visitPlot?.propertyId || resolvedPropId,
      property: visitPlot?.property || resolvedPropName,
      ...(visitPlot ? { plotUid: visitPlot.plotUid, plotNo: visitPlot.plotNo, phase: visitPlot.phase } : {}),
      location: resolvedLocation,
      visitDate: isoDate,
      dateLabel,
      weekdayLabel,
      visitTime: timeLabel,
      status: initialStatus,
      cabPickup: Boolean(cabPickup),
      assignedAgent: resolvedAgent,
      notes: customerNotes || `Requested site visit for ${propName} on ${rawDate}`,
      source: source || 'Website',
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    await db.collection('site_visits').insertOne({ ...newVisit })

    // The plot's own history shows who is visiting it and when
    if (visitPlot) {
      await safely(async () =>
        logPlotEvent(
          db,
          visitPlot,
          { type: 'note', title: `Site visit ${String(initialStatus).toLowerCase()} for ${targetLead.name}: ${dateLabel} · ${timeLabel}`, note: [cabPickup && 'Cab pickup requested', customerNotes].filter(Boolean).join(' · '), leadId: targetLead.id, customerId: targetLead.customerId, customerName: targetLead.name, refs: { visitId: newVisit.id, activityKind: 'site_visit' } },
          await actorFromRequest(req),
        ),
      )
    }

    // 7. Sync lead followUpDate & timeline
    const activitiesToPush = [
      {
        id: `act-${Date.now()}-visit`,
        text: `Site visit registered (${initialStatus}) for ${dateLabel} · ${timeLabel}${
          cabPickup ? ' with Cab pickup' : ''
        }`,
        time: 'Just now',
        createdAt: new Date(),
      },
    ]

    const updateSet = {
      followUpDate: `${dateLabel}, ${timeLabel}`,
      updatedAt: new Date(),
    }

    const currentStage = (targetLead.stage || '').toLowerCase().replace(/\s+/g, '')
    if (moveToSiteVisit && currentStage !== 'sitevisit' && currentStage !== 'sitevisitdone') {
      updateSet.stage = 'sitevisit'
      activitiesToPush.unshift({
        id: `act-${Date.now()}-stage`,
        text: 'Pipeline stage moved to "Site visit"',
        time: 'Just now',
        createdAt: new Date(),
      })
    }

    await db.collection('leads').updateOne(
      { id: targetLead.id },
      {
        $set: updateSet,
        $push: {
          activity: { $each: activitiesToPush, $position: 0 },
        },
      }
    )

    // Customer timeline: a scheduled visit (and the stage move it may cause) — creating the
    // profile if this moved the lead into a contacted stage
    await safely(async () => {
      const afterVisit = await db.collection('leads').findOne({ id: targetLead.id }, { projection: { _id: 0 } })
      if (!afterVisit) return
      const actor = await actorFromRequest(req)
      let linkedNow = false
      if (CONTACTED_STAGES.has(afterVisit.stage)) {
        const r = await upsertCustomerFromLead(db, afterVisit, { actor, reason: 'Site visit scheduled' })
        linkedNow = r.linked
        if (r.customer?.id && !newVisit.customerId) {
          await db.collection('site_visits').updateOne({ id: newVisit.id }, { $set: { customerId: r.customer.id } })
          newVisit.customerId = r.customer.id
        }
      }
      if (!linkedNow) {
        if (updateSet.stage) {
          await logForLead(db, afterVisit, { type: 'status', title: `Stage moved from ${STAGE_LABELS[currentStage] || currentStage} to ${STAGE_LABELS.sitevisit}` }, actor)
        }
        await logForLead(
          db,
          afterVisit,
          {
            type: 'visit',
            title: `Site visit ${String(initialStatus).toLowerCase()} for ${dateLabel} · ${timeLabel}`,
            details: [propName, visitPlot && `Plot ${visitPlot.plotNo}`, cabPickup && 'Cab pickup requested', customerNotes].filter(Boolean).join(' · '),
            property: propName,
            propertyId: visitPlot?.propertyId || resolvedPropId,
            meta: { visitId: newVisit.id },
          },
          actor,
        )
      }
    })

    const updatedLead = await db.collection('leads').findOne({ id: targetLead.id }, { projection: { _id: 0 } })

    return res.status(201).json({
      success: true,
      message: 'Site visit scheduled successfully',
      visit: { ...newVisit, lead: updatedLead },
      lead: updatedLead,
    })
  } catch (err) {
    console.error('Error scheduling site visit:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * PATCH /api/visits/:id
 * Update visit status (Confirmed / Tentative / Completed), cab pickup, or date/time
 */
router.patch('/:id', async (req, res) => {
  try {
    const { id } = req.params
    const updates = { ...req.body }
    delete updates._id
    delete updates.id

    const db = await getDb()
    let existing = await db.collection('site_visits').findOne({ id }, { projection: { _id: 0 } })

    // If updating a synthesized visit-lead-<leadId> entry, materialize it into site_visits first
    if (!existing && id.startsWith('visit-lead-')) {
      const leadId = id.replace('visit-lead-', '')
      const lead = await db.collection('leads').findOne({ id: leadId }, { projection: { _id: 0 } })
      if (!lead) {
        return res.status(404).json({ success: false, error: 'Visit not found' })
      }
      const matchedPlot = await db.collection('featured_plots').findOne(
        { name: { $regex: `^${(lead.property || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
        { projection: { _id: 0, id: 1, name: 1, location: 1 } }
      )
      const parts = parseFallbackDateParts(lead.followUpDate)
      existing = {
        id,
        leadId: lead.id,
        customerId: lead.customerId || null,
        leadName: lead.name,
        leadPhone: lead.phone || '',
        leadEmail: lead.email || '',
        leadInitials: getInitials(lead.name),
        propertyId: matchedPlot?.id || lead.propertyId || null,
        property: matchedPlot?.name || lead.property || 'Crystal Estates',
        location: matchedPlot?.location || 'Chennai',
        visitDate: parts.isoDate,
        dateLabel: parts.dateLabel,
        weekdayLabel: parts.weekdayLabel,
        visitTime: parts.timeLabel,
        status: 'Confirmed',
        cabPickup: false,
        assignedAgent: lead.assignedAgent || {
          name: 'Crystal Admin',
          initials: 'CA',
          color: '#0B57D0',
        },
        notes: lead.notes || '',
        createdAt: new Date(),
        updatedAt: new Date(),
      }
      await db.collection('site_visits').insertOne({ ...existing })
    }

    if (!existing) {
      return res.status(404).json({ success: false, error: 'Site visit not found' })
    }

    if (updates.propertyId !== undefined || updates.property !== undefined) {
      let matchedPlot = null
      if (updates.propertyId) {
        matchedPlot = await db.collection('featured_plots').findOne(
          { $or: [{ id: String(updates.propertyId) }, { projectId: String(updates.propertyId) }] },
          { projection: { _id: 0, id: 1, name: 1, location: 1 } }
        )
      }
      if (!matchedPlot && updates.property) {
        matchedPlot = await db.collection('featured_plots').findOne(
          { name: { $regex: `^${String(updates.property).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
          { projection: { _id: 0, id: 1, name: 1, location: 1 } }
        )
      }
      if (matchedPlot) {
        updates.propertyId = matchedPlot.id
        updates.property = matchedPlot.name
        if (!updates.location && matchedPlot.location) updates.location = matchedPlot.location
      }
    }

    const dateOrTimeChanged = Boolean(updates.date || updates.time)
    if (dateOrTimeChanged) {
      const parts = formatVisitDateParts(
        updates.date || existing.visitDate,
        updates.time || existing.visitTime
      )
      updates.visitDate = parts.isoDate
      updates.dateLabel = parts.dateLabel
      updates.weekdayLabel = parts.weekdayLabel
      updates.visitTime = parts.timeLabel
      delete updates.date
      delete updates.time
    }

    updates.updatedAt = new Date()

    await db.collection('site_visits').updateOne({ id }, { $set: updates })
    const updatedVisit = await db.collection('site_visits').findOne({ id }, { projection: { _id: 0 } })

    if (updatedVisit.plotNo && (updates.status || updates.date || updates.time || updates.visitDate)) {
      const link = { propertyId: updatedVisit.propertyId, property: updatedVisit.property, plotUid: updatedVisit.plotUid, plotNo: updatedVisit.plotNo, phase: updatedVisit.phase }
      const moved = updates.visitDate && updates.visitDate !== existing.visitDate
      const changedStatus = updates.status && updates.status !== existing.status
      if (changedStatus || moved || updates.visitTime) {
        await safely(async () =>
          logPlotEvent(
            db,
            link,
            {
              type: 'note',
              title: changedStatus
                ? updates.status === 'Completed'
                  ? `${updatedVisit.leadName} visited the plot`
                  : `Site visit ${String(updates.status).toLowerCase()} for ${updatedVisit.leadName}`
                : `Site visit rescheduled for ${updatedVisit.leadName}: ${updatedVisit.dateLabel} · ${updatedVisit.visitTime}`,
              note: [updatedVisit.dateLabel, updatedVisit.visitTime].filter(Boolean).join(' · '),
              leadId: updatedVisit.leadId,
              customerId: updatedVisit.customerId,
              customerName: updatedVisit.leadName,
              refs: { visitId: updatedVisit.id, activityKind: 'site_visit' },
            },
            await actorFromRequest(req),
          ),
        )
      }
    }

    const statusChanged = Boolean(updates.status && updates.status !== existing.status)
    const propertyChanged = Boolean(updates.property && updates.property !== existing.property)
    const agentChanged = Boolean(updates.assignedAgent?.name && updates.assignedAgent.name !== existing.assignedAgent?.name)

    // Sync status, reschedule, property, or agent changes back to the lead and customer timeline
    if (existing.leadId && (statusChanged || dateOrTimeChanged || propertyChanged || agentChanged)) {
      const targetLead = await db
        .collection('leads')
        .findOne({ id: existing.leadId }, { projection: { _id: 0 } })
      const leadUpdateSet = { updatedAt: new Date() }
      const newActivities = []

      if (dateOrTimeChanged && !statusChanged) {
        newActivities.push({
          id: `act-${Date.now()}-visit-resched`,
          text: `Site visit rescheduled to ${updatedVisit.dateLabel} · ${updatedVisit.visitTime} (${updatedVisit.property})`,
          time: 'Just now',
          createdAt: new Date(),
        })
        if (updatedVisit.status !== 'Completed' && updatedVisit.status !== 'Cancelled') {
          leadUpdateSet.followUpDate = `${updatedVisit.dateLabel}, ${updatedVisit.visitTime}`
        }
      }

      if (propertyChanged) {
        leadUpdateSet.property = updatedVisit.property
        if (updatedVisit.propertyId !== undefined) leadUpdateSet.propertyId = updatedVisit.propertyId
        newActivities.push({
          id: `act-${Date.now()}-visit-prop`,
          text: `Site visit property updated to ${updatedVisit.property}`,
          time: 'Just now',
          createdAt: new Date(),
        })
      }

      if (statusChanged) {
        newActivities.push({
          id: `act-${Date.now()}-visit-upd`,
          text:
            updates.status === 'Completed'
              ? `Site visit marked as visited for ${updatedVisit.property}`
              : `Site visit status updated to ${updates.status}${dateOrTimeChanged ? ` (${updatedVisit.dateLabel} · ${updatedVisit.visitTime})` : ''}`,
          time: 'Just now',
          createdAt: new Date(),
        })

        if (
          updates.status === 'Completed' &&
          targetLead &&
          ['new', 'contacted', 'followup', 'sitevisit'].includes(
            (targetLead.stage || '').toLowerCase().replace(/\s+/g, '')
          )
        ) {
          leadUpdateSet.stage = 'sitevisitdone'
          leadUpdateSet.followUpDate = 'Visited'
          newActivities.unshift({
            id: `act-${Date.now()}-stage-done`,
            text: 'Pipeline stage moved to "Site visit done"',
            time: 'Just now',
            createdAt: new Date(),
          })
        } else if (
          (updates.status === 'Scheduled' || updates.status === 'Confirmed' || updates.status === 'Pending') &&
          targetLead &&
          targetLead.stage === 'sitevisitdone'
        ) {
          leadUpdateSet.stage = 'sitevisit'
          leadUpdateSet.followUpDate = `${updatedVisit.dateLabel || 'Scheduled'}, ${updatedVisit.visitTime || '11:00 am'}`
          newActivities.unshift({
            id: `act-${Date.now()}-stage-reopen`,
            text: `Pipeline stage moved back to "Site visit" (${updates.status})`,
            time: 'Just now',
            createdAt: new Date(),
          })
        } else if (updates.status === 'Cancelled') {
          leadUpdateSet.followUpDate = 'Visit Cancelled'
          if (targetLead && targetLead.stage === 'sitevisit') {
            leadUpdateSet.stage = 'followup'
            newActivities.unshift({
              id: `act-${Date.now()}-stage-cancel`,
              text: 'Pipeline stage moved to "Follow-up" (Site visit cancelled)',
              time: 'Just now',
              createdAt: new Date(),
            })
          }
        } else if (updates.status === 'Scheduled' || updates.status === 'Confirmed') {
          leadUpdateSet.followUpDate = `${updatedVisit.dateLabel}, ${updatedVisit.visitTime}`
        }
      }

      if (newActivities.length || Object.keys(leadUpdateSet).length > 1) {
        await db.collection('leads').updateOne(
          { id: existing.leadId },
          {
            $set: leadUpdateSet,
            ...(newActivities.length
              ? { $push: { activity: { $each: newActivities, $position: 0 } } }
              : {}),
          }
        )
      }

      await safely(async () => {
        if (!targetLead) return
        const actor = await actorFromRequest(req)
        const title = statusChanged
          ? updates.status === 'Completed'
            ? `Visited ${updatedVisit.property || 'the site'}`
            : `Site visit ${String(updates.status).toLowerCase()}`
          : dateOrTimeChanged
            ? `Site visit rescheduled to ${updatedVisit.dateLabel} · ${updatedVisit.visitTime}`
            : `Site visit updated (${updatedVisit.property})`
        const entry = {
          type: 'visit',
          title,
          details: [updatedVisit.dateLabel, updatedVisit.visitTime, updatedVisit.property].filter(Boolean).join(' · '),
          property: updatedVisit.property || null,
          meta: { visitId: updatedVisit.id },
        }
        const logged = await logForLead(db, targetLead, entry, actor)
        if (logged && leadUpdateSet.stage && leadUpdateSet.stage !== targetLead.stage) {
          await logCustomerActivity(
            db,
            logged.customerId,
            { type: 'status', title: `Stage moved from ${STAGE_LABELS[targetLead.stage] || targetLead.stage} to ${STAGE_LABELS[leadUpdateSet.stage]}`, leadId: targetLead.id },
            actor,
          )
        }
        if (!logged && leadUpdateSet.stage && CONTACTED_STAGES.has(leadUpdateSet.stage)) {
          const after = await db.collection('leads').findOne({ id: targetLead.id }, { projection: { _id: 0 } })
          await upsertCustomerFromLead(db, after, { actor, reason: 'Site visit completed' })
        }
      })
    }

    const lead = updatedVisit.leadId
      ? await db.collection('leads').findOne({ id: updatedVisit.leadId }, { projection: { _id: 0 } })
      : null

    return res.json({
      success: true,
      visit: { ...updatedVisit, lead },
    })
  } catch (err) {
    console.error('Error updating site visit:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

/**
 * DELETE /api/visits/:id
 */
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params
    const db = await getDb()
    await db.collection('site_visits').deleteOne({ id })
    return res.json({ success: true, message: 'Site visit deleted' })
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message })
  }
})

export default router

