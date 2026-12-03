import { Router } from 'express'
import crypto from 'crypto'
import { getDb } from '../config/db.js'
import { single } from './plotDocuments.js'
import { saveImage, releaseImage } from '../lib/media.js'
import { newsArticles as startingArticles } from '../data/newsSeed.js'

/**
 * Website news, managed from the CRM.
 *
 * The articles the website launched with are the starting content: the website
 * shows them until the News page is first opened in the CRM, which copies them
 * into the database so they can be edited, hidden or deleted like any other.
 *
 * Public: GET /api/news and /api/news/:slug (published articles only).
 * CRM:    GET /api/news/admin, POST, PATCH, DELETE, POST /api/news/image.
 */
const router = Router()
const COLLECTION = 'news_articles'
const META = 'site_content'
export const NEWS_STATUSES = ['draft', 'published', 'hidden']
const DEFAULT_IMAGE = '/images/hero-estate.jpg'

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')

/** The editor's simple writing format → safe HTML. Blank line = new paragraph, "## " = heading, "- " = list. */
export function bodyToHtml(body) {
  return norm(body)
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
      const out = []
      let list = []
      let para = []
      const flush = () => {
        if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`)
        if (para.length) out.push(`<p>${para.map(inline).join('<br/>')}</p>`)
        list = []
        para = []
      }
      for (const l of lines) {
        if (/^##\s+/.test(l)) {
          flush()
          out.push(`<h3>${inline(l.replace(/^##\s+/, ''))}</h3>`)
        } else if (/^-\s+/.test(l)) {
          if (para.length) flush()
          list.push(l.replace(/^-\s+/, ''))
        } else {
          if (list.length) flush()
          para.push(l)
        }
      }
      flush()
      return out.join('')
    })
    .join('\n')
}

export function htmlToBody(html) {
  return String(html || '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, '\n\n## $1\n\n')
    .replace(/<li[^>]*>(.*?)<\/li>/gi, '\n- $1')
    .replace(/<\/(ul|ol|p|div)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(strong|b)>(.*?)<\/\1>/gi, '**$2**')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const slugify = (s) => norm(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'article'
const readTimeOf = (body) => `${Math.max(1, Math.round(norm(body).split(/\s+/).filter(Boolean).length / 200))} min read`
const dateLabel = (d) => new Date(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' })
const actorOf = (req) => ({ name: norm(req.user?.name).slice(0, 120) || 'CRM user', email: norm(req.user?.email).slice(0, 160) })

const starting = () =>
  startingArticles.map((a) => {
    const publishAt = new Date(a.date)
    return {
      id: a.id, slug: a.slug, title: a.title, excerpt: a.excerpt || '', category: a.category || 'News', author: a.author || 'Crystal Estates',
      readTime: a.readTime || readTimeOf(a.content), image: a.image || DEFAULT_IMAGE,
      content: norm(a.content), body: htmlToBody(a.content), status: 'published',
      publishAt: Number.isNaN(publishAt.getTime()) ? new Date() : publishAt,
      createdAt: new Date(), updatedAt: new Date(),
    }
  })

const isManaged = async (db) => Boolean(await db.collection(META).findOne({ key: 'news' }))

async function ensureManaged(db) {
  if (await isManaged(db)) return
  for (const a of starting()) if (!(await db.collection(COLLECTION).findOne({ slug: a.slug }))) await db.collection(COLLECTION).insertOne(a)
  await db.collection(META).updateOne({ key: 'news' }, { $set: { key: 'news', startedAt: new Date() } }, { upsert: true })
}

const publicShape = (a) => ({
  id: a.id, slug: a.slug, title: a.title, excerpt: a.excerpt, category: a.category, author: a.author,
  readTime: a.readTime, image: a.image || DEFAULT_IMAGE, content: a.content, publishAt: a.publishAt, date: dateLabel(a.publishAt), updatedAt: a.updatedAt,
})

async function published(db) {
  const all = (await isManaged(db)) ? await db.collection(COLLECTION).find({ status: 'published' }, { projection: { _id: 0 } }).toArray() : starting()
  const now = Date.now()
  return all.filter((a) => new Date(a.publishAt).getTime() <= now).sort((a, b) => new Date(b.publishAt) - new Date(a.publishAt))
}

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res)
  } catch (err) {
    console.error('News API:', err.message)
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' })
  }
}
const fail = (res, error, status = 400) => res.status(status).json({ success: false, error })

router.get('/', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({ success: true, articles: (await published(await getDb())).map(publicShape) })
}))

router.get('/admin', wrap(async (req, res) => {
  const db = await getDb()
  await ensureManaged(db)
  const articles = await db.collection(COLLECTION).find({}, { projection: { _id: 0 } }).sort({ publishAt: -1 }).toArray()
  res.json({ success: true, articles })
}))

router.post('/image', single, wrap(async (req, res) => {
  const r = await saveImage(await getDb(), req.file, { originalName: req.body?.originalName, actor: actorOf(req) })
  if (r.error) return fail(res, r.error)
  res.status(201).json({ success: true, url: r.url })
}))

async function readArticle(db, body, existing = null) {
  const pick = (k) => (body[k] !== undefined ? body[k] : existing?.[k])
  const title = norm(pick('title')).slice(0, 180)
  if (!title) return { error: 'Enter the headline.' }
  const status = norm(pick('status')) || 'draft'
  if (!NEWS_STATUSES.includes(status)) return { error: 'Choose draft, published or hidden.' }
  const bodyChanged = body.body !== undefined && body.body !== existing?.body
  const text = norm(pick('body')).slice(0, 40000)
  const content = !existing || bodyChanged ? bodyToHtml(text) : existing.content
  if (status === 'published' && !text) return { error: 'Write the article before publishing it.' }
  const when = pick('publishAt') ? new Date(pick('publishAt')) : new Date()
  if (Number.isNaN(when.getTime())) return { error: 'Choose a valid publish date.' }
  const image = norm(pick('image')) || DEFAULT_IMAGE
  if (!/^(\/(images|api\/media)\/|https:\/\/)/.test(image)) return { error: 'Choose a picture uploaded here.' }
  const others = await db.collection(COLLECTION).find({}, { projection: { _id: 0, id: 1, slug: 1, title: 1 } }).toArray()
  if (others.some((o) => o.id !== existing?.id && norm(o.title).toLowerCase() === title.toLowerCase())) return { error: 'An article with this headline already exists.', status: 409 }
  let slug = existing?.slug
  if (!slug) {
    slug = slugify(title)
    if (others.some((o) => o.slug === slug) || slug === 'admin' || slug === 'image') slug = `${slug}-${crypto.randomBytes(3).toString('hex')}`
  }
  const plain = htmlToBody(content).replace(/^(##|-) /gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  return {
    value: {
      slug, title, status, body: text, content, image, publishAt: when,
      excerpt: norm(pick('excerpt')).slice(0, 400) || (plain.length > 180 ? `${plain.slice(0, 177)}...` : plain),
      category: norm(pick('category')).slice(0, 60) || 'News',
      author: norm(pick('author')).slice(0, 100) || 'Crystal Estates',
      readTime: readTimeOf(text || plain),
    },
  }
}

router.post('/', wrap(async (req, res) => {
  const db = await getDb()
  await ensureManaged(db)
  const r = await readArticle(db, req.body || {})
  if (r.error) return fail(res, r.error, r.status)
  const article = { id: `news-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`, ...r.value, createdAt: new Date(), updatedAt: new Date(), createdBy: actorOf(req) }
  await db.collection(COLLECTION).insertOne({ ...article })
  res.status(201).json({ success: true, article })
}))

router.patch('/:id', wrap(async (req, res) => {
  const db = await getDb()
  await ensureManaged(db)
  const existing = await db.collection(COLLECTION).findOne({ id: req.params.id }, { projection: { _id: 0 } })
  if (!existing) return fail(res, 'Article not found.', 404)
  const r = await readArticle(db, req.body || {}, existing)
  if (r.error) return fail(res, r.error, r.status)
  await db.collection(COLLECTION).updateOne({ id: existing.id }, { $set: { ...r.value, updatedAt: new Date(), updatedBy: actorOf(req) } })
  if (existing.image !== r.value.image) await releaseImage(db, existing.image)
  res.json({ success: true, article: await db.collection(COLLECTION).findOne({ id: existing.id }, { projection: { _id: 0 } }) })
}))

router.delete('/:id', wrap(async (req, res) => {
  const db = await getDb()
  await ensureManaged(db)
  const existing = await db.collection(COLLECTION).findOne({ id: req.params.id })
  if (!existing) return fail(res, 'Article not found.', 404)
  await db.collection(COLLECTION).deleteOne({ id: existing.id })
  await releaseImage(db, existing.image)
  res.json({ success: true })
}))

router.get('/:slug', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const article = (await published(await getDb())).find((a) => a.slug === req.params.slug)
  if (!article) return fail(res, 'Article not found.', 404)
  res.json({ success: true, article: publicShape(article) })
}))

export default router
