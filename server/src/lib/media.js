import crypto from 'crypto'
import { storeFile, dropFile, readPlotDocumentFile, sniff, cleanName } from '../routes/plotDocuments.js'

/**
 * Website pictures uploaded from the CRM (news and project gallery).
 * The bytes live in MongoDB (GridFS), not on the server's disk, so they survive
 * redeploys of the live site. They are served publicly at /api/media/:id.
 */
export const MEDIA = 'media_files'

const isWebp = (b) => b.length > 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP'

export function imageType(buf) {
  if (!buf?.length) return null
  if (isWebp(buf)) return { mime: 'image/webp', ext: 'webp' }
  const t = sniff(buf)
  return t && t.mime.startsWith('image/') ? t : null
}

/** Store an uploaded picture. Returns { url } or { error }. */
export async function saveImage(db, file, { originalName = '', actor = null } = {}) {
  const type = imageType(file?.buffer)
  if (!type) return { error: 'Choose a JPG, PNG or WebP image.' }
  const name = cleanName(originalName || file.originalname || 'image', type.ext)
  const stored = await storeFile(db, file.buffer, name, type.mime)
  const id = `m-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`
  await db.collection(MEDIA).insertOne({ id, name, mime: type.mime, size: file.buffer.length, fileId: stored.fileId, encoding: stored.encoding, createdAt: new Date(), by: actor })
  return { id, url: `/api/media/${id}` }
}

export const mediaIdOf = (url) => /^\/api\/media\/([\w-]+)$/.exec(String(url || ''))?.[1] || null

export async function readImage(db, id) {
  const doc = await db.collection(MEDIA).findOne({ id })
  return doc ? { doc, data: await readPlotDocumentFile(db, doc) } : null
}

/** Delete an uploaded picture once nothing on the website uses it. Other URLs are left alone. */
export async function releaseImage(db, url) {
  const id = mediaIdOf(url)
  if (!id) return false
  const [inNews, inProjects] = await Promise.all([
    db.collection('news_articles').countDocuments({ image: url }),
    db.collection('featured_plots').countDocuments({ $or: [{ images: url }, { gallery: url }, { image: url }, { hiddenImages: url }] }),
  ])
  if (inNews || inProjects) return false
  const doc = await db.collection(MEDIA).findOneAndDelete({ id })
  if (doc?.fileId) await dropFile(db, doc.fileId)
  return Boolean(doc)
}
