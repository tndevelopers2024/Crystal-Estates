/**
 * Receipts, plot booking with an advance, plot payment status, the payment
 * statement export, website news and the project gallery.
 * Runs against an in-memory stand-in for Mongo, never the real database.
 *   npm run test:platform
 */
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import multer from 'multer'
import ExcelJS from 'exceljs'
import { makeDb } from './helpers/memdb.js'

const src = (p) => new URL(`../src/${p}`, import.meta.url).href
const db = makeDb()
const files = new Map()
const up = multer({ storage: multer.memoryStorage() })

mock.module(src('config/db.js'), { namedExports: { getDb: async () => db, getClient: async () => null, closeDb: async () => {} } })
mock.module(src('routes/plotDocuments.js'), {
  namedExports: {
    sniff: (b) => (b[0] === 0x89 ? { mime: 'image/png', ext: 'png' } : b.slice(0, 4).toString() === '%PDF' ? { mime: 'application/pdf', ext: 'pdf' } : null),
    cleanName: (v, ext) => `${String(v).replace(/\.\w+$/, '')}.${ext}`,
    single: up.single('file'),
    storeFile: async (_d, buf) => { const id = `f${files.size + 1}`; files.set(id, buf); return { fileId: id, encoding: null, storedSize: buf.length } },
    readPlotDocumentFile: async (_d, doc) => files.get(doc.fileId),
    dropFile: async (_d, id) => files.delete(id),
    sharedPathOf: () => '/x',
    findPlotDocuments: async () => [],
    propertyIdsOf: async (_d, id) => ({ ids: [id], name: 'Greens' }),
  },
})

const load = async (r) => (await import(src(`routes/${r}.js`))).default
const [customers, leads, plotActivity, receipts, news, gallery, media] = await Promise.all(['customers', 'leads', 'plotActivity', 'receipts', 'news', 'gallery', 'media'].map(load))
const { buildCustomerWorkbook } = await import(src('lib/customerExport.js'))
const { inWords } = await import(src('lib/receipt.js'))
const { ruleFor } = await import(src('lib/auth.js'))

const app = express()
app.use(express.json())
app.use((r, _s, n) => ((r.user = { name: 'Tester', email: 't@example.com' }), (r.role = { superAdmin: true, permissions: {} }), n()))
app.use('/api/customers', customers)
app.use('/api/leads', leads)
app.use('/api/plot-activity', plotActivity)
app.use('/api/receipts', receipts)
app.use('/api/news', news)
app.use('/api/gallery', gallery)
app.use('/api/media', media)
const server = app.listen(0)
const base = `http://127.0.0.1:${server.address().port}/api`
const call = async (method, p, body) => {
  const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, ...(await res.json().catch(() => ({}))) }
}
const get = (p) => call('GET', p)
const post = (p, b) => call('POST', p, b)
const patch = (p, b) => call('PATCH', p, b)
const del = (p, b) => call('DELETE', p, b)
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const sendFile = async (method, p, fields = {}, buf = PNG) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  fd.append('file', new Blob([buf]), 'a.png')
  const res = await fetch(base + p, { method, body: fd })
  return { status: res.status, ...(await res.json().catch(() => ({}))) }
}
test.after(() => server.close())

const S = {}
await db.collection('featured_plots').insertOne({
  id: 'ce-1', projectId: 'greens', name: 'Greens', location: 'Chennai', image: '/images/a.jpg', images: ['/images/a.jpg', '/images/b.jpg'],
  plots: [{ uid: 'u3', plotNo: '3', status: 'Available', area: '1,050 sq.ft', price: 977550 }, { uid: 'u4', plotNo: '4', status: 'Available', area: '978', price: 909540 }],
})
const P4 = { propertyId: 'ce-1', plotUid: 'u4', plotNo: '4' }
const ledgerOf = async (no) => (await get('/plot-activity/ledger?propertyId=ce-1')).plots.find((p) => p.plotNo === no)

test('booking a plot with an advance creates the customer, the payment and the plot position', async () => {
  assert.equal((await ledgerOf('4')).status, 'Available')
  const body = { ...P4, booking: { buyerName: 'Saira Banu', phone: '9000000004', totalPrice: 909540 }, advance: { amount: 50000, paidOn: '2026-01-26', mode: 'UPI' }, clientRequestId: 'req-1' }
  assert.equal((await post('/plot-activity/book', { ...body, advance: { amount: 999999 }, clientRequestId: 'big' })).status, 400, 'advance above the total')
  assert.equal((await post('/plot-activity/book', { ...body, booking: { buyerName: 'X', phone: '9000000099' }, clientRequestId: 'no-total' })).status, 400)
  const r = await post('/plot-activity/book', body)
  assert.equal(r.status, 201)
  S.customerId = r.customerId
  S.payment = r.payment
  assert.equal(r.plot.status, 'Partially Paid')
  assert.equal(r.plot.balance, 859540)
  assert.equal(r.payment.customerId, r.customerId)
  assert.equal(r.payment.plotNo, '4')
  const again = await post('/plot-activity/book', body)
  assert.equal(again.duplicate, true, 'a repeated submit does not pay twice')
  assert.equal((await db.collection('payments').find({}).toArray()).length, 1)
  assert.equal((await db.collection('customers').find({}).toArray()).length, 1)
  assert.equal((await db.collection('featured_plots').findOne({ id: 'ce-1' })).plots[1].status, 'Booked')
  assert.equal((await post('/plot-activity/book', { ...P4, booking: { buyerName: 'Other', phone: '9000000077', totalPrice: 909540 } })).status, 409, 'already booked')
})

test('plot payments add up to the agreed price and no further', async () => {
  const pay = (amount, extra = {}) => post(`/customers/${S.customerId}/payments`, { amount, paidOn: '2026-02-06', mode: 'Cash', ...P4, ...extra })
  assert.equal((await pay(900000)).status, 400, 'would overpay')
  const pending = await pay(100000, { status: 'Pending clearance' })
  assert.equal(pending.status, 201)
  let plot = await ledgerOf('4')
  assert.equal(plot.paid, 50000, 'pending money is not counted')
  assert.equal(plot.awaiting, 100000)
  const rest = await pay(859540)
  assert.equal(rest.status, 201)
  plot = await ledgerOf('4')
  assert.equal(plot.status, 'Fully Paid')
  assert.equal(plot.balance, 0)
  assert.equal((await patch(`/customers/${S.customerId}/payments/${pending.payment.id}`, { status: 'Received' })).status, 400, 'clearing it would overpay')
  assert.equal((await del(`/customers/${S.customerId}/payments/${rest.payment.id}`)).status, 200)
  assert.equal((await ledgerOf('4')).status, 'Partially Paid')
})

test('every payment has its own PDF receipt', async () => {
  const res = await fetch(`${base}/receipts/${S.payment.id}?download=1`)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'application/pdf')
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="CE-R-20260126-[0-9A-F]{8}\.pdf"/)
  const pdf = Buffer.from(await res.arrayBuffer()).toString('latin1')
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'))
  for (const t of ['PAYMENT RECEIPT', 'Saira Banu', 'Greens', 'Plot 4', 'Rs. 50,000', 'Rs. 9,09,540', 'Rs. 8,59,540']) assert.ok(pdf.includes(t), t)
  // the xref offsets point at the objects
  const xref = Number(/startxref\n(\d+)/.exec(pdf)[1])
  assert.equal(pdf.slice(xref, xref + 4), 'xref')
  const first = Number(pdf.slice(xref).split('\n')[3].split(' ')[0])
  assert.ok(pdf.slice(first).startsWith('1 0 obj'))
  const other = (await db.collection('payments').find({}).toArray()).find((p) => p.id !== S.payment.id)
  const second = await fetch(`${base}/receipts/${other.id}`)
  assert.notEqual(second.headers.get('content-disposition'), res.headers.get('content-disposition').replace('attachment', 'inline'), 'unique per payment')
  assert.equal((await fetch(`${base}/receipts/nope`)).status, 404)
  assert.equal(inWords(909540), 'Rupees Nine Lakh Nine Thousand Five Hundred Forty Only')
})

test('payment statement sheet: one block per customer and plot, a line per payment', async () => {
  const { workbook } = await buildCustomerWorkbook(db, { ids: [S.customerId], by: 'Tester' })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await workbook.xlsx.writeBuffer())
  assert.equal(wb.worksheets[0].name, 'Payment statement')
  const ws = wb.worksheets[0]
  const header = ws.getRow(4).values.slice(1)
  for (const h of ['Customer Name', 'Phone Number', 'Project Name', 'Plot Number', 'Total Plot Amount (₹)', 'Payment Status', 'Advance Amount Paid (₹)', 'Remaining Balance Due (₹)']) assert.ok(header.includes(h), h)
  const col = (h) => header.indexOf(h) + 1
  assert.equal(ws.getCell(5, col('Customer Name')).value, 'Saira Banu')
  assert.equal(String(ws.getCell(5, col('Plot Number')).value), '4')
  assert.equal(ws.getCell(5, col('Total Plot Amount (₹)')).value, 909540)
  assert.equal(ws.getCell(5, col('Rate (₹ / sq.ft)')).value, 930)
  assert.equal(ws.getCell(5, col('Advance Amount Paid (₹)')).value, 50000)
  assert.equal(ws.getCell(5, col('Remaining Balance Due (₹)')).value, 859540)
  assert.equal(ws.getCell(5, col('Payment Status')).value, 'Partially Paid')
  assert.equal(ws.getCell(5, col('Payment Date')).value, '26 January 2026')
  assert.match(ws.getCell(6, col('Payment Date')).value, /06 February 2026 \(Pending clearance\)/)
  assert.ok(ws.getCell(6, col('Customer Name')).isMerged, 'customer cells span the payment lines')
})

test('news: the website sees starting articles, then whatever the CRM publishes', async () => {
  const before = await get('/news')
  assert.equal(before.articles.length, 4)
  assert.equal(await db.collection('news_articles').countDocuments(), 0, 'reading the website writes nothing')
  const admin = await get('/news/admin')
  assert.equal(admin.articles.length, 4)
  assert.ok(admin.articles[0].body.includes('## '), 'existing articles are editable text')
  const draft = await post('/news', { title: 'New layout opens', body: 'Hello\n\n## Roads\n- wide\n\n<script>x</script>', status: 'draft' })
  assert.equal(draft.status, 201)
  assert.ok(!draft.article.content.includes('<script>'), 'text is escaped')
  assert.equal((await get(`/news/${draft.article.slug}`)).status, 404, 'drafts are not public')
  assert.equal((await patch(`/news/${draft.article.id}`, { status: 'published' })).status, 200)
  assert.equal((await get(`/news/${draft.article.slug}`)).article.title, 'New layout opens')
  assert.equal((await post('/news', { title: 'New layout opens', body: 'x', status: 'draft' })).status, 409, 'no duplicates')
  await patch(`/news/${draft.article.id}`, { publishAt: '2999-01-01' })
  assert.equal((await get('/news')).articles.length, 4, 'scheduled articles wait for their date')
  await patch(`/news/${admin.articles[0].id}`, { status: 'hidden' })
  assert.equal((await get('/news')).articles.length, 3)
  for (const a of (await get('/news/admin')).articles) assert.equal((await del(`/news/${a.id}`)).status, 200)
  assert.equal((await get('/news')).articles.length, 0, 'deleted articles stay deleted')
  const pic = await sendFile('POST', '/news/image')
  assert.equal(pic.status, 201)
  assert.equal((await fetch(base.replace(/\/api$/, '') + pic.url)).headers.get('content-type'), 'image/png')
  assert.equal((await sendFile('POST', '/news/image', {}, Buffer.from('%PDF-1.4 xxxxxxxx'))).status, 400)
})

test('gallery: upload, caption, cover, hide, replace and delete project pictures', async () => {
  const project = async () => (await get('/gallery')).projects[0]
  assert.deepEqual((await project()).images.map((i) => i.url), ['/images/a.jpg', '/images/b.jpg'])
  const add = await sendFile('POST', '/gallery/ce-1/images', { title: 'Gate', caption: 'Main gate' })
  assert.equal(add.status, 201)
  const url = add.url
  assert.equal(add.project.images[2].title, 'Gate')
  await patch('/gallery/ce-1/images', { url, cover: true })
  let stored = await db.collection('featured_plots').findOne({ id: 'ce-1' })
  assert.equal(stored.image, url)
  await patch('/gallery/ce-1/images', { url: '/images/b.jpg', hidden: true })
  stored = await db.collection('featured_plots').findOne({ id: 'ce-1' })
  assert.ok(!stored.images.includes('/images/b.jpg') && stored.hiddenImages.includes('/images/b.jpg'))
  const swapped = await sendFile('PUT', '/gallery/ce-1/images', { url })
  assert.equal(swapped.status, 200)
  assert.equal(swapped.project.images.find((i) => i.url === swapped.url).title, 'Gate', 'title and cover follow the new picture')
  assert.ok(swapped.project.images.find((i) => i.url === swapped.url).cover)
  assert.equal((await fetch(base.replace(/\/api$/, '') + url)).status, 404, 'the old upload is removed')
  const gone = await del('/gallery/ce-1/images', { url: '/images/a.jpg' })
  assert.deepEqual(gone.project.images.map((i) => i.url), [swapped.url])
  assert.equal((await del('/gallery/ce-1/images', { url: 'nope' })).status, 404)
})

test('access: the website reads news and pictures; changing them needs the CRM section', () => {
  assert.equal(ruleFor('GET', '/news'), 'public')
  assert.equal(ruleFor('GET', '/news/some-article'), 'public')
  assert.equal(ruleFor('GET', '/media/m-abc'), 'public')
  assert.deepEqual(ruleFor('GET', '/news/admin'), { any: [['news', 'view']] })
  assert.deepEqual(ruleFor('POST', '/news'), { any: [['news', 'edit']] })
  assert.deepEqual(ruleFor('DELETE', '/gallery/ce-1/images'), { any: [['gallery', 'edit']] })
  assert.notEqual(ruleFor('GET', '/receipts/pay-1'), 'public')
})
