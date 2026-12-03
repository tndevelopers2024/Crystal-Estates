import { Router } from 'express'
import { getDb } from '../config/db.js'
import { single } from './plotDocuments.js'
import { saveImage, releaseImage } from '../lib/media.js'

/**
 * The pictures of each project as the website shows them.
 *
 * They live on the project record itself (`images` / `gallery` and the cover
 * `image`), which the website reads, so a change here is on the website at once.
 * `galleryMeta` holds titles and captions; `hiddenImages` keeps pictures taken
 * off the website without deleting them.
 */
const router = Router()
const MAX_IMAGES = 60

const norm = (v) => (v === undefined || v === null ? '' : String(v).trim())
const actorOf = (req) => ({ name: norm(req.user?.name).slice(0, 120) || 'CRM user', email: norm(req.user?.email).slice(0, 160) })
const strings = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.trim()) : [])
const query = (id) => ({ $or: [{ id }, { projectId: id }] })

/** The same list, in the same order, the website builds. */
const visibleOf = (p) => [...new Set([...strings(p.images), ...strings(p.gallery), ...strings([p.image])])].filter((u) => !strings(p.hiddenImages).includes(u))
const metaOf = (p, url) => (Array.isArray(p.galleryMeta) ? p.galleryMeta.find((m) => m.url === url) : null) || {}

function shape(p) {
  const visible = visibleOf(p)
  const cover = visible.includes(p.image) ? p.image : visible[0] || ''
  const item = (url) => ({ url, title: metaOf(p, url).title || '', caption: metaOf(p, url).caption || '', cover: url === cover })
  return {
    id: p.id || p.projectId,
    name: p.name || p.projectName || 'Project',
    slug: p.slug || p.layoutSlug || '',
    location: p.location || [p.village, p.district].filter(Boolean).join(', '),
    images: visible.map(item),
    hidden: strings(p.hiddenImages).map((url) => ({ ...item(url), cover: false })),
  }
}

async function save(db, p, { visible, hidden = strings(p.hiddenImages), meta = p.galleryMeta || [], cover = p.image, removed = [] }) {
  const set = {
    images: visible,
    gallery: visible,
    image: visible.includes(cover) ? cover : visible[0] || '',
    hiddenImages: hidden,
    galleryMeta: meta.filter((m) => visible.includes(m.url) || hidden.includes(m.url)),
    // Deleted pictures, so the website's built-in gallery list drops them too
    removedImages: [...new Set([...strings(p.removedImages), ...removed])].filter((u) => !visible.includes(u) && !hidden.includes(u)).slice(-200),
    updatedAt: new Date(),
  }
  await db.collection('featured_plots').updateOne(p.id ? { id: p.id } : { projectId: p.projectId }, { $set: set })
  return shape({ ...p, ...set })
}

const withMeta = (meta, url, patch) => [...(meta || []).filter((m) => m.url !== url), { ...((meta || []).find((m) => m.url === url) || {}), ...patch, url }]

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res)
  } catch (err) {
    console.error('Gallery API:', err.message)
    if (!res.headersSent) res.status(500).json({ success: false, error: 'Something went wrong. Please try again.' })
  }
}
const fail = (res, error, status = 400) => res.status(status).json({ success: false, error })

async function load(req, res) {
  const db = await getDb()
  const project = await db.collection('featured_plots').findOne(query(req.params.projectId), { projection: { _id: 0 } })
  if (!project) {
    fail(res, 'Project not found.', 404)
    return null
  }
  return { db, project }
}

router.get('/', wrap(async (req, res) => {
  const db = await getDb()
  const projects = await db.collection('featured_plots').find({}, { projection: { _id: 0, id: 1, projectId: 1, name: 1, projectName: 1, slug: 1, layoutSlug: 1, location: 1, village: 1, district: 1, image: 1, images: 1, gallery: 1, galleryMeta: 1, hiddenImages: 1 } }).toArray()
  res.json({ success: true, projects: projects.map(shape).sort((a, b) => a.name.localeCompare(b.name)) })
}))

router.post('/:projectId/images', single, wrap(async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { db, project } = found
  const visible = visibleOf(project)
  if (visible.length + strings(project.hiddenImages).length >= MAX_IMAGES) return fail(res, `A project can hold up to ${MAX_IMAGES} pictures. Delete some first.`)
  const saved = await saveImage(db, req.file, { originalName: req.body?.originalName, actor: actorOf(req) })
  if (saved.error) return fail(res, saved.error)
  const title = norm(req.body?.title).slice(0, 120)
  const caption = norm(req.body?.caption).slice(0, 300)
  const meta = title || caption ? withMeta(project.galleryMeta, saved.url, { title, caption }) : project.galleryMeta || []
  res.status(201).json({ success: true, url: saved.url, project: await save(db, project, { visible: [...visible, saved.url], meta }) })
}))

/** PATCH { url, title?, caption?, hidden?, cover?, move?: -1 | 1 } */
router.patch('/:projectId/images', wrap(async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { db, project } = found
  const b = req.body || {}
  const url = norm(b.url)
  let visible = visibleOf(project)
  let hidden = strings(project.hiddenImages)
  if (!visible.includes(url) && !hidden.includes(url)) return fail(res, 'That picture is no longer in this project.', 404)
  let meta = project.galleryMeta || []
  if (b.title !== undefined || b.caption !== undefined) {
    meta = withMeta(meta, url, { ...(b.title !== undefined ? { title: norm(b.title).slice(0, 120) } : {}), ...(b.caption !== undefined ? { caption: norm(b.caption).slice(0, 300) } : {}) })
  }
  if (b.hidden === true && visible.includes(url)) {
    visible = visible.filter((u) => u !== url)
    hidden = [...hidden, url]
  } else if (b.hidden === false && hidden.includes(url)) {
    hidden = hidden.filter((u) => u !== url)
    visible = [...visible, url]
  }
  if (b.move === -1 || b.move === 1) {
    const i = visible.indexOf(url)
    const j = i + b.move
    if (i >= 0 && j >= 0 && j < visible.length) [visible[i], visible[j]] = [visible[j], visible[i]]
  }
  if (b.cover === true && !visible.includes(url)) return fail(res, 'Show the picture on the website before making it the cover.')
  const cover = b.cover === true ? url : project.image
  res.json({ success: true, project: await save(db, project, { visible, hidden, meta, cover }) })
}))

/** PUT multipart { file, url } — swap a picture for a new one, keeping its place, title and cover. */
router.put('/:projectId/images', single, wrap(async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { db, project } = found
  const url = norm(req.body?.url)
  const visible = visibleOf(project)
  const hidden = strings(project.hiddenImages)
  if (!visible.includes(url) && !hidden.includes(url)) return fail(res, 'That picture is no longer in this project.', 404)
  const saved = await saveImage(db, req.file, { originalName: req.body?.originalName, actor: actorOf(req) })
  if (saved.error) return fail(res, saved.error)
  const swap = (list) => list.map((u) => (u === url ? saved.url : u))
  const meta = (project.galleryMeta || []).map((m) => (m.url === url ? { ...m, url: saved.url } : m))
  const next = await save(db, project, { visible: swap(visible), hidden: swap(hidden), meta, cover: project.image === url ? saved.url : project.image, removed: [url] })
  await releaseImage(db, url)
  res.json({ success: true, url: saved.url, project: next })
}))

router.delete('/:projectId/images', wrap(async (req, res) => {
  const found = await load(req, res)
  if (!found) return
  const { db, project } = found
  const url = norm(req.body?.url)
  const visible = visibleOf(project)
  const hidden = strings(project.hiddenImages)
  if (!visible.includes(url) && !hidden.includes(url)) return fail(res, 'That picture is no longer in this project.', 404)
  const next = await save(db, project, { visible: visible.filter((u) => u !== url), hidden: hidden.filter((u) => u !== url), removed: [url] })
  await releaseImage(db, url)
  res.json({ success: true, project: next })
}))

export default router
