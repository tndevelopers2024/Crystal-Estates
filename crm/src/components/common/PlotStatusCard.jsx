import React, { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Badge } from './PageKit'
import { getApiUrl } from '../../lib/api'
import { formatRupees } from '../../lib/plotUtils'

const TONE = { Available: 'green', Booked: 'blue', 'Partially Paid': 'amber', 'Fully Paid': 'green', Sold: 'violet', Blocked: 'slate' }
export const PlotPayBadge = ({ status }) => (status ? <Badge tone={TONE[status] || 'slate'}>{status}</Badge> : null)

/** Total, paid, balance and payment status of every plot of a project (from the server). */
export function usePlotLedger(propertyId, refreshKey = 0) {
  const [state, setState] = useState({ key: '', plots: [], error: null })
  const key = propertyId ? `${propertyId}|${refreshKey}` : ''
  useEffect(() => {
    if (!propertyId) return undefined
    let active = true
    fetch(getApiUrl(`/api/plot-activity/ledger?propertyId=${encodeURIComponent(propertyId)}`))
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok || data.success === false) throw new Error(data.error || `HTTP ${res.status}`)
        if (active) setState({ key, plots: data.plots || [], error: null })
      })
      .catch((err) => active && setState({ key, plots: [], error: err.message }))
    return () => {
      active = false
    }
  }, [propertyId, key])
  return { plots: state.key === key ? state.plots : [], loading: Boolean(propertyId) && state.key !== key, error: state.key === key ? state.error : null }
}

export function findLedgerPlot(plots, { plotUid, plotNo, phase }) {
  const no = String(plotNo || '').toLowerCase()
  if (!no) return null
  const same = (p) => String(p.plotNo).toLowerCase() === no
  return plots.find((p) => plotUid && p.uid === plotUid && same(p)) || plots.find((p) => same(p) && (!phase || !p.phase || p.phase === phase)) || null
}

/** The booking and payment position of the plot that is selected. */
export default function PlotStatusCard({ propertyId, plotUid, plotNo, phase, refreshKey = 0, className = '' }) {
  const { plots, loading, error } = usePlotLedger(plotNo ? propertyId : '', refreshKey)
  if (!propertyId || !plotNo) return null
  if (loading) return <p className={`text-xs text-slate-500 flex items-center gap-2 ${className}`}><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking Plot {plotNo}…</p>
  if (error) return <p className={`text-xs text-amber-700 ${className}`}>Payment position of this plot couldn’t be loaded.</p>
  const p = findLedgerPlot(plots, { plotUid, plotNo, phase })
  if (!p) return null
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-800">
          Plot {p.plotNo}
          {p.buyer ? <span className="font-medium text-slate-500"> · booked by {p.buyer}</span> : <span className="font-medium text-slate-500"> · not booked</span>}
        </p>
        <PlotPayBadge status={p.status} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[
          ['Total amount', p.total != null ? formatRupees(p.total) : 'Not set', 'text-slate-900'],
          ['Advance paid', formatRupees(p.paid || 0), 'text-emerald-700'],
          ['Balance due', p.balance != null ? formatRupees(p.balance) : '—', p.balance > 0 ? 'text-rose-700' : 'text-slate-900'],
        ].map(([k, v, c]) => (
          <div key={k} className="rounded-lg bg-slate-50 px-2.5 py-2 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{k}</p>
            <p className={`text-xs sm:text-sm font-extrabold tabular-nums truncate ${c}`}>{v}</p>
          </div>
        ))}
      </div>
      {p.awaiting > 0 && <p className="text-[11px] text-amber-700">{formatRupees(p.awaiting)} is awaiting clearance and not counted yet.</p>}
      {p.totalSource === 'list' && <p className="text-[11px] text-slate-400">Total is the listed price; the agreed price is set when the plot is booked.</p>}
    </div>
  )
}
