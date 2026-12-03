import { getApiUrl, getClientUrl } from './api'
import { resolveMediaUrl } from './plotUtils'
import { compressForUpload } from './plotDocumentsApi'

/** Website content managed from the CRM: news articles and project galleries. */
async function call(path, { method = 'GET', body, form } = {}) {
  const res = await fetch(getApiUrl(path), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: form || (body ? JSON.stringify(body) : undefined),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.success === false) {
    throw new Error(data.error || (res.status === 404 ? 'This needs the latest API server. Redeploy the server and try again.' : `Request failed (HTTP ${res.status})`))
  }
  return data
}

export const PICTURE_MAX_MB = 15

/** Returns an error message, or null if the picture can be uploaded. */
export function pictureProblem(file) {
  if (!file) return 'Choose a picture.'
  if (!/^image\/(jpe?g|png|webp)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) return `“${file.name}” is not a JPG, PNG or WebP picture.`
  if (file.size === 0) return `“${file.name}” is empty.`
  if (file.size > PICTURE_MAX_MB * 1024 * 1024) return `“${file.name}” is larger than ${PICTURE_MAX_MB} MB.`
  return null
}

async function pictureForm(file, fields = {}) {
  const packed = await compressForUpload(file)
  const form = new FormData()
  Object.entries(fields).forEach(([k, v]) => form.append(k, v))
  form.append('originalName', file.name)
  form.append('file', packed.file, packed.file.name)
  return form
}

/** Where a website picture can be loaded from inside the CRM. */
export function sitePictureUrl(src) {
  if (!src) return ''
  if (/^\/images\/(?!plots\/)/i.test(src)) return getClientUrl(src)
  return resolveMediaUrl(src)
}

export const listNews = () => call('/api/news/admin')
export const createNews = (article) => call('/api/news', { method: 'POST', body: article })
export const updateNews = (id, patch) => call(`/api/news/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch })
export const deleteNews = (id) => call(`/api/news/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const uploadNewsPicture = async (file) => call('/api/news/image', { method: 'POST', form: await pictureForm(file) })

const images = (projectId) => `/api/gallery/${encodeURIComponent(projectId)}/images`
export const listGallery = () => call('/api/gallery')
export const addGalleryPicture = async (projectId, file) => call(images(projectId), { method: 'POST', form: await pictureForm(file) })
export const replaceGalleryPicture = async (projectId, url, file) => call(images(projectId), { method: 'PUT', form: await pictureForm(file, { url }) })
export const updateGalleryPicture = (projectId, patch) => call(images(projectId), { method: 'PATCH', body: patch })
export const deleteGalleryPicture = (projectId, url) => call(images(projectId), { method: 'DELETE', body: { url } })
