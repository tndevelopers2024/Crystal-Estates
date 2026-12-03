import { Router } from 'express'
import { getDb } from '../config/db.js'
import { readImage } from '../lib/media.js'

/** GET /api/media/:id — public website pictures uploaded from the CRM. */
const router = Router()

router.get('/:id', async (req, res) => {
  try {
    const found = await readImage(await getDb(), req.params.id)
    if (!found) return res.status(404).send('Not found')
    res.set('Content-Type', found.doc.mime)
    res.set('Content-Length', String(found.data.length))
    // a replaced picture gets a new id, so this one never changes
    res.set('Cache-Control', 'public, max-age=31536000, immutable')
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Cross-Origin-Resource-Policy', 'cross-origin')
    return res.end(found.data)
  } catch (err) {
    console.error('Media error:', err.message)
    return res.status(500).send('Could not load the image')
  }
})

export default router
