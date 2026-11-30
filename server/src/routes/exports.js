import { Router } from 'express'
import ExcelJS from 'exceljs'
import { addSheet } from '../lib/landExport.js'
import { today } from '../lib/land.js'

/**
 * POST /api/exports/xlsx
 * Formats a table that is already on screen (reports, inventory, team performance…)
 * as the same professional workbook the other exports use: title block, styled
 * header with filters, frozen panes, real numbers and dates, rupee format, totals.
 *
 * Body: { title, filename?, scope?, columns: [{ header, key, type?, total?, width? }], rows: [{...}] }
 * The browser only sends the rows the user can already see.
 */
const router = Router()
const TYPES = new Set(['text', 'money', 'int', 'num', 'pct', 'date', 'datetime'])
const MAX_ROWS = 20000
const MAX_COLS = 40

const text = (v, max) => String(v ?? '').slice(0, max)
const safeName = (s) => text(s, 60).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-') || 'Export'

router.post('/xlsx', async (req, res) => {
  try {
    const b = req.body || {}
    const columns = (Array.isArray(b.columns) ? b.columns : []).slice(0, MAX_COLS).map((c, i) => ({
      header: text(c.header, 80) || `Column ${i + 1}`,
      key: `c${i}`,
      type: TYPES.has(c.type) && c.type !== 'text' ? c.type : undefined,
      total: Boolean(c.total),
      wrap: Boolean(c.wrap),
      width: Number(c.width) > 0 ? Math.min(Number(c.width), 60) : undefined,
    }))
    if (!columns.length) return res.status(400).json({ success: false, error: 'Nothing to export.' })
    const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, MAX_ROWS).map((r) => {
      const out = {}
      columns.forEach((c, i) => {
        const v = Array.isArray(r) ? r[i] : r?.[`c${i}`]
        out[c.key] = v === null || v === undefined ? '' : typeof v === 'number' || typeof v === 'boolean' ? v : text(v, 2000)
      })
      return out
    })

    const title = text(b.title, 80) || 'Report'
    const by = text(req.user?.name || req.user?.email, 80) || 'CRM user'
    const wb = new ExcelJS.Workbook()
    wb.creator = 'Crystal Estates CRM'
    wb.created = new Date()
    addSheet(wb, {
      name: title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report',
      title,
      subtitle: `Crystal Estates · ${text(b.scope, 120) || 'All records'} · Exported ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} by ${by} · ${rows.length} row${rows.length === 1 ? '' : 's'}`,
      columns,
      rows,
    })

    const filename = `${safeName(b.filename || title)}-${today()}.xlsx`
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.set('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`)
    res.set('Access-Control-Expose-Headers', 'Content-Disposition')
    res.set('Cache-Control', 'private, no-store')
    await wb.xlsx.write(res)
    return res.end()
  } catch (err) {
    console.error('Export error:', err.message)
    if (!res.headersSent) return res.status(500).json({ success: false, error: 'Could not build the Excel file.' })
    return undefined
  }
})

export default router
