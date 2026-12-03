import React, { useMemo } from 'react'
import SearchSelect from './SearchSelect'
import PlotStatusCard from './PlotStatusCard'
import { ensurePlotUids, statusGroup } from '../../lib/plotUtils'

/** Empty project/plot choice. */
export const NO_PLOT = { propertyId: '', plotUid: '', plotNo: '', phase: '' }

/** Fill in the plot's uid (and phase) from what a saved payment stores, so the pickers show it selected. */
export function resolveTarget(properties, t) {
  if (!t?.propertyId) return { ...NO_PLOT }
  const prop = properties.find((p) => p.id === t.propertyId || p.projectId === t.propertyId)
  if (!prop) return { ...NO_PLOT }
  const plots = ensurePlotUids(prop.plots || [])
  const m = plots.find((p) => (t.plotUid && p.uid === t.plotUid) || (t.plotNo && String(p.plotNo) === String(t.plotNo) && (!t.phase || !p.phase || p.phase === t.phase)))
  return m ? { propertyId: prop.id, plotUid: m.uid, plotNo: String(m.plotNo), phase: m.phase || '' } : { propertyId: prop.id, plotUid: '', plotNo: '', phase: '' }
}

/** Does this choice name a real plot? Every payment and shared document needs one. */
export const hasPlot = (t) => Boolean(t?.propertyId && t?.plotNo)

/**
 * Project → plot selector. value: { propertyId, plotUid, plotNo, phase }.
 * Both are required by default: payments and documents always belong to a plot.
 */
export default function ProjectPlotPicker({ properties = [], value, onChange, required = true, disabled = false, projectLabel = 'Project', plotLabel = 'Plot', clearable = !required }) {
  const projectOptions = useMemo(
    () => properties.filter((p) => p?.id && p?.name).map((p) => ({ value: p.id, label: p.name, sub: p.location })),
    [properties],
  )
  const project = properties.find((p) => p.id === value.propertyId)
  const plots = useMemo(() => ensurePlotUids(project?.plots || []), [project])
  const multiPhase = new Set(plots.map((p) => p.phase).filter(Boolean)).size > 1
  const plotOptions = useMemo(
    () =>
      plots.map((p) => ({
        value: p.uid,
        label: `Plot ${p.plotNo}${multiPhase && p.phase ? ` · ${p.phase}` : ''}`,
        sub: [statusGroup(p.status), p.area, p.facing && `${p.facing} facing`].filter(Boolean).join(' · '),
      })),
    [plots, multiPhase],
  )

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <SearchSelect
        label={projectLabel}
        required={required}
        value={value.propertyId}
        onChange={(propertyId) => onChange({ propertyId: propertyId || '', plotUid: '', plotNo: '', phase: '' })}
        options={projectOptions}
        placeholder={projectOptions.length ? 'Select project' : 'No projects yet'}
        disabled={disabled}
        clearable={clearable}
        emptyText="No matching project"
      />
      <SearchSelect
        label={plotLabel}
        required={required}
        value={value.plotUid}
        onChange={(uid) => {
          const p = plots.find((x) => x.uid === uid)
          onChange({ ...value, plotUid: uid || '', plotNo: p?.plotNo ? String(p.plotNo) : '', phase: p?.phase || '' })
        }}
        options={plotOptions}
        placeholder={project ? 'Select plot' : 'Pick a project first'}
        disabled={disabled || !project}
        clearable={clearable}
        emptyText="This project has no plots yet"
      />
      <PlotStatusCard className="sm:col-span-2" propertyId={value.propertyId} plotUid={value.plotUid} plotNo={value.plotNo} phase={value.phase} />
    </div>
  )
}
