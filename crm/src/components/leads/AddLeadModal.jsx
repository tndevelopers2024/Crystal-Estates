import { emailProblem, nameProblem, phoneInput, phoneProblem } from '../../lib/validate'
import React, { useState } from 'react'
import { X, ChevronDown, UserX, UserCheck, Loader2 } from 'lucide-react'
import { PartySelect } from '../land/Parties'
import EditableSelect from '../common/EditableSelect'
import ProjectPlotPicker, { NO_PLOT } from '../common/ProjectPlotPicker'
import { useOptions } from '../../hooks/useOptions'
import { saveReferral, leadOwner } from '../../lib/brokersApi'

const SOURCE_OPTIONS = ['Walk-in', 'Website', 'Phone Call', 'Referral', 'WhatsApp', 'Facebook', 'Instagram', '99acres', 'MagicBricks']

const STAGE_OPTIONS = [
  { id: 'new', label: 'New leads' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'followup', label: 'Follow-up' },
  { id: 'sitevisit', label: 'Site visit' },
  { id: 'sitevisitdone', label: 'Site visit done' },
  { id: 'negotiation', label: 'Negotiation' },
  { id: 'won', label: 'Won - Booked' },
  { id: 'lost', label: 'Lost' },
]

const inputCls =
  'w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/10 transition'
const labelCls = 'block text-xs font-semibold text-slate-600 mb-1.5'

/**
 * Add a lead by hand. Only the name and a mobile number are needed; the project and plot,
 * the broker and the extra details are all optional.
 */
export default function AddLeadModal({ initialStage = 'new', properties = [], meta, onClose, onSubmit }) {
  const sources = useOptions('leadSource', meta?.sources?.length ? meta.sources : SOURCE_OPTIONS)
  const agents = meta?.agents?.length ? meta.agents : []
  const stages = meta?.stages?.length ? meta.stages : STAGE_OPTIONS

  const [fullName, setFullName] = useState('')
  const [mobile, setMobile] = useState('')
  const [email, setEmail] = useState('')
  const [target, setTarget] = useState({ ...NO_PLOT })
  const [source, setSource] = useState('Walk-in')
  const [viaBroker, setViaBroker] = useState(false)
  const [brokerId, setBrokerId] = useState('')
  const [broker, setBroker] = useState(null)
  const [more, setMore] = useState(false)
  const [budgetLakhs, setBudgetLakhs] = useState('')
  const [assignTo, setAssignTo] = useState(agents[0]?.name || '')
  const [stage, setStage] = useState(initialStage || 'new')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const project = properties.find((p) => p.id === target.propertyId)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!fullName.trim() || !mobile.trim()) return setError('Please enter the full name and a mobile number.')
    const bad = nameProblem(fullName, 'full name') || phoneProblem(mobile) || emailProblem(email)
    if (bad) return setError(bad)
    if (viaBroker && !brokerId) return setError('Choose the broker, or switch to "Direct enquiry".')

    try {
      setSubmitting(true)
      setError(null)
      const numLakhs = Number(budgetLakhs) || 0
      const matchedAgent = agents.find((a) => a.name === assignTo)
      const assignedAgent =
        matchedAgent ||
        (assignTo
          ? { name: assignTo, initials: assignTo.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase(), color: '#0F3D2E' }
          : { name: 'Unassigned', initials: 'UN', color: '#64748B' })
      const where = project ? `${project.name}${target.plotNo ? `, Plot ${target.plotNo}` : ''}` : ''

      const created = await onSubmit({
        name: fullName.trim(),
        phone: mobile.trim(),
        email: email.trim(),
        property: project?.name || '',
        propertyId: project?.id || null,
        plotUid: target.plotUid || '',
        plotNo: target.plotNo || '',
        phase: target.phase || '',
        stage: stage.toLowerCase().replace(/\s+/g, ''),
        source,
        budget: numLakhs * 100000,
        budgetFormatted: numLakhs >= 100 ? `₹${(numLakhs / 100).toFixed(2)} Cr` : numLakhs > 0 ? `₹${numLakhs} L` : 'TBD',
        assignedAgent,
        followUpDate: 'Today',
        notes: `${source} enquiry${where ? ` for ${where}` : ''}.${numLakhs > 0 ? ` Budget: ₹${numLakhs} Lakhs.` : ''}`,
        requirement: where ? `${where}` : 'Plot/Unit',
        activity: [{ id: `act-${Date.now()}`, text: `Enquiry captured from ${source}${where ? ` for ${where}` : ''}`, time: 'Just now' }],
      })

      // The broker is saved with the broker's usual commission, editable from the lead
      if (viaBroker && brokerId && created?.id) {
        try {
          await saveReferral(leadOwner(created.id), brokerId, broker?.defaultCommission ? { type: broker.defaultCommission.type, value: broker.defaultCommission.value } : null)
        } catch {
          /* the lead is saved; the broker can be added from the lead panel */
        }
      }
      onClose()
    } catch (err) {
      setError(err.message || 'Failed to add lead')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-70 bg-slate-900/40 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200/90 max-w-lg w-full max-h-[94vh] flex flex-col overflow-hidden font-sans">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-start justify-between shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 tracking-tight leading-tight">Add a lead</h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">Walk-ins, calls and referrals</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-4">
            {error && <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium">{error}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="al-name" className={labelCls}>Full name <span className="text-red-500">*</span></label>
                <input id="al-name" type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Ramesh Kumar" className={inputCls} autoFocus />
              </div>
              <div>
                <label htmlFor="al-mobile" className={labelCls}>Mobile number <span className="text-red-500">*</span></label>
                <input id="al-mobile" type="tel" inputMode="numeric" required value={mobile} onChange={(e) => setMobile(phoneInput(e.target.value))} placeholder="98400 12345" className={inputCls} />
              </div>
            </div>

            <div>
              <label htmlFor="al-email" className={labelCls}>Email <span className="font-normal text-slate-400">(optional)</span></label>
              <input id="al-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={inputCls} />
            </div>

            <div>
              <p className={labelCls}>Project and plot <span className="font-normal text-slate-400">(optional)</span></p>
              <ProjectPlotPicker properties={properties} value={target} onChange={setTarget} required={false} />
            </div>

            <EditableSelect
              label="Source"
              value={source}
              onChange={setSource}
              options={sources.options}
              onCreate={sources.add}
              onDelete={sources.remove}
              onRename={sources.rename}
            />

            <div>
              <p className={labelCls}>How did they come?</p>
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl" role="radiogroup" aria-label="Came through a broker">
                {[
                  [false, 'Direct enquiry', UserX],
                  [true, 'Through a broker', UserCheck],
                ].map(([val, label, Icon]) => (
                  <button
                    key={label}
                    type="button"
                    role="radio"
                    aria-checked={viaBroker === val}
                    onClick={() => setViaBroker(val)}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition ${viaBroker === val ? 'bg-white text-[#0F3D2E] shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}
              </div>
              {viaBroker && (
                <div className="mt-2.5">
                  <PartySelect
                    id="al-broker"
                    type="broker"
                    value={brokerId}
                    onChange={(id, b) => {
                      setBrokerId(id)
                      setBroker(b)
                    }}
                    placeholder="Choose a broker or add a new one"
                  />
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F3D2E]">
                <ChevronDown className={`w-4 h-4 transition ${more ? 'rotate-180' : ''}`} /> {more ? 'Fewer details' : 'More details (budget, assigned to, stage)'}
              </button>
              {more && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="al-budget" className={labelCls}>Budget (₹ lakhs)</label>
                    <input id="al-budget" type="number" min="0" step="any" value={budgetLakhs} onChange={(e) => setBudgetLakhs(e.target.value)} placeholder="e.g. 85" className={inputCls} />
                  </div>
                  <div>
                    <label htmlFor="al-assign" className={labelCls}>Assign to</label>
                    <select id="al-assign" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} className={inputCls}>
                      {agents.map((ag) => (
                        <option key={ag.name} value={ag.name}>{ag.name}</option>
                      ))}
                      {agents.length === 0 && <option value="">Unassigned</option>}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="al-stage" className={labelCls}>Stage</label>
                    <select id="al-stage" value={stage} onChange={(e) => setStage(e.target.value)} className={inputCls}>
                      {stages.map((st) => (
                        <option key={st.id} value={st.id}>{st.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-white flex items-center justify-end gap-2.5 shrink-0">
            <button type="button" onClick={onClose} className="px-4 py-2.5 border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold rounded-xl text-sm transition">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#0F3D2E] hover:bg-[#16533D] text-white font-bold rounded-xl text-sm shadow-sm transition disabled:opacity-50">
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />} Add lead
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
