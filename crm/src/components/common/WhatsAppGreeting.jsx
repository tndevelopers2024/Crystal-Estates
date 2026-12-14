import React, { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import WhatsAppIcon from './WhatsAppIcon'
import { formatRupees } from '../../lib/plotUtils'

/** Normalize a phone number to WhatsApp digits (defaults 10-digit Indian numbers to 91). */
export function formatWhatsAppPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = `91${d}`
  return d.length >= 11 && d.length <= 15 ? d : null
}

/** Build a wa.me URL for desktop & mobile WhatsApp with pre-filled message. */
export function buildWhatsAppUrl(phone, message) {
  const num = formatWhatsAppPhone(phone)
  const text = encodeURIComponent(String(message || '').trim())
  return num ? `https://wa.me/${num}?text=${text}` : `https://wa.me/?text=${text}`
}

/** Open WhatsApp in a new tab/window without interrupting the current CRM flow. */
export function openWhatsAppMessage(phone, message) {
  if (typeof window === 'undefined' || !String(message || '').trim()) return false
  window.open(buildWhatsAppUrl(phone, message), '_blank', 'noopener,noreferrer')
  return true
}

/** Default greeting message for payment confirmation. */
export function defaultPaymentGreeting({
  customerName,
  amount,
  propertyName,
  plotNo,
  paymentFor,
  paidOn,
  referenceNo,
}) {
  const name = String(customerName || '').trim() || 'Customer'
  const num = Number(String(amount ?? '').replace(/,/g, ''))
  const amtText = Number.isFinite(num) && num > 0 ? formatRupees(num) : null
  const propLine = [propertyName, plotNo ? `Plot ${plotNo}` : ''].filter(Boolean).join(' · ')
  return [
    `Hello ${name},`,
    '',
    'Thank you for your payment with Crystal Estates!',
    '',
    'Payment Details:',
    propLine ? `- Property: ${propLine}` : null,
    paymentFor ? `- Payment For: ${paymentFor}` : null,
    amtText ? `- Amount: ${amtText}` : null,
    paidOn ? `- Date: ${paidOn}` : null,
    referenceNo ? `- Ref No.: ${referenceNo}` : null,
    '',
    'We appreciate your trust in us!',
  ]
    .filter((l) => l !== null)
    .join('\n')
}

/** Default greeting message for document sharing. */
export function defaultDocumentGreeting({
  customerName,
  documentTitle,
  propertyName,
  plotNo,
  shareUrl,
}) {
  const name = String(customerName || '').trim() || 'Customer'
  const propLine = [propertyName, plotNo ? `Plot ${plotNo}` : ''].filter(Boolean).join(' · ')
  return [
    `Hello ${name},`,
    '',
    'Greetings from Crystal Estates! Please find your document details below:',
    documentTitle ? `- Document: ${documentTitle}` : null,
    propLine ? `- Property: ${propLine}` : null,
    shareUrl ? `- View / Download: ${shareUrl}` : null,
    '',
    'Feel free to reach out if you have any questions.',
  ]
    .filter((l) => l !== null)
    .join('\n')
}

/**
 * Optional WhatsApp greeting toggle + editable message box.
 * Auto-syncs with defaultMessage until the user customizes the text.
 */
export default function WhatsAppGreetingBox({
  enabled,
  onToggle,
  message,
  onMessageChange,
  defaultMessage,
  phone,
  customerName,
  label = 'Send WhatsApp greeting to customer',
  hint = 'Optional — opens WhatsApp with this message after saving.',
}) {
  const [customized, setCustomized] = useState(false)

  useEffect(() => {
    if (!customized) {
      onMessageChange(defaultMessage)
    }
  }, [defaultMessage, customized, onMessageChange])

  const formatted = formatWhatsAppPhone(phone)

  return (
    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-800 select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onToggle(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 accent-[#25D366]"
          />
          <WhatsAppIcon className="w-4 h-4 text-[#16A34A] shrink-0" />
          <span>{label}</span>
        </label>
        <span className="text-[11px] font-medium text-slate-500">
          {formatted
            ? `To ${customerName ? `${customerName} · ` : ''}${phone}`
            : 'No number on record (pick in WhatsApp)'}
        </span>
      </div>

      {enabled && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">{hint}</span>
            {customized && (
              <button
                type="button"
                onClick={() => {
                  setCustomized(false)
                  onMessageChange(defaultMessage)
                }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F3D2E] hover:underline shrink-0"
              >
                <RotateCcw className="w-3 h-3" /> Reset default
              </button>
            )}
          </div>
          <textarea
            rows={5}
            maxLength={1500}
            value={message}
            onChange={(e) => {
              setCustomized(true)
              onMessageChange(e.target.value)
            }}
            aria-label="WhatsApp greeting message"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 leading-relaxed focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/10"
          />
        </div>
      )}
    </div>
  )
}
