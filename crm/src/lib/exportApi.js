import { getApiUrl } from './api'
import { downloadBlobUrl } from './landApi'

/**
 * Excel downloads. The workbook is always built by the server with the same
 * professional layout (title block, styled header with filters, frozen panes,
 * real numbers and dates, rupee format, totals).
 */

async function saveResponse(res, fallbackName) {
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || `Export failed (HTTP ${res.status})`)
  }
  const disposition = res.headers.get('content-disposition') || ''
  const m = /filename\*=UTF-8''([^;]+)/i.exec(disposition) || /filename="([^"]+)"/i.exec(disposition)
  const filename = m ? decodeURIComponent(m[1]) : fallbackName
  await downloadBlobUrl(URL.createObjectURL(await res.blob()), filename)
  return filename
}

/** Download a workbook the server builds from its own data, e.g. '/api/customers/export?status=active'. */
export async function downloadServerExcel(path, fallbackName) {
  return saveResponse(await fetch(getApiUrl(path)), fallbackName)
}

const MONEY_LABEL = /₹|\binr\b|amount|price|value|paid|received|pending|balance|revenue|commission|cost/i

/** Decide how a column should look in Excel from its values (override with `type`). */
function inferType(label, values) {
  const filled = values.filter((v) => v !== '' && v !== null && v !== undefined)
  if (!filled.length) return undefined
  if (filled.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    if (/%/.test(label)) return 'pct'
    if (MONEY_LABEL.test(label) && !/count|leads|plots|visits|no\./i.test(label)) return 'money'
    return filled.every(Number.isInteger) ? 'int' : 'num'
  }
  if (filled.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v))) return filled.some((v) => v.length > 10) ? 'datetime' : 'date'
  return undefined
}

/**
 * Export the rows of a table that is on screen.
 * columns: [{ label, value: key | (row) => value, type?, total?, wrap?, width? }]
 * Pass real numbers and ISO dates (yyyy-mm-dd) so Excel can sort, filter and add them up.
 */
export async function exportTableExcel({ title, filename, scope, columns, rows }) {
  const read = (c, r) => (typeof c.value === 'function' ? c.value(r) : r[c.value])
  const matrix = rows.map((r) => columns.map((c) => read(c, r)))
  const payload = {
    title,
    filename: filename || title,
    scope,
    columns: columns.map((c, i) => ({
      header: c.label,
      type: c.type || inferType(c.label, matrix.map((row) => row[i])),
      total: c.total ?? undefined,
      wrap: c.wrap,
      width: c.width,
    })),
    rows: matrix,
  }
  const res = await fetch(getApiUrl('/api/exports/xlsx'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
  return saveResponse(res, `${filename || title}.xlsx`)
}
