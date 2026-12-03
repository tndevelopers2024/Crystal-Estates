/**
 * Payments and documents always belong to a customer, a project and a plot, and
 * everything that happens is written to that plot's history.
 * Runs against an in-memory stand-in for Mongo, never the real database.
 *   npm run test:links
 */
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import ExcelJS from 'exceljs'
import { makeDb } from './helpers/memdb.js'

const src = (p) => new URL(`../src/${p}`, import.meta.url).href
const db = makeDb()

mock.module(src('config/db.js'), { namedExports: { getDb: async () => db, getClient: async () => null, closeDb: async () => {} } })
mock.module(src('routes/plotDocuments.js'), {
  namedExports: {
    sniff: () => null,
    cleanName: (v) => v,
    single: (_q, _s, next) => next(),
    storeFile: async () => ({}),
    readPlotDocumentFile: async () => Buffer.from(''),
    dropFile: async () => {},
    sharedPathOf: (d) => `/api/plot-documents/${d.id}/shared?t=${d.shareToken}`,
    findPlotDocuments: async (_db, ids) => db.collection('plot_documents').find({ id: { $in: ids } }).toArray(),
    propertyIdsOf: async (_db, id) => ({ ids: [id], name: 'Somamangalam' }),
  },
})

const customers = (await import(src('routes/customers.js'))).default
const leads = (await import(src('routes/leads.js'))).default
const plotActivity = (await import(src('routes/plotActivity.js'))).default
const documents = (await import(src('routes/documents.js'))).default
const reports = (await import(src('routes/reports.js'))).default
const shares = (await import(src('routes/documentShares.js'))).default
const visits = (await import(src('routes/visits.js'))).default
const options = (await import(src('routes/options.js'))).default
const land = (await import(src('routes/land.js'))).default
const { buildCustomerWorkbook } = await import(src('lib/customerExport.js'))
const { buildPlotActivityWorkbook } = await import(src('lib/plotActivityExport.js'))

const app = express()
app.use(express.json())
app.use((r, _s, n) => ((r.user = { name: 'Tester', email: 't@example.com' }), (r.role = { superAdmin: true, permissions: {} }), n()))
app.use('/api/customers', customers)
app.use('/api/leads', leads)
app.use('/api/plot-activity', plotActivity)
app.use('/api/documents', documents)
app.use('/api/reports', reports)
app.use('/api/document-shares', shares)
app.use('/api/visits', visits)
app.use('/api/crm-options', options)
app.use('/api/land', land)
const server = app.listen(0)
const base = `http://127.0.0.1:${server.address().port}/api`
const call = async (method, p, body) => {
  const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, ...(await res.json().catch(() => ({}))) }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)
const patch = (p, b) => call('PATCH', p, b)
const del = (p) => call('DELETE', p)
test.after(() => server.close())

const S = {}
const PLOT = { propertyId: 'ce-1', plotUid: 'u12', plotNo: '12' }
await db.collection('featured_plots').insertOne({ id: 'ce-1', projectId: 'soma', name: 'Somamangalam', plots: [{ uid: 'u12', plotNo: '12' }, { uid: 'u13', plotNo: '13' }] })
const plotLog = (plotNo = '12') => db.collection('plot_activity').find({ plotNo }).toArray()

test('customer payment: project and plot are required and must exist', async () => {
  const c = await post('/customers', { name: 'Asha', phone: '9876500001' })
  assert.equal(c.status, 201)
  S.customer = c.customer
  const base = { amount: 50000, paidOn: '2026-08-01', mode: 'UPI', paymentFor: 'Token advance' }
  assert.equal((await post(`/customers/${S.customer.id}/payments`, base)).status, 400, 'no project or plot')
  assert.equal((await post(`/customers/${S.customer.id}/payments`, { ...base, propertyId: 'ce-1' })).status, 400, 'no plot')
  assert.equal((await post(`/customers/${S.customer.id}/payments`, { ...base, propertyId: 'ce-1', plotNo: '99' })).status, 400, 'plot is not in the project')
  assert.equal((await post(`/customers/${S.customer.id}/payments`, { ...base, propertyId: 'nope', plotNo: '12' })).status, 400, 'unknown project')
  assert.equal((await db.collection('payments').find({}).toArray()).length, 0, 'nothing saved by the refused ones')
})

test('customer payment: saved with its plot, in the plot history and on the customer timeline', async () => {
  const r = await post(`/customers/${S.customer.id}/payments`, { amount: 50000, paidOn: '2026-08-01', mode: 'UPI', paymentFor: 'Token advance', referenceNo: 'UTR1', ...PLOT })
  assert.equal(r.status, 201)
  S.payment = r.payment
  assert.equal(r.payment.plotNo, '12')
  assert.equal(r.payment.property, 'Somamangalam')
  assert.equal(r.payment.customerId, S.customer.id)
  const entries = (await plotLog()).filter((a) => a.type === 'payment')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].paymentId, r.payment.id)
  assert.equal(entries[0].customerId, S.customer.id)
  assert.equal(entries[0].customerName, 'Asha')
  const detail = await get(`/customers/${S.customer.id}`)
  assert.equal(detail.payments.length, 1)
  assert.equal(detail.totals.paid, 50000)
  assert.ok(detail.activity.some((a) => a.type === 'payment' && /Plot 12/.test(a.details)))
})

test('customer payment: edits and removal follow into the plot history', async () => {
  const e = await patch(`/customers/${S.customer.id}/payments/${S.payment.id}`, { amount: 60000, status: 'Pending clearance' })
  assert.equal(e.status, 200)
  assert.equal(e.payment.status, 'Pending clearance')
  const mirror = (await plotLog()).find((a) => a.type === 'payment')
  assert.equal(mirror.amount, 60000)
  assert.equal(mirror.status, 'Pending clearance')
  assert.ok((await plotLog()).some((a) => a.type === 'update' && /Payment updated/.test(a.title)))
  assert.equal((await get(`/customers/${S.customer.id}`)).totals.paid, 0, 'pending clearance does not count as received')
  // moving it to another plot of the project
  const m = await patch(`/customers/${S.customer.id}/payments/${S.payment.id}`, { plotNo: '13', plotUid: 'u13', status: 'Received' })
  assert.equal(m.payment.plotNo, '13')
  assert.equal((await plotLog('13')).filter((a) => a.type === 'payment').length, 1)
  assert.equal((await patch(`/customers/${S.customer.id}/payments/${S.payment.id}`, { plotNo: '77' })).status, 400)
  assert.equal((await del(`/customers/${S.customer.id}/payments/${S.payment.id}`)).status, 200)
  assert.equal((await plotLog('13')).filter((a) => a.type === 'payment').length, 0)
  assert.ok((await plotLog('13')).some((a) => /Payment removed/.test(a.title)), 'removal is recorded')
})

test('new customer with opening payments: each must name a plot', async () => {
  const bad = await post('/customers', { name: 'Ravi', phone: '9876500002', payments: [{ amount: 1000, paidOn: '2026-08-01' }] })
  assert.equal(bad.status, 400)
  assert.equal((await db.collection('customers').find({ name: 'Ravi' }).toArray()).length, 0, 'customer is not created either')
  const ok = await post('/customers', { name: 'Ravi', phone: '9876500002', payments: [{ amount: 1000, paidOn: '2026-08-01', ...PLOT }] })
  assert.equal(ok.status, 201)
  assert.equal((await plotLog()).filter((a) => a.type === 'payment' && a.customerName === 'Ravi').length, 1)
  S.ravi = ok.customer
})

test('lead payment needs a project and plot, and is mirrored with its customer', async () => {
  const l = await post('/leads', { name: 'Meena', phone: '9876500003', property: 'Somamangalam' })
  assert.equal(l.status, 201)
  const id = l.lead.id
  assert.equal((await post(`/leads/${id}/payments`, { amount: 2000, paymentFor: 'Token advance', mode: 'UPI' })).status, 400)
  assert.equal((await post(`/leads/${id}/payments`, { amount: 2000, paymentFor: 'Token advance', mode: 'UPI', propertyId: 'ce-1' })).status, 400, 'plot missing')
  const ok = await post(`/leads/${id}/payments`, { amount: 2000, paymentFor: 'Token advance', mode: 'UPI', ...PLOT, status: 'Pending clearance' })
  assert.equal(ok.status, 200)
  const mirror = (await plotLog()).find((a) => a.paymentId === ok.payment.id)
  assert.equal(mirror.leadId, id)
  assert.equal(mirror.customerName, 'Meena')
  assert.equal(mirror.status, 'Pending clearance')
  // a payment is relinked to another plot from its edit
  const moved = await patch(`/leads/payments/${ok.payment.id}`, { plotNo: '13', plotUid: 'u13', propertyId: 'ce-1' })
  assert.equal(moved.payment.plotNo, '13')
  assert.equal((await plotLog('13')).find((a) => a.paymentId === ok.payment.id).plotNo, '13')
  assert.equal((await patch(`/leads/payments/${ok.payment.id}`, { plotNo: '55', propertyId: 'ce-1' })).status, 400)
  S.leadPayment = ok.payment
})

test('plot page payments must name the customer and a real plot', async () => {
  const base = { propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', type: 'payment', amount: 5000 }
  assert.equal((await post('/plot-activity', base)).status, 400, 'no customer')
  assert.equal((await post('/plot-activity', { ...base, customerId: 'cust-none' })).status, 400, 'unknown customer')
  assert.equal((await post('/plot-activity', { ...base, customerId: S.customer.id, plotNo: '99', plotUid: 'x' })).status, 400, 'not a plot of the project')
  const ok = await post('/plot-activity', { ...base, customerId: S.customer.id })
  assert.equal(ok.status, 201)
  assert.equal(ok.activity.customerId, S.customer.id)
  assert.equal(ok.activity.customerName, 'Asha')
})

test('shared documents: project and plot are required, files stay with the plot, sharing is logged', async () => {
  await db.collection('plot_documents').insertOne({ id: 'pd-1', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', name: 'deed.pdf', size: 20480, shareToken: 'tok' })
  await db.collection('leads').insertOne({ id: 'lead-doc', name: 'Kiran', phone: '9876500004' })
  const doc = { leadId: 'lead-doc', type: 'Booking confirmation', title: 'Booking' }
  assert.equal((await post('/documents', doc)).status, 400, 'no project or plot')
  assert.equal((await post('/documents', { ...doc, propertyId: 'ce-1' })).status, 400, 'no plot')
  assert.equal((await post('/documents', { ...doc, ...PLOT, file: { url: '/uploads/x.pdf', name: 'x.pdf' } })).status, 400, 'a loose file is not saved with the plot')
  assert.equal((await post('/documents', { ...doc, propertyId: 'ce-1', plotNo: '13', plotUid: 'u13', plotDocumentId: 'pd-1', file: {} })).status, 400, 'file of another plot')

  const ok = await post('/documents', { leadId: 'lead-doc', type: 'Other document', title: 'Sale deed copy', ...PLOT, plotDocumentId: 'pd-1' })
  assert.equal(ok.status, 201)
  assert.equal(ok.document.plotNo, '12')
  assert.equal(ok.document.propertyId, 'ce-1')
  assert.equal(ok.document.file.plotDocumentId, 'pd-1')
  assert.match(ok.document.file.url, /plot-documents\/pd-1\/shared/)
  let log = (await plotLog()).filter((a) => a.type === 'document' && a.documentId === ok.document.id)
  assert.equal(log.length, 1)
  assert.equal(log[0].plotDocumentId, 'pd-1')

  assert.equal((await post(`/documents/${ok.document.id}/shared`, { channel: 'WhatsApp' })).status, 200)
  log = (await plotLog()).filter((a) => a.type === 'document' && a.documentId === ok.document.id)
  assert.equal(log.length, 2)
  assert.ok(log.some((a) => /shared with Kiran on WhatsApp/.test(a.title)))
  assert.equal((await post('/documents/nope/shared', { channel: 'Email' })).status, 404)

  // the plot's own record lists its documents, shares and generated documents
  const history = await get('/plot-activity?propertyId=ce-1&plotUid=u12&plotNo=12')
  assert.ok(history.generatedDocuments.some((d) => d.id === ok.document.id))
})

test('Excel export of customers: everything about each customer, one or several', async () => {
  // a lead with a visit, a booking and a sent document, linked to a customer
  const lead = (await db.collection('leads').find({ id: 'lead-doc' }).toArray())[0]
  await db.collection('customers').insertOne({ id: 'cust-kiran', name: 'Kiran', phone: '9876500004', leadIds: [lead.id], status: 'active', createdAt: new Date() })
  await db.collection('site_visits').insertOne({ id: 'v1', leadId: lead.id, leadName: 'Kiran', leadPhone: '9876500004', visitDate: '2026-09-05', visitTime: '10:30 AM', property: 'Somamangalam', propertyId: 'ce-1', status: 'Completed', createdAt: new Date() })
  await db.collection('customer_activity').insertOne({ id: 'ca1', customerId: 'cust-kiran', type: 'call', title: 'Called about plot 12', occurredAt: new Date(), createdAt: new Date(), actor: { name: 'Tester' } })
  await db.collection('plot_bookings').insertOne({ propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', propertyName: 'Somamangalam', booking: { buyerName: 'Kiran', phone: '9876500004', totalPrice: '2400000', bookedOn: '2026-09-10', leadId: lead.id } })
  await db.collection('document_shares').insertOne({ id: 'ds-k', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', channel: 'email', status: 'sent', to: 'k@example.invalid', documents: [{ label: 'Sale deed', name: 'deed.pdf' }], recipient: { leadId: lead.id, name: 'Kiran' }, createdAt: new Date(), sentAt: new Date(), by: { name: 'Tester' } })

  // a broker on Kiran's lead, with a commission payment, and entries in the lead log, the plot history and the broker log
  await db.collection('land_parties').insertOne({ id: 'b-1', type: 'broker', name: 'Sample Broker', phone: '9000000500', email: 'broker@example.invalid' })
  await db.collection('leads').updateOne({ id: lead.id }, { $set: { referral: { brokerId: 'b-1', commission: { type: 'percent', value: 2 } }, dealValue: 2400000 }, $push: { activity: { $each: [{ id: 'la1', text: 'Followed up by phone', createdAt: new Date() }, { id: 'la2', text: 'Quoted the price', createdAt: new Date() }] } } })
  await db.collection('broker_activity').insertOne({ id: 'ba1', brokerId: 'b-1', module: 'lead', type: 'assigned', title: 'Assigned to lead Kiran', refs: { leadId: lead.id, ownerKey: 'lead:' + lead.id }, by: { name: 'Tester' }, at: new Date() })
  await db.collection('broker_commission_payments').insertOne({ id: 'bcp1', brokerId: 'b-1', ownerKey: 'lead:' + lead.id, refs: { leadId: lead.id, label: 'Kiran' }, amount: 10000, date: '2026-09-20', mode: 'UPI', createdAt: new Date(), by: { name: 'Tester' } })
  await db.collection('plot_activity').insertOne({ id: 'pa-x1', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', type: 'status', title: 'Status changed: Available → Booked', changes: [], actor: { name: 'Tester' }, createdAt: new Date() })

  const load = async (opts) => {
    const { workbook, filename } = await buildCustomerWorkbook(db, { by: 'Tester', ...opts })
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(await workbook.xlsx.writeBuffer())
    const body = (name) => {
      const out = []
      wb.getWorksheet(name).eachRow((r, n) => n > 4 && out.push(r.values.slice(1).map((v) => (v && v.result !== undefined ? v.result : v)).join('|')))
      return out
    }
    return { wb, filename, body }
  }

  const all = await load({})
  assert.ok(all.filename.startsWith('Customers-') && all.filename.endsWith('.xlsx'))
  assert.deepEqual(all.wb.worksheets.map((w) => w.name), ['Payment statement', 'Summary', 'Profile', 'Plots & projects', 'Payments', 'Site visits', 'Activity log', 'Brokers', 'Commission payments', 'Documents', 'Sharing history', 'Leads'])
  const headers = all.wb.getWorksheet('Summary').getRow(4).values.slice(1)
  assert.ok(['Customer', 'Received (₹)', 'Pending (₹)', 'Site visits', 'Times shared'].every((h) => headers.includes(h)))
  assert.equal(all.wb.getWorksheet('Summary').views[0].state, 'frozen')
  assert.ok(all.body('Payments').some((r) => r.includes('Ravi') && r.includes('Somamangalam') && r.includes('Plot 12')), 'payments name customer, project and plot')

  const one = await load({ ids: ['cust-kiran'] })
  assert.match(one.filename, /^Customer-Kiran-/)
  const only = one.body('Summary').filter((r) => !r.startsWith('Total'))
  assert.ok(only.length === 1 && only[0].startsWith('Kiran'), 'only the chosen customer')
  assert.ok(one.body('Site visits').some((r) => r.includes('Kiran') && r.includes('10:30 AM') && r.includes('Completed')), 'visit with time and status')
  const log = one.body('Activity log')
  assert.ok(log.some((r) => r.includes('Called about plot 12') && r.includes('Customer timeline') && r.includes('Tester')), 'customer timeline')
  assert.ok(log.some((r) => r.includes('Followed up by phone') && r.includes('Lead log')) && log.some((r) => r.includes('Quoted the price')), 'every lead log entry, not only the latest')
  assert.ok(log.some((r) => r.includes('Plot history') && r.includes('Status changed')), 'plot history of the customer plots')
  assert.ok(log.some((r) => r.includes('Broker log') && r.includes('Sample Broker')), 'broker log')
  assert.ok(log.some((r) => r.includes('Site visit') && r.includes('Completed')), 'site visit')
  assert.ok(one.body('Brokers').some((r) => r.includes('Sample Broker') && r.includes('9000000500') && r.includes('2%') && r.includes('48000') && r.includes('10000') && r.includes('38000')), 'broker, terms, payable, paid, pending')
  assert.ok(one.body('Commission payments').some((r) => r.includes('Sample Broker') && r.includes('10000')), 'commission payments')
  assert.ok(one.body('Plots & projects').some((r) => r.includes('Somamangalam') && r.includes('Plot 12') && r.includes('Booked by Kiran')), 'plot with booking')
  assert.ok(one.body('Sharing history').some((r) => r.includes('Sale deed') && r.includes('Email') && r.includes('Plot 12')), 'sharing history')
  assert.ok(!one.body('Payments').some((r) => r.includes('Ravi')), 'nothing from other customers')

  const two = await load({ ids: ['cust-kiran', S.customer.id] })
  assert.match(two.filename, /^Customers-selected-2-/)
  assert.equal(two.body('Summary').filter((r) => !r.startsWith('Total')).length, 2, 'two customers')
})

test('Excel export of a plot: payments, documents and history all on one workbook', async () => {
  await db.collection('document_shares').insertOne({ id: 'ds-1', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', channel: 'whatsapp', status: 'sent', to: '919876500004', documents: [{ id: 'pd-1', label: 'Sale deed', name: 'deed.pdf' }], recipient: { name: 'Kiran' }, createdAt: new Date(), sentAt: new Date(), by: { name: 'Tester' } })
  const { workbook } = await buildPlotActivityWorkbook(db, { propertyId: 'ce-1', scope: 'single', plotUids: ['u12'], by: 'Tester' })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await workbook.xlsx.writeBuffer())
  assert.ok(['Summary', 'Payment History', 'Documents', 'Activity Logs'].every((n) => wb.getWorksheet(n)), 'sheets: ' + wb.worksheets.map((w) => w.name).join(', '))
  const actHeaders = wb.getWorksheet('Activity Logs').getRow(4).values.slice(1)
  assert.ok(['Date & Time', 'Related Customer', 'Payment Status', 'Documents', 'Shared Via'].every((h) => actHeaders.includes(h)))
  const acts = []
  wb.getWorksheet('Activity Logs').eachRow((r, n) => n > 4 && acts.push(r.values.slice(1)))
  assert.ok(acts.some((r) => r[3] instanceof Date), 'timestamps are real dates')
  assert.ok(acts.some((r) => r.includes('Ravi')), 'payments name their customer')
  const joined = acts.map((r) => r.join('|'))
  assert.ok(joined.some((r) => r.includes('Lead log') && r.includes('Followed up by phone')) && joined.some((r) => r.includes('Quoted the price')), 'every lead log entry, not just the latest')
  assert.ok(joined.some((r) => r.includes('Broker log') && r.includes('Sample Broker')), 'broker log')
  assert.ok(joined.some((r) => r.includes('Site visit') && r.includes('Completed')), 'site visit')
  assert.ok(joined.some((r) => r.includes('Plot history') && r.includes('Status changed')), 'plot history')
  const comm = []
  wb.getWorksheet('Commission Payments').eachRow((r, n) => n > 4 && comm.push(r.values.slice(1).join('|')))
  assert.ok(comm.some((r) => r.includes('Sample Broker') && r.includes('10000')), 'commission payments on the plot')
  const sum = []
  wb.getWorksheet('Summary').eachRow((r, n) => n > 4 && sum.push(r.values.slice(1)))
  assert.ok(sum.some((r) => String(r[2]) === '12' && r.includes('Kiran')), 'plot summary row')
  const docs = []
  wb.getWorksheet('Documents').eachRow((r, n) => n > 4 && docs.push(r.values.join('|')))
  assert.ok(docs.some((d) => d.includes('Sale deed') && d.includes('WhatsApp') && d.includes('Kiran')), 'sent documents are listed')
  assert.ok(docs.some((d) => d.includes('Stored on plot')), 'stored documents are listed')
  const pays = []
  wb.getWorksheet('Payment History').eachRow((r, n) => n > 4 && pays.push(r.values.join('|')))
  assert.ok(pays.some((p) => p.includes('Asha') || p.includes('Ravi')), 'customer payments appear on their plot')
})

test('payments: selected records export with customers, brokers and the complete payment activity; detail view', async () => {
  const mine = await db.collection('payments').find({}).toArray()
  const ravi = mine.find((p) => p.customerName === 'Ravi')
  assert.ok(ravi)
  // a broker on Ravi's customer record
  await db.collection('customers').updateOne({ id: S.ravi.id }, { $set: { referral: { brokerId: 'b-1', commission: { type: 'fixed', value: 5000 } }, dealValue: 100000 } })
  const detail = await get('/reports/payment-detail?id=' + ravi.id)
  assert.equal(detail.status, 200)
  assert.equal(detail.payment.leadName, 'Ravi')
  assert.equal(detail.payment.brokerName, 'Sample Broker')
  assert.ok(detail.history.some((h) => h.source === 'Payment record' && h.type === 'Recorded'), 'recorded event')
  assert.ok(detail.history.some((h) => h.source === 'Plot history' && /Ravi/.test(h.title)), 'plot history entry')
  assert.ok(detail.history.some((h) => h.source === 'Customer timeline'), 'customer timeline entry')
  assert.equal((await get('/reports/payment-detail?id=nope')).status, 404)

  const res = await fetch(base + '/reports/export/all-payments?ids=' + ravi.id)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-disposition'), /Payments-selected-1-/)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()))
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['All Payments', 'Customers', 'Brokers', 'Payment activity'])
  const rowsOf = (n) => { const o = []; wb.getWorksheet(n).eachRow((r, i) => i > 4 && o.push(r.values.slice(1).join('|'))); return o }
  const main = rowsOf('All Payments').filter((r) => !r.startsWith('Total'))
  assert.equal(main.length, 1, 'only the selected payment')
  assert.ok(main[0].includes('Ravi') && main[0].includes('Somamangalam') && main[0].includes('Plot 12') && main[0].includes('Sample Broker'))
  assert.ok(rowsOf('Customers').some((r) => r.includes('Ravi')))
  assert.ok(rowsOf('Brokers').some((r) => r.includes('Sample Broker') && r.includes('9000000500')))
  const act = rowsOf('Payment activity')
  assert.ok(act.length >= 3 && act.some((r) => r.includes('Plot history')) && act.some((r) => r.includes('Customer timeline')), 'complete activity for the payment')
})

test('lead Send document: private links are recorded on the plot, the lead and the customer', async () => {
  const before = (await plotLog()).length
  const base = { documentIds: ['pd-1'], propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', recipient: { type: 'lead', leadId: 'lead-doc' } }
  assert.equal((await post('/document-shares/links', { ...base, documentIds: [] })).status, 400, 'nothing selected')
  assert.equal((await post('/document-shares/links', { ...base, plotNo: '13', plotUid: 'u13' })).status, 400, 'document of another plot')
  const r = await post('/document-shares/links', { ...base, channel: 'whatsapp', note: 'Hello' })
  assert.equal(r.status, 200)
  assert.ok(r.links[0].url.includes('/api/plot-documents/pd-1/shared?t=tok'))
  assert.equal(r.recipient.name, 'Kiran')
  const added = (await plotLog()).slice(before)
  assert.ok(added.some((a) => a.type === 'document' && a.leadId === 'lead-doc' && a.shareStatus === 'link'), 'plot history')
  const lead = (await db.collection('leads').find({ id: 'lead-doc' }).toArray())[0]
  assert.ok(lead.activity.some((a) => /Plot 12/.test(a.text)), 'lead activity')
  const history = await get('/document-shares?leadId=lead-doc')
  assert.ok(history.shares.some((x) => x.status === 'shared' && x.channel === 'whatsapp' && x.plotNo === '12'), 'in the lead sharing history')
  const cust = (await db.collection('customer_activity').find({ customerId: 'cust-kiran' }).toArray())
  assert.ok(cust.some((a) => a.type === 'whatsapp' && /Plot 12/.test(a.details)), 'customer timeline')
})

test('add lead with an optional plot; add customer with a project, plot and opening payment', async () => {
  // no plot: still fine
  const plain = await post('/leads', { name: 'Walk In', phone: '9876500010' })
  assert.equal(plain.status, 201)
  assert.equal(plain.lead.unit, 'Not allotted')
  // a plot that is not in the project is refused
  assert.equal((await post('/leads', { name: 'Bad Plot', phone: '9876500011', propertyId: 'ce-1', plotNo: '99' })).status, 400)
  const withPlot = await post('/leads', { name: 'Plot Lead', phone: '9876500012', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12' })
  assert.equal(withPlot.status, 201)
  assert.equal(withPlot.lead.unit, 'Plot 12')
  assert.equal(withPlot.lead.property, 'Somamangalam')
  S.plotLead = withPlot.lead
  assert.ok((await plotLog()).some((a) => a.leadId === withPlot.lead.id && /Lead added/.test(a.title)), 'on the plot history')

  // customer with a project and plot, and a payment on it
  const bad = await post('/customers', { name: 'Nope', phone: '9876500013', propertyId: 'ce-1', plotNo: '99' })
  assert.equal(bad.status, 400)
  const none = await post('/customers', { name: 'No Plot', phone: '9876500014' })
  assert.equal(none.status, 201)
  const c = await post('/customers', { name: 'Linked Cust', phone: '9876500015', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', payments: [{ amount: 7000, paidOn: '2026-09-01', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12', noteLabel: 'Receipt book', note: 'Book 4, page 9' }] })
  assert.equal(c.status, 201)
  assert.equal(c.customer.interests[0].plotNo, '12')
  const detail = await get(`/customers/${c.customer.id}`)
  assert.ok(detail.activity.some((a) => a.type === 'property' && /Plot 12/.test(a.title)), 'customer timeline shows the link')
  assert.equal(detail.payments[0].noteLabel, 'Receipt book')
  assert.ok((await plotLog()).some((a) => a.customerId === c.customer.id && /Customer linked/.test(a.title)), 'plot history shows the customer')
  assert.ok((await plotLog()).some((a) => a.type === 'payment' && a.customerName === 'Linked Cust'), 'the payment is on the plot too')
})

test('follow-ups and site visits are logged on the customer and on the plot', async () => {
  const id = S.plotLead.id
  const before = (await plotLog()).length
  const fu = await post(`/leads/${id}/followups`, { type: 'Call', when: 'Tomorrow, 11:00 am', note: 'Discuss price' })
  assert.equal(fu.status, 200)
  assert.equal(fu.followUp.plotNo, '12', 'the follow-up carries the lead plot')
  const toggled = await patch(`/leads/${id}/followups/${fu.followUp.id}/toggle`)
  assert.equal(toggled.status, 200)
  const added = (await plotLog()).slice(before)
  assert.ok(added.some((a) => /follow-up scheduled with Plot Lead/.test(a.title)), 'follow-up on the plot')
  assert.ok(added.some((a) => /completed/.test(a.title)), 'completion on the plot')
  const visit = await post('/visits', { leadId: id, date: '2026-12-20', time: '10:30 AM', propertyId: 'ce-1', plotUid: 'u12', plotNo: '12' })
  assert.equal(visit.status, 201)
  assert.equal(visit.visit.plotNo, '12')
  assert.ok((await plotLog()).some((a) => a.visitId === visit.visit.id && /Site visit/.test(a.title)), 'visit on the plot')
  const done = await patch(`/visits/${visit.visit.id}`, { status: 'Completed' })
  assert.equal(done.status, 200)
  assert.ok((await plotLog()).some((a) => /visited the plot/.test(a.title)), 'visit completion on the plot')
})

test('dropdown options can be renamed; land project sections, files and notes', async () => {
  const added = await post('/crm-options/leadSource', { value: 'Hoarding' })
  assert.equal(added.status, 201)
  const renamed = await patch('/crm-options/leadSource', { from: 'Hoarding', to: 'Hoardings' })
  assert.equal(renamed.status, 200)
  assert.ok(renamed.values.includes('Hoardings') && !renamed.values.includes('Hoarding'))
  assert.equal((await patch('/crm-options/leadSource', { from: 'Hoardings', to: 'Website' })).status, 409, 'no duplicate names')
  assert.equal((await patch('/crm-options/leadSource', { from: 'Nope', to: 'X' })).status, 404)
  assert.equal((await call('DELETE', '/crm-options/leadSource', { value: 'Hoardings' })).status, 200)

  const proj = (await post('/land/projects', { name: 'Test Land', status: 'Negotiation' })).project
  assert.ok(proj)
  const s1 = await post(`/land/projects/${proj.id}/sections`, { title: 'Phase 1' })
  assert.equal(s1.status, 201)
  assert.equal((await post(`/land/projects/${proj.id}/sections`, { title: 'phase 1' })).status, 409)
  assert.equal((await post(`/land/projects/${proj.id}/sections`, { title: '' })).status, 400)
  assert.equal((await patch(`/land/sections/${s1.section.id}`, { title: 'Phase 1 papers' })).section.title, 'Phase 1 papers')
  assert.equal((await post(`/land/projects/${proj.id}/files`, { title: 'x' })).status, 400, 'a file is needed')
  const files = await get(`/land/projects/${proj.id}/files`)
  assert.equal(files.sections.length, 1)

  const n1 = await post(`/land/projects/${proj.id}/notes`, { title: 'Owner call', note: 'Wants 5% more' })
  assert.equal(n1.status, 201)
  assert.equal((await post(`/land/projects/${proj.id}/notes`, { note: '' })).status, 400)
  assert.equal((await patch(`/land/project-notes/${n1.note.id}`, { note: 'Wants 4% more', pinned: true })).note.pinned, true)
  assert.equal((await get(`/land/projects/${proj.id}/notes`)).notes[0].note, 'Wants 4% more')
  assert.equal((await get(`/land/projects/${proj.id}`)).project.noteCount, 1)
  assert.equal((await del(`/land/project-notes/${n1.note.id}`)).status, 200)
  assert.equal((await del(`/land/sections/${s1.section.id}`)).status, 200)
})
