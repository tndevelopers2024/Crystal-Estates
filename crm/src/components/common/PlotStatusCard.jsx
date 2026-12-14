import React, { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Badge } from './PageKit'
import { getApiUrl, updatePlotStatus } from '../../lib/api'
import { formatRupees, PLOT_STATUS_OPTIONS, statusGroup } from '../../lib/plotUtils'
import { useAuth } from '../../context/AuthContext'

const TONE = { Available: 'green', Booked: 'blue', 'Partially Paid': 'amber', 'Fully Paid': 'green', Sold: 'violet', Blocked: 'slate' }
export const PlotPayBadge = ({ status }) => (status ? <Badge tone={TONE[status] || 'slate'}>{status}</Badge> : null)

/** Total, paid, balance and payment status of every plot of a project (from the server). */
export function usePlotLedger(propertyId, refreshKey = 0) {
  const [state, setState] = useState({ key: '', plots: [], error: null })
  const [eventTick, setEventTick] = useState(0)
  useEffect(() => {
    const onChanged = (e) => {
      if (!propertyId || !e?.detail?.propertyId || e.detail.propertyId === propertyId) {
        setEventTick((n) => n + 1)
      }
    }
    window.addEventListener('crystal:plot-status-changed', onChanged)
    return () => window.removeEventListener('crystal:plot-status-changed', onChanged)
  }, [propertyId])
  const key = propertyId ? `${propertyId}|${refreshKey}|${eventTick}` : ''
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

/** The booking, status, and payment position of the plot that is selected. */
export default function PlotStatusCard({ propertyId, plotUid, plotNo, phase, refreshKey = 0, className = '', allowStatusEdit = true }) {
  const { user, can } = useAuth()
  const canEditStatus = allowStatusEdit && can('properties', 'edit')
  const [savingStatus, setSavingStatus] = useState(false)
  const [statusError, setStatusError] = useState('')
  const { plots, loading, error } = usePlotLedger(plotNo ? propertyId : '', refreshKey)
  if (!propertyId || !plotNo) return null
  if (loading) return <p className={`text-xs text-slate-500 flex items-center gap-2 ${className}`}><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking Plot {plotNo}…</p>
  if (error) return <p className={`text-xs text-amber-700 ${className}`}>Payment position of this plot couldn’t be loaded.</p>
  const p = findLedgerPlot(plots, { plotUid, plotNo, phase })
  if (!p) return null

  const currentStatus = statusGroup(p.rawStatus)
  const changeStatus = async (nextStatus) => {
    if (savingStatus || currentStatus === nextStatus) return
    setSavingStatus(true)
    setStatusError('')
    try {
      await updatePlotStatus({
        propertyId,
        plotUid: p.uid || plotUid,
        plotNo: p.plotNo || plotNo,
        phase: p.phase || phase,
        status: nextStatus,
        actor: user ? { id: user.id || user._id || '', name: user.name || user.email || '', email: user.email || '' } : null,
      })
    } catch (err) {
      setStatusError(err.message || 'Could not update plot status.')
    } finally {
      setSavingStatus(false)
    }
  }

  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-800">
          Plot {p.plotNo}
          {p.buyer ? <span className="font-medium text-slate-500"> · booked by {p.buyer}</span> : <span className="font-medium text-slate-500"> · not booked</span>}
        </p>
        <div className="flex items-center gap-1.5">
          <PlotPayBadge status={p.status} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] font-semibold text-slate-500">Plot status:</span>
        {canEditStatus ? (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={`Plot ${p.plotNo} status`}>
            {PLOT_STATUS_OPTIONS.map((s) => {
              const active = currentStatus === s.id
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={savingStatus}
                  onClick={() => changeStatus(s.id)}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border transition cursor-pointer disabled:opacity-60 ${
                    active
                      ? `${s.chip} ring-1 ring-slate-900/15`
                      : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300 hover:text-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: s.stroke }} />
                  {s.id}
                </button>
              )
            })}
            {savingStatus && <Loader2 className="w-3 h-3 animate-spin text-slate-400 ml-0.5" />}
          </div>
        ) : (
          <span className="text-[11px] font-bold text-slate-700">{currentStatus}</span>
        )}
      </div>
      {statusError && <p className="text-[11px] text-rose-700 font-medium">{statusError}</p>}
      {(p.areaSqFt || p.pricePerSqFt) && (
        <p className="text-[11px] text-slate-500">
          {[
            p.areaSqFt ? `${Number(p.areaSqFt).toLocaleString('en-IN')} sq.ft` : null,
            p.pricePerSqFt ? `${formatRupees(p.pricePerSqFt)} / sq.ft` : null,
          ].filter(Boolean).join(' × ')}
        </p>
      )}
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
