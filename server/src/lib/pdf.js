/**
 * A very small PDF writer: A4 pages with text, lines and filled boxes, using the
 * Helvetica fonts every PDF reader has. Enough for receipts, with no extra
 * library to install on the server. Text outside Latin-1 shows as "?".
 */

export const A4 = { w: 595.28, h: 841.89 }

// Helvetica character widths (units per 1000) for codes 32..126
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]

export const clean = (v) =>
  String(v ?? '')
    .replace(/₹\s*/g, 'Rs. ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[•]/g, '·')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '?')

export function textWidth(s, size, bold = false) {
  let units = 0
  for (const ch of clean(s)) {
    const code = ch.charCodeAt(0)
    units += code >= 32 && code <= 126 ? W[code - 32] : 556
  }
  return ((units * size) / 1000) * (bold ? 1.06 : 1)
}

/** Shorten text with "..." so it fits the width. */
export function fit(s, width, size, bold = false) {
  let t = clean(s)
  if (textWidth(t, size, bold) <= width) return t
  while (t.length > 1 && textWidth(`${t}...`, size, bold) > width) t = t.slice(0, -1)
  return `${t}...`
}

/** Break text into lines no wider than `width`. */
export function wrap(s, width, size, bold = false, maxLines = 4) {
  const words = clean(s).split(' ').filter(Boolean)
  const lines = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (textWidth(next, size, bold) <= width) line = next
    else {
      if (line) lines.push(line)
      line = w
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) lines.splice(maxLines - 1, lines.length, `${lines.slice(maxLines - 1).join(' ')}`)
  return lines.map((l) => fit(l, width, size, bold))
}

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ')
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
const n = (v) => Number(v).toFixed(2)

/** Coordinates are measured from the top-left corner, in points. */
export function createPdf() {
  const pages = []
  let ops = null
  const addPage = () => {
    ops = []
    pages.push(ops)
  }
  addPage()
  return {
    addPage,
    text(s, x, y, { size = 10, bold = false, color = '#1f2937', align = 'left' } = {}) {
      const t = clean(s)
      if (!t) return
      const w = textWidth(t, size, bold)
      const px = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${n(px)} ${n(A4.h - y)} Td (${esc(t)}) Tj ET`)
    },
    box(x, y, w, h, { fill, stroke, lineWidth = 0.8 } = {}) {
      const rect = `${n(x)} ${n(A4.h - y - h)} ${n(w)} ${n(h)} re`
      if (fill) ops.push(`${rgb(fill)} rg ${rect} f`)
      if (stroke) ops.push(`${rgb(stroke)} RG ${lineWidth} w ${rect} S`)
    },
    line(x1, y1, x2, y2, { color = '#d5dcd8', lineWidth = 0.8 } = {}) {
      ops.push(`${rgb(color)} RG ${lineWidth} w ${n(x1)} ${n(A4.h - y1)} m ${n(x2)} ${n(A4.h - y2)} l S`)
    },
    toBuffer({ title = 'Document' } = {}) {
      const objects = []
      const add = (body) => objects.push(body) // object number = index + 1
      add('<< /Type /Catalog /Pages 2 0 R >>')
      add(null) // pages tree, filled in below
      add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
      add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
      add(`<< /Title (${esc(clean(title))}) /Producer (Crystal Estates CRM) >>`)
      const kids = []
      for (const content of pages) {
        const stream = content.join('\n')
        add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
        const contentNo = objects.length
        add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNo} 0 R >>`)
        kids.push(`${objects.length} 0 R`)
      }
      objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`

      let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
      const offsets = []
      objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(out, 'latin1'))
        out += `${i + 1} 0 obj\n${body}\nendobj\n`
      })
      const xref = Buffer.byteLength(out, 'latin1')
      out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
      out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`
      return Buffer.from(out, 'latin1')
    },
  }
}
