import { Router } from 'express'
import { getDb } from '../config/db.js'
import { requireUser } from '../lib/auth.js'
import { receiptData, renderReceipt } from '../lib/receipt.js'

/** PDF receipts for payment records (signed-in CRM users; access rule in lib/auth.js). */
const router = Router()
router.use(requireUser)

/** GET /api/receipts/:paymentId[?download=1] */
router.get('/:paymentId', async (req, res) => {
  try {
    const data = await receiptData(await getDb(), req.params.paymentId)
    if (!data) return res.status(404).json({ success: false, error: 'Payment not found' })
    const pdf = renderReceipt(data)
    const filename = `${data.number}.pdf`
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Length', String(pdf.length))
    res.set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${filename}"`)
    res.set('Access-Control-Expose-Headers', 'Content-Disposition')
    res.set('Cache-Control', 'private, no-store')
    return res.end(pdf)
  } catch (err) {
    console.error('Receipt error:', err.message)
    return res.status(500).json({ success: false, error: 'Could not create the receipt.' })
  }
})

export default router
