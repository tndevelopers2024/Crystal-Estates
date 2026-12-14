import React, { useMemo, useState } from 'react'
import { Send, Loader2, AlertCircle, Copy, Check, FileText } from 'lucide-react'
import { LandModal } from '../land/LandKit'
import ProjectPlotPicker, { NO_PLOT, hasPlot, resolveTarget } from '../common/ProjectPlotPicker'
import { guessFromLead } from '../common/CustomerPlotPicker'
import WhatsAppIcon from '../common/WhatsAppIcon'
import WhatsAppGreetingBox, { buildWhatsAppUrl, defaultDocumentGreeting, openWhatsAppMessage } from '../common/WhatsAppGreeting'
import { btnGhost, btnPrimary } from '../common/PageKit'
import { PlotDocumentsManager, usePlotDocuments } from '../properties/PlotDocuments'
import { ShareChannelPicker, ShareResults, ShareHistory, ConsentNote, useDocumentSender, useShareConfig } from '../documents/PlotDocumentSharing'
import { newRequestKey, shareDocumentLinks } from '../../lib/plotDocumentsApi'
import { useAuth } from '../../context/AuthContext'

const waNumber = (phone) => {
  const d = String(phone || '').replace(/\D/g, '')
  return d.length === 10 ? `91${d}` : d
}

/**
 * Send documents to a lead's customer.
 * 1. Pick the project and plot.  2. Tick documents already saved on that plot, or upload one
 * (it is saved with the plot for good).  3. Send by WhatsApp / email, or hand over private links.
 * Every send is logged on the plot, the customer's timeline and the lead's activity.
 */
export default function SendLeadDocumentModal({ lead, properties = [], onClose, onShowToast, onShared }) {
  const { can } = useAuth()
  const { config } = useShareConfig()
  const sender = useDocumentSender()
  const [target, setTarget] = useState(() => resolveTarget(properties, guessFromLead(lead, properties)) || NO_PLOT)
  const [selected, setSelected] = useState([])
  const [channels, setChannels] = useState([])
  const [note, setNote] = useState('')
  const [sendKey, setSendKey] = useState(() => newRequestKey('lead'))
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const property = properties.find((p) => p.id === target.propertyId)
  const plotRef = useMemo(
    () => ({ propertyId: target.propertyId, propertyName: property?.name || '', plotUid: target.plotUid, plotNo: target.plotNo, phase: target.phase }),
    [target, property],
  )
  const ready = hasPlot(target)
  const docsState = usePlotDocuments({ ...plotRef, enabled: ready })
  const chosen = docsState.documents.filter((d) => selected.includes(d.id))
  const canSend = can('documents', 'edit') || can('payments', 'edit') || can('leads', 'edit')
  const recipient = { name: lead.name, phone: lead.phone, email: lead.email }
  const base = { documentIds: chosen.map((d) => d.id), ...plotRef, note: note.trim(), recipient: { type: 'lead', leadId: lead.id } }

  const changePlot = (next) => {
    // A different plot has its own documents
    setSelected([])
    setChannels([])
    sender.reset()
    setError('')
    setTarget(next)
  }

  const sendNow = async () => {
    setError('')
    if (sendWa && waMessage.trim()) {
      openWhatsAppMessage(lead?.phone, waMessage.trim())
    }
    const results = await sender.send({ ...base, channels, idempotencyKey: sendKey })
    setTick((n) => n + 1)
    if (results) {
      onShared?.()
      if (results.every((r) => r.status === 'sent')) onShowToast?.('Documents sent', 'success')
    }
  }

  // No provider needed: private links go to the customer from the user's own WhatsApp / mail, and the share is recorded here
  const shareLinks = async (channel) => {
    setError('')
    setBusy(channel)
    // opened first so the browser does not block it after the request
    const win = channel === 'whatsapp' ? window.open('', '_blank') : null
    try {
      const res = await shareDocumentLinks({ ...base, channel })
      const linksBlock = res.links.map((l) => `${l.label}: ${l.url}`).join('\n')
      const text = sendWa && waMessage.trim()
        ? `${waMessage.trim()}\n\n${linksBlock}`
        : [`Hi ${lead.name}, here ${res.links.length === 1 ? 'is your document' : 'are your documents'} for Plot ${target.plotNo}, ${property?.name || ''} from Crystal Estates:`, linksBlock, note.trim()].filter(Boolean).join('\n')
      if (channel === 'whatsapp') {
        const url = buildWhatsAppUrl(res.recipient?.phone, text)
        if (win) win.location.href = url
        else window.open(url, '_blank')
      } else if (channel === 'email') {
        window.location.href = `mailto:${encodeURIComponent(res.recipient?.email || '')}?subject=${encodeURIComponent(`Your documents – Plot ${target.plotNo}`)}&body=${encodeURIComponent(text)}`
      } else {
        await navigator.clipboard.writeText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 2500)
      }
      setTick((n) => n + 1)
      onShared?.()
      onShowToast?.(channel === 'link' ? 'Links copied and the share recorded' : 'Share recorded in the plot and customer history', 'success')
    } catch (err) {
      if (win) win.close()
      setError(err.message || 'Could not prepare the links.')
    } finally {
      setBusy('')
    }
  }

  const [sendWa, setSendWa] = useState(false)
  const [waMessage, setWaMessage] = useState('')
  const defaultWaGreeting = useMemo(
    () =>
      defaultDocumentGreeting({
        customerName: lead?.name,
        documentTitle: chosen.map((d) => d.label).join(', '),
        propertyName: property?.name || lead?.property,
        plotNo: target.plotNo,
      }),
    [lead?.name, lead?.property, chosen, property?.name, target.plotNo],
  )
  const anyChosen = chosen.length > 0
  const apiReady = anyChosen && channels.length > 0 && canSend

  return (
    <LandModal
      open
      onClose={onClose}
      title="Send document"
      subtitle={`To ${lead.name}${lead.phone ? ` · ${lead.phone}` : ''}`}
      width="max-w-2xl"
      footer={
        <>
          <button type="button" className={btnGhost} onClick={onClose}>
            Close
          </button>
          <button type="button" className={btnPrimary} onClick={sendNow} disabled={!apiReady || sender.sending || Boolean(sender.results)}>
            {sender.sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sender.sending ? 'Sending…' : `Send ${chosen.length || ''} document${chosen.length === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {error && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> {error}
          </div>
        )}

        <section className="space-y-2.5">
          <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">1. Project &amp; plot</p>
          <ProjectPlotPicker properties={properties} value={target} onChange={changePlot} />
        </section>

        <section className="space-y-2.5">
          <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">2. Document</p>
          {!ready ? (
            <p className="text-xs text-slate-500">Select the project and plot to see its saved documents, or to upload a new one.</p>
          ) : (
            <>
              <p className="text-[11px] text-slate-500">
                Tick a document already saved on Plot {target.plotNo}, or upload one below. Uploaded files are saved with this plot permanently.
              </p>
              <PlotDocumentsManager
                key={`${target.propertyId}-${target.plotUid || target.plotNo}`}
                plotRef={plotRef}
                docsState={docsState}
                canEdit={can('properties', 'edit')}
                canUpload={can('properties', 'edit') || can('documents', 'edit') || can('leads', 'edit')}
                onShowToast={onShowToast}
                selectable
                selected={selected}
                onSelectedChange={setSelected}
                bare
              />
            </>
          )}
        </section>

        <section className="space-y-2.5">
          <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">3. Send</p>
          <ShareChannelPicker config={config} recipient={recipient} channels={channels} onChange={setChannels} disabled={!anyChosen || !canSend} />
          <textarea
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Message (optional)"
            aria-label="Message"
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0F3D2E]"
          />
          <WhatsAppGreetingBox
            enabled={sendWa}
            onToggle={setSendWa}
            message={waMessage}
            onMessageChange={setWaMessage}
            defaultMessage={defaultWaGreeting}
            phone={lead?.phone}
            customerName={lead?.name}
            label="Customize WhatsApp greeting message"
          />
          <ConsentNote />

          {sender.results && (
            <div className="space-y-2">
              <ShareResults results={sender.results} onRetry={sender.retry} retrying={sender.sending} />
              <button
                type="button"
                onClick={() => {
                  sender.reset()
                  setSendKey(newRequestKey('lead'))
                  setSelected([])
                }}
                className={btnGhost}
              >
                Send something else
              </button>
            </div>
          )}
          {sender.error && <p className="text-xs text-rose-600 flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5" /> {sender.error}</p>}

          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
            <p className="text-xs font-bold text-slate-700">Or share private links yourself</p>
            <p className="text-[11px] text-slate-500">Works without any setup: opens your WhatsApp or mail app (or copies the links) and records the share on the plot and the customer.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!anyChosen || !canSend || Boolean(busy)} onClick={() => shareLinks('whatsapp')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#25D366] text-white text-xs font-bold hover:brightness-95 disabled:opacity-40">
                {busy === 'whatsapp' ? <Loader2 className="w-4 h-4 animate-spin" /> : <WhatsAppIcon className="w-4 h-4" />} WhatsApp
              </button>
              <button type="button" disabled={!anyChosen || !canSend || !lead.email || Boolean(busy)} onClick={() => shareLinks('email')} className={`${btnGhost} disabled:opacity-40`} title={lead.email ? '' : 'No email address on record'}>
                {busy === 'email' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} Email
              </button>
              <button type="button" disabled={!anyChosen || !canSend || Boolean(busy)} onClick={() => shareLinks('link')} className={`${btnGhost} disabled:opacity-40`}>
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? 'Copied' : 'Copy links'}
              </button>
            </div>
          </div>
        </section>

        <ShareHistory filter={{ leadId: lead.id }} refreshKey={tick} title={`Sent to ${lead.name}`} compact />
      </div>
    </LandModal>
  )
}
