import { cleanPhone, emailProblem, nameProblem, phoneProblem, textOf } from './lib/validate.js'
import express from 'express'
import cors from 'cors'
import compression from 'compression'
import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import plotsRouter from './routes/plots.js'
import plotActivityRouter from './routes/plotActivity.js'
import documentsRouter from './routes/documents.js'
import optionsRouter from './routes/options.js'
import kolapakkamRouter from './routes/kolapakkam.js'
import uploadRouter from './routes/upload.js'
import layoutRouter from './routes/layout.js'
import leadsRouter from './routes/leads.js'
import visitsRouter from './routes/visits.js'
import authRouter from './routes/auth.js'
import customersRouter from './routes/customers.js'
import usersRouter from './routes/users.js'
import plotDocumentsRouter, { ensurePlotDocumentIndexes } from './routes/plotDocuments.js'
import documentSharesRouter, { ensureDocumentShareIndexes } from './routes/documentShares.js'
import landRouter, { ensureLandIndexes } from './routes/land.js'
import brokersRouter from './routes/brokers.js'
import exportsRouter from './routes/exports.js'
import reportsRouter from './routes/reports.js'
import receiptsRouter from './routes/receipts.js'
import mediaRouter from './routes/media.js'
import newsRouter from './routes/news.js'
import galleryRouter from './routes/gallery.js'
import { apiPolicy } from './lib/auth.js'
import { ensureRoles } from './lib/roles.js'
import { testimonials } from './data/testimonials.js'
import { getDb, closeDb } from './config/db.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')

dotenv.config({ path: path.resolve(__dirname, '../.env') })
dotenv.config()

const app = express()
// Behind Render / Vercel proxies: use the real client IP (rate limiting)
app.set('trust proxy', 1)
const PORT = process.env.PORT || 5000

// Parse allowed origins from environment variable (supports comma-separated list, wildcards, and trailing slashes)
const configuredOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean)

const defaultOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5175',
]

const allowedOrigins = Array.from(new Set([...configuredOrigins, ...defaultOrigins]))
const allowAll = allowedOrigins.includes('*')

const isOriginAllowed = (origin) => {
  // Allow requests with no origin (e.g. Next.js server-side rewrites, mobile apps, curl, Postman)
  if (!origin) return true
  if (allowAll) return true

  const normalized = origin.replace(/\/$/, '')
  if (allowedOrigins.includes(normalized)) return true

  // Support wildcard subdomains (e.g. *.vercel.app or *.railway.app)
  return allowedOrigins.some((allowed) => {
    if (allowed.startsWith('*.')) {
      const suffix = allowed.slice(1)
      try {
        const { hostname } = new URL(origin)
        return hostname.endsWith(suffix)
      } catch {
        return false
      }
    }
    return false
  })
}

const corsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true)
    } else {
      console.warn(`[CORS] Blocked request from origin: ${origin}`)
      callback(null, false)
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
}

// Middleware
app.use(cors(corsOptions))
app.options('*', cors(corsOptions))

// Gzip / Deflate compression for all responses (drastically speeds up SVG and JSON transfers)
app.use(compression())

// Support high payload size for SVG vector data and base64 images
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))

// Request logger (development only — production logs stay quiet)
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER)
if (!isProduction) {
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`)
    next()
  })
}

// Serve static layout SVGs, plot images, documents and videos with cache headers
const uploadsDir = path.join(__dirname, '../uploads')
const staticOptions = {
  maxAge: '1d',
  etag: true,
  lastModified: true,
}

const plotsStaticOptions = {
  ...staticOptions,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.svg')) {
      res.set('Content-Type', 'image/svg+xml; charset=utf-8')
    }
  },
}

app.use(
  '/plots',
  express.static(path.join(uploadsDir, 'plots'), plotsStaticOptions),
  express.static(path.join(rootDir, 'client/public/plots'), plotsStaticOptions),
  express.static(path.join(rootDir, 'crm/public/plots'), plotsStaticOptions)
)
app.use('/images/plots', express.static(path.join(uploadsDir, 'images'), staticOptions), express.static(path.join(rootDir, 'client/public/images/plots'), staticOptions))
app.use('/images', express.static(path.join(uploadsDir, 'images'), staticOptions), express.static(path.join(rootDir, 'client/public/images'), staticOptions))
app.use('/documents', express.static(path.join(uploadsDir, 'documents'), staticOptions), express.static(path.join(rootDir, 'client/public/documents'), staticOptions))
app.use('/videos', express.static(path.join(uploadsDir, 'videos'), staticOptions), express.static(path.join(rootDir, 'client/public/videos'), staticOptions))
app.use('/uploads', express.static(uploadsDir, staticOptions))

// MongoDB persistent streaming fallback for uploaded images, layout SVGs, and documents (critical for Render / Vercel cloud deploys)
app.get(
  ['/images/plots/:filename', '/images/:filename', '/plots/:filename', '/documents/:filename'],
  async (req, res, next) => {
    try {
      const filename = req.params.filename
      const isSvg = filename.toLowerCase().endsWith('.svg')
      const db = await getDb()
      const fileDoc = await db.collection('uploaded_files').findOne({ filename })
      if (fileDoc) {
        let buffer = null
        if (fileDoc.binaryData) {
          buffer = fileDoc.binaryData.buffer || fileDoc.binaryData
        } else if (fileDoc.data) {
          buffer = Buffer.from(fileDoc.data, 'base64')
        }
        if (buffer) {
          const contentType = isSvg ? 'image/svg+xml; charset=utf-8' : (fileDoc.contentType || 'application/octet-stream')
          res.set('Content-Type', contentType)
          res.set('Cache-Control', 'public, max-age=31536000, immutable')
          return res.send(buffer)
        }
      }
    } catch (e) {
      console.warn('MongoDB file streaming fallback warning:', e.message)
    }
    next()
  }
)

// Root & Health check
app.get('/', (req, res) => {
  res.json({
    name: 'Crystal Estates API Server',
    status: 'online',
    version: '1.0.0',
    endpoints: {
      health: '/api/health',
      plots: '/api/plots',
      kolapakkam: '/api/plots/kolapakkam',
      upload: '/api/upload',
    },
  })
})

app.get('/api/health', async (req, res) => {
  try {
    const db = await getDb()
    await db.command({ ping: 1 })
    res.json({
      status: 'ok',
      database: 'connected',
      version: '1.2.0',
      routes: ['documents', 'customers', 'crm-options', 'plot-activity', 'users', 'auth'],
      timestamp: new Date().toISOString(),
    })
  } catch (err) {
    res.status(500).json({
      status: 'error',
      database: 'disconnected',
      error: err.message,
    })
  }
})

// Every /api request: public website endpoints pass; CRM endpoints need a
// signed-in, active user whose role allows that section (lib/auth.js)
app.use('/api', apiPolicy)

// Mount API routes
app.use('/api/upload', uploadRouter)
app.use('/api/plot-activity', plotActivityRouter)
app.use('/api/documents', documentsRouter)
app.use('/api/plot-documents', plotDocumentsRouter)
app.use('/api/document-shares', documentSharesRouter)
app.use('/api/land', landRouter)
app.use('/api/brokers', brokersRouter)
app.use('/api/exports', exportsRouter)
app.use('/api/reports', reportsRouter)
app.use('/api/receipts', receiptsRouter)
app.use('/api/media', mediaRouter)
app.use('/api/news', newsRouter)
app.use('/api/gallery', galleryRouter)
app.use('/api/crm-options', optionsRouter)
app.use('/api/plots', layoutRouter)
app.use('/api/plots/kolapakkam', kolapakkamRouter)
app.use('/api/plots', plotsRouter)
app.use('/api/leads', leadsRouter)
app.use('/api/visits', visitsRouter)
app.use('/api/auth', authRouter)
app.use('/api/customers', customersRouter)
app.use('/api', usersRouter)

// Testimonials endpoint
app.get('/api/testimonials', (req, res) => {
  res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
  res.json({
    success: true,
    testimonials: testimonials || [],
  })
})

// Direct website enquiry endpoint saving into leads collection under "new" stage
app.post('/api/enquiry', async (req, res) => {
  try {
    const body = req.body || {}
    const name = textOf(body.name || body.ownerName)
    const rawPhone = textOf(body.phone)
    const email = textOf(body.email)

    if (!name || !rawPhone) {
      return res.status(400).json({ success: false, error: 'Name and phone number are required' })
    }
    const bad = nameProblem(name) || phoneProblem(rawPhone) || emailProblem(email)
    if (bad) return res.status(400).json({ success: false, error: bad })
    const phone = cleanPhone(rawPhone)

    const db = await getDb()
    const id = `lead-${Date.now()}`

    // Resolve property / interest name
    let propertyName = (body.property || body.interest || '').trim()
    if (!propertyName) {
      if (body.landType) {
        propertyName = `Land Sale: ${body.landType}`
      } else {
        propertyName = 'General Enquiry'
      }
    }

    // Resolve source
    const leadSource = body.source || 'Website'

    // Resolve notes / extra details
    const extraDetails = []
    if (body.location) extraDetails.push(`Location: ${body.location}`)
    if (body.landType) extraDetails.push(`Land Type: ${body.landType}`)
    if (body.extent) extraDetails.push(`Size/Extent: ${body.extent}`)
    if (body.expectedPrice) extraDetails.push(`Expected Price: ${body.expectedPrice}`)
    if (body.datePreference) extraDetails.push(`Preferred Date: ${body.datePreference}`)

    let finalNotes = (body.notes || body.message || '').trim()
    if (extraDetails.length > 0) {
      finalNotes = finalNotes
        ? `${extraDetails.join(' | ')}\nNote: ${finalNotes}`
        : extraDetails.join(' | ')
    }
    if (!finalNotes) {
      finalNotes = `Submitted via ${leadSource}`
    }

    // Resolve requirement
    const requirement =
      body.requirement ||
      body.landType ||
      (propertyName.toLowerCase().includes('residence') || propertyName.toLowerCase().includes('apartment')
        ? '3 BHK'
        : 'Plot / Land')

    // Resolve follow-up date
    const followUpDate = body.followUpDate || body.datePreference || 'Today'

    // Timestamp formatting
    const createdDate = new Date()
    const createdDayStr = createdDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    const createdTimeStr = createdDate.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).toLowerCase()
    const timeFormatted = `${createdDayStr} · ${createdTimeStr}`

    // Upcoming follow-up item
    const upcomingFollowUps = [
      {
        id: `fu-${id}`,
        type: 'Call',
        title: `Follow-up on website enquiry from ${name}`,
        when: followUpDate === 'Today' ? 'Today, 5:00 pm' : `${followUpDate}, 11:00 am`,
        completed: false,
        createdAt: createdDate,
      },
    ]

    // Activity timeline items
    const activities = [
      {
        id: `act-1-${Date.now()}`,
        text: `Enquiry received from ${leadSource} for ${propertyName}`,
        time: timeFormatted,
        createdAt: createdDate,
      },
    ]

    if (body.message || body.notes || extraDetails.length > 0) {
      activities.push({
        id: `act-2-${Date.now()}`,
        text: `Details: ${finalNotes}`,
        time: timeFormatted,
        createdAt: createdDate,
      })
    }

    let assignedAgent = body.assignedAgent
    if (!assignedAgent || !assignedAgent.name) {
      const defaultUser = await db.collection('users').findOne({}, { projection: { name: 1, color: 1, initials: 1 } })
      if (defaultUser) {
        assignedAgent = {
          name: defaultUser.name,
          initials: defaultUser.initials || defaultUser.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase(),
          color: defaultUser.color || '#0B57D0',
        }
      } else {
        assignedAgent = {
          name: 'Unassigned',
          initials: 'UN',
          color: '#64748B',
        }
      }
    }

    const isSiteVisitRequest = Boolean(
      body.isSiteVisit ||
      leadSource.toLowerCase().includes('site visit') ||
      body.stage === 'sitevisit'
    )

    const newLead = {
      id,
      name,
      phone,
      email,
      property: propertyName,
      propertyId: body.propertyId || null,
      stage: isSiteVisitRequest ? 'sitevisit' : 'new',
      source: leadSource,
      budget: Number(body.budget) || 0,
      budgetFormatted: body.budgetFormatted || body.expectedPrice || 'TBD',
      assignedAgent,
      requirement,
      unit: body.unit || 'Not allotted',
      followUpDate,
      advanceReceived: null,
      notes: finalNotes,
      upcomingFollowUps,
      activity: activities,
      payments: [],
      createdAt: createdDate,
      updatedAt: createdDate,
    }

    await db.collection('leads').insertOne(newLead)

    // If this enquiry is a site visit request, automatically record it in site_visits collection
    if (body.isSiteVisit || leadSource.toLowerCase().includes('site visit') || body.datePreference) {
      try {
        const matchedPlot = await db.collection('plots').findOne(
          { name: { $regex: `^${propertyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } },
          { projection: { _id: 0, location: 1 } }
        )
        const location = (body.location || matchedPlot?.location || 'Chennai').trim()
        const visitDateRaw = body.visitDate || body.datePreference || body.date || 'This Saturday'
        
        let d = new Date()
        const raw = String(visitDateRaw).toLowerCase()
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(visitDateRaw).trim())) {
          const [y, m, day] = String(visitDateRaw).trim().split('-').map(Number)
          d = new Date(y, m - 1, day)
        } else if (raw.includes('saturday')) {
          const diff = (6 - d.getDay() + 7) % 7 || 7
          d.setDate(d.getDate() + diff)
        } else if (raw.includes('sunday')) {
          const diff = (7 - d.getDay()) % 7 || 7
          d.setDate(d.getDate() + diff)
        } else if (raw.includes('weekday')) {
          d.setDate(d.getDate() + 1)
          if (d.getDay() === 0) d.setDate(d.getDate() + 1)
          if (d.getDay() === 6) d.setDate(d.getDate() + 2)
        } else {
          d.setDate(d.getDate() + 1)
        }
        const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        const dateLabel = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        const weekdayLabel = d.toLocaleDateString('en-US', { weekday: 'long' })

        const newVisit = {
          id: `visit-${Date.now()}`,
          leadId: id,
          leadName: name,
          leadPhone: phone,
          leadEmail: email,
          leadInitials: name.split(/\s+/).filter(Boolean).map(n => n[0]).join('').slice(0, 2).toUpperCase() || 'CE',
          propertyId: body.propertyId || null,
          property: propertyName,
          location,
          visitDate: isoDate,
          dateLabel,
          weekdayLabel,
          visitTime: body.time || '11:00 am',
          status: 'Pending',
          cabPickup: Boolean(body.cabPickup),
          assignedAgent,
          notes: finalNotes,
          source: leadSource,
          createdAt: createdDate,
          updatedAt: createdDate,
        }
        await db.collection('site_visits').insertOne(newVisit)
      } catch (visitErr) {
        console.warn('Auto site_visits insert error in /api/enquiry:', visitErr.message)
      }
    }

    // Exclude Mongo _id from response
    const { _id, ...savedLead } = newLead

    return res.status(201).json({
      success: true,
      message: 'Enquiry saved successfully as New Lead in CRM',
      lead: savedLead,
    })
  } catch (err) {
    console.error('Error saving website enquiry:', err.message)
    return res.status(500).json({ success: false, error: err.message })
  }
})

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  })
})

// Global Error Handler
app.use((err, req, res, next) => {
  // A request body that can't be read is the sender's mistake, not a server fault
  if (err.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: 'The request could not be read.' })
  if (err.type === 'entity.too.large') return res.status(413).json({ success: false, error: 'That upload is too large.' })
  console.error('Unhandled server error:', err)
  res.status(500).json({
    success: false,
    error: err.message || 'Internal Server Error',
  })
})

// Roles collection + auth indexes (idempotent)
getDb()
  .then(async (db) => {
    await ensureRoles()
    await db.collection('users').createIndex({ 'sessions.hash': 1 }, { sparse: true })
    await db.collection('users').createIndex({ setupTokenHash: 1 }, { sparse: true })
    await ensurePlotDocumentIndexes(db)
    await ensureDocumentShareIndexes(db)
    await ensureLandIndexes(db)
    await db.collection('broker_activity').createIndex({ brokerId: 1, at: -1 })
    await db.collection('broker_commission_payments').createIndex({ ownerKey: 1 })
    await db.collection('broker_commission_payments').createIndex({ brokerId: 1 })
    await db.collection('payments').createIndex({ clientRequestId: 1 }, { sparse: true })
  })
  .catch((err) => console.error('Auth setup failed:', err.message))

const server = app.listen(PORT, () => {
  console.log(`Crystal Estates Server listening on port ${PORT}`)
  if (!isProduction) {
    console.log(`Health check: http://localhost:${PORT}/api/health`)
    console.log('Allowed CORS origins:', allowedOrigins.length > 0 ? allowedOrigins : 'all')
  }
})

// Graceful Shutdown
const handleShutdown = async (signal) => {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`)
  server.close(async () => {
    try {
      await closeDb()
      console.log('MongoDB connection closed.')
    } catch (e) {
      console.error('Error closing MongoDB:', e.message)
    }
    process.exit(0)
  })
}

process.on('SIGINT', () => handleShutdown('SIGINT'))
process.on('SIGTERM', () => handleShutdown('SIGTERM'))

export default app
