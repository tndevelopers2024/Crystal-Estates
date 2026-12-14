import { useState, useEffect, useCallback, useMemo } from 'react'
import { fetchPlots, deletePlot } from '../lib/api'
import { canonicalLayoutSlug, summarizePlotStatuses } from '../lib/plotUtils'

export function useProperties() {
  const [dbPlots, setDbPlots] = useState([])
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  // Fetch Live Plots strictly from MongoDB Backend
  const loadDbPlots = useCallback(async () => {
    try {
      setLoading(true)
      const data = await fetchPlots()
      if (data && data.plots) {
        setDbPlots(data.plots)
      }
      setError(null)
    } catch (err) {
      console.warn('Could not fetch plots from backend:', err)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadDbPlots()
  }, [loadDbPlots])

  useEffect(() => {
    const onStatusChanged = (e) => {
      const { propertyId, plotUid, plotNo, phase, status } = e?.detail || {}
      if (!propertyId || !plotNo || !status) return
      const samePlot = (pl, ph) =>
        (plotUid && pl.uid === plotUid) ||
        (String(pl.plotNo ?? '').trim().toLowerCase() === String(plotNo).trim().toLowerCase() &&
          (!phase || !(pl.phase || ph) || String(pl.phase || ph).trim().toLowerCase() === String(phase).trim().toLowerCase()))
      const patchList = (list, ph) =>
        Array.isArray(list) ? list.map((pl) => (samePlot(pl, ph) ? { ...pl, status } : pl)) : list

      setDbPlots((prev) =>
        prev.map((prop) => {
          if (prop.id !== propertyId && prop.projectId !== propertyId) return prop
          const next = { ...prop }
          if (Array.isArray(prop.plots)) next.plots = patchList(prop.plots)
          if (Array.isArray(prop.layouts)) {
            next.layouts = prop.layouts.map((l) => (l && Array.isArray(l.plots) ? { ...l, plots: patchList(l.plots, l.name) } : l))
          }
          if (Array.isArray(prop.phases)) {
            next.phases = prop.phases.map((l) => (l && Array.isArray(l.plots) ? { ...l, plots: patchList(l.plots, l.name) } : l))
          }
          return next
        }),
      )
    }
    window.addEventListener('crystal:plot-status-changed', onStatusChanged)
    return () => window.removeEventListener('crystal:plot-status-changed', onStatusChanged)
  }, [])

  // Map real database plots without any injected dummy data or numbers
  const allProperties = useMemo(() => {
    return dbPlots.map((p, index) => {
      const plotList = Array.isArray(p.plots) ? p.plots : []
      // Real inventory comes from the plots themselves; stored counters can be stale
      const inv = plotList.length > 0 ? summarizePlotStatuses(plotList) : null
      return {
      id: p.id || `db-${index}`,
      projectId: p.projectId || null,
      name: p.name || p.projectName || 'Unnamed Project',
      projectName: p.projectName || p.name || 'Unnamed Project',
      location: p.location || '',
      district: p.district || '',
      taluk: p.taluk || '',
      village: p.village || '',
      surveyNumber: p.surveyNumber || '',
      configuration: p.plotDimensions || p.configuration || p.type || '',
      type: p.propertyType || p.type || 'Residential',
      propertyType: p.propertyType || p.type || 'Residential',
      totalLandArea: p.totalLandArea || (p.area ? `${p.area} sq.ft` : ''),
      availableArea: p.availableArea || '',
      plotNumber: p.plotNumber || p.plotNo || '',
      plotDimensions: p.plotDimensions || '',
      length: p.length || '',
      width: p.width || '',
      price: p.price ?? null,
      priceFormatted: p.priceFormatted || p.priceDisplay || (p.price ? `₹ ${Number(p.price).toLocaleString('en-IN')}` : ''),
      pricePerSqft: p.pricePerSqft ?? null,
      pricePerCent: p.pricePerCent ?? null,
      roadAccess: p.roadAccess || '',
      badge: p.status || 'Available',
      status: p.status || 'Available',
      image: p.image || (Array.isArray(p.images) && p.images[0]) || (Array.isArray(p.gallery) && p.gallery[0]) || null,
      images: Array.isArray(p.images) ? p.images : Array.isArray(p.gallery) ? p.gallery : [],
      gallery: Array.isArray(p.gallery) ? p.gallery : [],
      documents: Array.isArray(p.documents) ? p.documents : [],
      videos: Array.isArray(p.videos) ? p.videos : [],
      available: inv ? inv.available : typeof p.available === 'number' ? p.available : null,
      booked: inv ? inv.booked : typeof p.booked === 'number' ? p.booked : null,
      sold: inv ? inv.sold : typeof p.sold === 'number' ? p.sold : null,
      approval: p.approval || p.approvalStatus || '',
      approvalStatus: p.approvalStatus || p.approval || '',
      rera: p.rera || p.approvalStatus || p.approval || '',
      leadsCount: typeof p.leadsCount === 'number' ? p.leadsCount : null,
      hasLayoutMap: Boolean(p.layoutBackgroundUrl || p.hasLayoutMap || (p.plots && p.plots.length > 0)),
      layoutSlug: p.layoutSlug || canonicalLayoutSlug(p.layoutBackgroundUrl) || null,
      layoutBackgroundUrl: p.layoutBackgroundUrl || null,
      layoutUrl: p.layoutUrl || p.layoutBackgroundUrl || null,
      layoutImage: p.layoutImage || p.layoutBackgroundUrl || null,
      layoutFileName: p.layoutFileName || null,
      layouts: Array.isArray(p.layouts) ? p.layouts : (Array.isArray(p.phases) ? p.phases : []),
      phases: Array.isArray(p.phases) ? p.phases : (Array.isArray(p.layouts) ? p.layouts : []),
      plots: Array.isArray(p.plots) ? p.plots : [],
      totalPlots: inv ? inv.total : typeof p.totalPlots === 'number' ? p.totalPlots : 0,
      availablePlots: inv ? inv.available : typeof p.availablePlots === 'number' ? p.availablePlots : 0,
      viewBox: p.viewBox || null,
      width: p.width || null,
      height: p.height || null,
      description: p.description || '',
      }
    })
  }, [dbPlots])

  // Filter properties by search term
  const filteredProperties = useMemo(() => {
    if (!searchTerm.trim()) return allProperties
    const term = searchTerm.toLowerCase()
    return allProperties.filter(
      (prop) =>
        (prop.name && prop.name.toLowerCase().includes(term)) ||
        (prop.location && prop.location.toLowerCase().includes(term)) ||
        (prop.surveyNumber && prop.surveyNumber.toLowerCase().includes(term)) ||
        (prop.type && prop.type.toLowerCase().includes(term))
    )
  }, [allProperties, searchTerm])

  const handleDelete = useCallback(async (id, name, skipConfirm = false) => {
    if (!skipConfirm) {
      if (typeof window !== 'undefined' && window.crmConfirm) {
        const ok = await window.crmConfirm({
          title: 'Delete Property',
          message: `Are you sure you want to permanently delete "${name}"? All associated plots and files will be removed.`,
          confirmText: 'Delete Property',
          cancelText: 'Cancel',
          type: 'danger',
        })
        if (!ok) return false
      }
    }
    try {
      await deletePlot(id)
      setDbPlots((prev) => prev.filter((p) => p.id !== id && p.projectId !== id))
      return true
    } catch {
      setDbPlots((prev) => prev.filter((p) => p.id !== id && p.projectId !== id))
      return true
    }
  }, [])

  const addPlot = useCallback((newPlot) => {
    setDbPlots((prev) => [newPlot, ...prev])
  }, [])

  const updatePlotState = useCallback((updatedPlot) => {
    setDbPlots((prev) => {
      const exists = prev.some(
        (p) => p.id === updatedPlot.id || (p.projectId && p.projectId === updatedPlot.projectId)
      )
      if (exists) {
        return prev.map((p) =>
          p.id === updatedPlot.id || (p.projectId && p.projectId === updatedPlot.projectId)
            ? { ...p, ...updatedPlot }
            : p
        )
      }
      return [updatedPlot, ...prev]
    })
  }, [])

  return {
    properties: filteredProperties,
    totalCount: allProperties.length,
    searchTerm,
    setSearchTerm,
    loading,
    error,
    refreshPlots: loadDbPlots,
    addPlot,
    updatePlotState,
    deleteProperty: handleDelete,
  }
}
