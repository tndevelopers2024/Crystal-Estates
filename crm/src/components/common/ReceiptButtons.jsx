import React, { useState } from 'react'
import { Download, Printer, Loader2 } from 'lucide-react'
import { downloadReceipt, printReceipt } from '../../lib/receiptsApi'
import { useDialog } from '../../context/DialogContext'

/** Download and print the PDF receipt of one payment. `labelled` shows text next to the icons. */
export default function ReceiptButtons({ paymentId, labelled = false, className = '' }) {
  const { alert } = useDialog()
  const [busy, setBusy] = useState('')
  if (!paymentId) return null

  const run = async (kind, e) => {
    e.stopPropagation()
    setBusy(kind)
    try {
      await (kind === 'print' ? printReceipt(paymentId) : downloadReceipt(paymentId))
    } catch (err) {
      await alert({ title: 'Receipt not available', message: err.message, confirmText: 'OK', type: 'info' })
    } finally {
      setBusy('')
    }
  }
  const cls = labelled
    ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-bold hover:border-[#0F3D2E] hover:text-[#0F3D2E] disabled:opacity-50'
    : 'p-1.5 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-[#E2EDE8] disabled:opacity-50'
  return (
    <span className={`inline-flex items-center ${labelled ? 'gap-2' : 'gap-0.5'} ${className}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={cls} onClick={(e) => run('download', e)} disabled={Boolean(busy)} aria-label="Download receipt (PDF)" title="Download receipt (PDF)">
        {busy === 'download' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
        {labelled && 'Receipt'}
      </button>
      <button type="button" className={cls} onClick={(e) => run('print', e)} disabled={Boolean(busy)} aria-label="Print receipt" title="Print receipt">
        {busy === 'print' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
        {labelled && 'Print'}
      </button>
    </span>
  )
}
