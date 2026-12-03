import { getApiUrl } from './api'
import { downloadBlobUrl } from './landApi'

/** PDF receipts. The server builds each one from the live payment records. */
async function fetchReceipt(paymentId) {
  const res = await fetch(getApiUrl(`/api/receipts/${encodeURIComponent(paymentId)}`))
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error || (res.status === 404 ? 'Receipts need the latest API server. Redeploy the server and try again.' : `Could not create the receipt (HTTP ${res.status})`))
  }
  const disposition = res.headers.get('content-disposition') || ''
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] || `receipt-${paymentId}.pdf`
  return { url: URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: 'application/pdf' })), filename }
}

export async function downloadReceipt(paymentId) {
  const { url, filename } = await fetchReceipt(paymentId)
  await downloadBlobUrl(url, filename)
  return filename
}

export async function printReceipt(paymentId) {
  // Phones can't print a hidden frame: they get the PDF in a tab (opened now, so it isn't blocked)
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  const tab = mobile ? window.open('', '_blank') : null
  let receipt
  try {
    receipt = await fetchReceipt(paymentId)
  } catch (err) {
    tab?.close()
    throw err
  }
  if (mobile) {
    if (tab) tab.location.href = receipt.url
    else window.location.href = receipt.url
    return
  }
  document.getElementById('ce-print-frame')?.remove()
  const frame = document.createElement('iframe')
  frame.id = 'ce-print-frame'
  frame.title = 'Receipt to print'
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '1px', height: '1px', border: '0', opacity: '0' })
  frame.onload = () => {
    try {
      frame.contentWindow.focus()
      frame.contentWindow.print()
    } catch {
      window.open(receipt.url, '_blank')
    }
  }
  frame.src = receipt.url
  document.body.appendChild(frame)
}
