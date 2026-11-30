import React, { useMemo, useState } from 'react'
import { Download, IndianRupee, Users, Compass, Trophy, BarChart2, CalendarRange, FileSpreadsheet, Loader2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { usePayments } from '../../hooks/usePayments'
import { Card, StatCard, EmptyState, LoadingBlock, ErrorBlock, BarList, ColumnChart, btnGhost } from '../common/PageKit'
import PaymentTrackingPanel from './PaymentTrackingPanel'
import { exportPaymentReportExcel } from '../../lib/reportsApi'
import {
  STAGES,
  stageCounts,
  countBy,
  inRange,
  paymentsByMonth,
  paymentDate,
  sumPayments,
  visitOutcomes,
  shortRupees,
  rupees,
  fmtDate,
  toDate,
} from '../../lib/analytics'
import { exportTableExcel } from '../../lib/exportApi'

const RANGES = [
  { id: 30, label: 'Last 30 days', months: 3 },
  { id: 90, label: 'Last 90 days', months: 4 },
  { id: 180, label: 'Last 6 months', months: 6 },
  { id: 365, label: 'Last 12 months', months: 12 },
  { id: 0, label: 'All time', months: 12 },
]

/** Reports built from leads, visits and payments, filtered by date range. */
export default function ReportsView({ leads = [], visits = [], loading = false }) {
  const { can } = useAuth()
  const showMoney = can('payments', 'view')
  const pay = usePayments()
  const [rangeId, setRangeId] = useState(90)
  const [exportingType, setExportingType] = useState('')
  const range = RANGES.find((r) => r.id === rangeId) || RANGES[1]

  const runQuickExcel = async (type) => {
    setExportingType(type)
    try {
      await exportPaymentReportExcel(type, { scope: 'all' })
    } finally {
      setExportingType('')
    }
  }

  const data = useMemo(() => {
    const L = leads.filter((l) => inRange(l.createdAt, range.id))
    const V = visits.filter((v) => inRange(v.visitDate || v.createdAt, range.id))
    const P = (showMoney ? pay.payments : []).filter((p) => inRange(paymentDate(p), range.id))
    const won = L.filter((l) => l.stage === 'won').length
    // Funnel: how many leads reached at least each stage
    const order = STAGES.filter((s) => s.id !== 'lost').map((s) => s.id)
    const reached = order.map((id, i) => ({
      id,
      label: STAGES.find((s) => s.id === id).label,
      color: STAGES.find((s) => s.id === id).color,
      count: L.filter((l) => l.stage !== 'lost' && order.indexOf(l.stage || 'new') >= i).length,
    }))
    return {
      L,
      V,
      P,
      won,
      conversion: L.length ? Math.round((won / L.length) * 100) : 0,
      funnel: reached,
      stages: stageCounts(L),
      sources: countBy(L, (l) => l.source, { top: 8 }),
      outcomes: visitOutcomes(V),
      byMonth: paymentsByMonth(P, range.months),
      collected: sumPayments(P),
      byMode: countBy(P, (p) => p.mode, { top: 6 }),
    }
  }, [leads, visits, pay.payments, range, showMoney])

  const isoDay = (v) => {
    const d = toDate(v)
    return d ? d.toISOString().slice(0, 10) : ''
  }
  const [exportingTable, setExportingTable] = useState('')
  const runExport = async (key, config) => {
    setExportingTable(key)
    try {
      await exportTableExcel({ ...config, scope: `${range.label || 'All time'}` })
    } catch (err) {
      console.error(err)
    } finally {
      setExportingTable('')
    }
  }

  const exportLeads = () =>
    runExport('leads', {
      title: 'Leads',
      filename: `Leads-${range.id || 'all'}d`,
      columns: [
        { label: 'Name', value: 'name', width: 24 },
        { label: 'Phone', value: 'phone', width: 16 },
        { label: 'Email', value: 'email', width: 26 },
        { label: 'Project', value: 'property', width: 26 },
        { label: 'Source', value: 'source', width: 16 },
        { label: 'Stage', value: (l) => STAGES.find((s) => s.id === l.stage)?.label || l.stage, width: 16 },
        { label: 'Agent', value: (l) => l.assignedAgent?.name || '', width: 20 },
        { label: 'Created', value: (l) => isoDay(l.createdAt), type: 'date' },
      ],
      rows: data.L,
    })

  const exportPayments = () =>
    runExport('payments', {
      title: 'Payments',
      filename: `Payments-${range.id || 'all'}d`,
      columns: [
        { label: 'Date', value: (p) => isoDay(paymentDate(p)), type: 'date' },
        { label: 'Customer', value: 'leadName', width: 24 },
        { label: 'Project', value: 'property', width: 26 },
        { label: 'Plot', value: (p) => p.plotNo || '', width: 10 },
        { label: 'Payment for', value: 'paymentFor', width: 20 },
        { label: 'Mode', value: 'mode', width: 20 },
        { label: 'Reference', value: 'referenceNo', width: 20 },
        { label: 'Amount (₹)', value: (p) => Number(p.amount) || 0, type: 'money', total: true },
      ],
      rows: [...data.P].sort((a, b) => (paymentDate(b) || 0) - (paymentDate(a) || 0)),
    })

  const exportVisits = () =>
    runExport('visits', {
      title: 'Site visits',
      filename: `Site-visits-${range.id || 'all'}d`,
      columns: [
        { label: 'Date', value: (v) => isoDay(v.visitDate), type: 'date' },
        { label: 'Time', value: 'visitTime', width: 10 },
        { label: 'Customer', value: 'leadName', width: 24 },
        { label: 'Phone', value: 'leadPhone', width: 16 },
        { label: 'Project', value: 'property', width: 26 },
        { label: 'Status', value: 'status', width: 14 },
        { label: 'Agent', value: (v) => v.assignedAgent?.name || '', width: 20 },
      ],
      rows: [...data.V].sort((a, b) => (toDate(b.visitDate) || 0) - (toDate(a.visitDate) || 0)),
    })

  return (
    <div className="space-y-5 pb-10">
      {/* Range + exports */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar" role="tablist" aria-label="Report period">
          <CalendarRange className="w-4 h-4 text-slate-400 shrink-0" />
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={r.id === rangeId}
              onClick={() => setRangeId(r.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition ${
                r.id === rangeId ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]' : 'bg-white text-slate-600 border-slate-200 hover:border-[#0F3D2E]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={exportLeads} disabled={!data.L.length}>
            <Download className="w-3.5 h-3.5" /> {exportingTable === 'leads' ? 'Preparing…' : 'Leads Excel'}
          </button>
          <button type="button" className={btnGhost} onClick={exportVisits} disabled={!data.V.length}>
            <Download className="w-3.5 h-3.5" /> {exportingTable === 'visits' ? 'Preparing…' : 'Visits Excel'}
          </button>
          {showMoney && (
            <button type="button" className={btnGhost} onClick={exportPayments} disabled={!data.P.length}>
              <Download className="w-3.5 h-3.5" /> {exportingTable === 'payments' ? 'Preparing…' : 'Payments Excel'}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="New leads" value={loading ? '…' : data.L.length} hint={range.label} icon={Users} />
        <StatCard label="Bookings won" value={loading ? '…' : data.won} hint={`${data.conversion}% conversion`} icon={Trophy} tone="purple" />
        <StatCard label="Site visits" value={loading ? '…' : data.V.length} hint={`${data.outcomes.find((o) => o.label === 'Completed')?.count || 0} completed`} icon={Compass} tone="blue" />
        <StatCard
          label="Collected"
          value={showMoney ? (pay.loading ? '…' : shortRupees(data.collected)) : '—'}
          hint={showMoney ? `${data.P.length} payments` : 'Payments access needed'}
          icon={IndianRupee}
          tone="gold"
        />
      </div>

      {showMoney && (
        <Card title="Collections by month" subtitle="Payments recorded against customers and plots">
          {pay.loading ? (
            <LoadingBlock rows={2} />
          ) : pay.error ? (
            <ErrorBlock message={pay.error} onRetry={pay.reload} />
          ) : data.collected === 0 ? (
            <EmptyState icon={BarChart2} title="No payments in this period" />
          ) : (
            <ColumnChart data={data.byMonth.map((m) => ({ label: m.label, value: m.total }))} format={shortRupees} />
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card title="Conversion funnel" subtitle="Leads that reached each stage (lost leads excluded)">
          {loading ? <LoadingBlock rows={4} /> : <BarList rows={data.funnel} emptyText="No leads in this period" />}
        </Card>
        <Card title="Lead sources" subtitle={range.label}>
          {loading ? <LoadingBlock rows={4} /> : <BarList rows={data.sources} emptyText="No leads in this period" />}
        </Card>
        <Card title="Site-visit outcomes" subtitle={range.label}>
          {loading ? <LoadingBlock rows={3} /> : <BarList rows={data.outcomes} emptyText="No site visits in this period" />}
        </Card>
        <Card title="Current stage mix" subtitle="Where this period's leads are now">
          {loading ? <LoadingBlock rows={4} /> : <BarList rows={data.stages} emptyText="No leads in this period" />}
        </Card>
      </div>

      {showMoney && (
        <Card title="Dedicated Excel Reports" subtitle="Download complete, formatted ExcelJS workbooks independently from the database">
          <div className="flex flex-wrap gap-2.5">
            {[
              { type: 'plot-payments', label: 'Plot Payments (.xlsx)' },
              { type: 'customer-payments', label: 'Customer Payments (.xlsx)' },
              { type: 'broker-payments', label: 'Broker Payments & Commission (.xlsx)' },
            ].map((item) => (
              <button
                key={item.type}
                type="button"
                className={btnGhost}
                disabled={Boolean(exportingType)}
                onClick={() => runQuickExcel(item.type)}
              >
                {exportingType === item.type ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5 text-[#0F3D2E]" />}
                {item.label}
              </button>
            ))}
          </div>
        </Card>
      )}

      {showMoney && (
        <PaymentTrackingPanel
          title="Detailed Payment & Commission Reports"
          subtitle="Browse Plot Payments, Customer Payments, and Broker Commission reports with drill-down history and Excel export"
          defaultTab="plots"
        />
      )}

      {showMoney && (
        <Card title="Payment register" subtitle={`${range.label} · newest first`} bodyClassName="p-0">
          {pay.loading ? (
            <LoadingBlock rows={4} />
          ) : data.P.length === 0 ? (
            <EmptyState icon={IndianRupee} title="No payments in this period" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="text-left font-bold px-5 py-2.5">Date</th>
                    <th className="text-left font-bold px-3 py-2.5">Customer</th>
                    <th className="text-left font-bold px-3 py-2.5">Project / plot</th>
                    <th className="text-left font-bold px-3 py-2.5">For</th>
                    <th className="text-left font-bold px-3 py-2.5">Mode</th>
                    <th className="text-right font-bold px-5 py-2.5">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...data.P]
                    .sort((a, b) => (paymentDate(b) || 0) - (paymentDate(a) || 0))
                    .slice(0, 50)
                    .map((p) => (
                      <tr key={p.id}>
                        <td className="px-5 py-2.5 whitespace-nowrap">{fmtDate(paymentDate(p))}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-800">{p.leadName}</td>
                        <td className="px-3 py-2.5 text-slate-600">{[p.property, p.plotNo && `Plot ${p.plotNo}`].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="px-3 py-2.5 text-slate-600">{p.paymentFor}</td>
                        <td className="px-3 py-2.5 text-slate-600">{p.mode}</td>
                        <td className="px-5 py-2.5 text-right font-bold tabular-nums">{rupees(p.amount)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {data.P.length > 50 && <p className="px-5 py-3 text-[11px] text-slate-500">Showing the latest 50 — download the CSV for all {data.P.length}.</p>}
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
