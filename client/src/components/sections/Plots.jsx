'use client'

import { useRef, useState, useEffect } from 'react'
import Link from 'next/link'
import { MapPin, ArrowUpRight, Map, Sparkles, Download, Calendar, CheckCircle2 } from 'lucide-react'
import { useGSAP } from '@gsap/react'
import { gsap, isReducedMotion } from '../../lib/gsap'
import { Section, SectionHeading, LeafDecor } from '../ui'
import { formatPrice } from '../ui/format'
import { contactProblem, phoneInput, sendEnquiry } from '../../lib/validate'

const categories = ['All', 'Farm Lands', 'Residential Plots']

export function PlotCard({ plot, onEnquire }) {
  const statusLower = String(plot.status || '').trim().toLowerCase()
  const isAvailable = statusLower === 'available' || statusLower === 'booking open' || statusLower === 'booked'
  const isSoldOut = statusLower === 'sold out' || statusLower === 'sold'
  const isOnHold = statusLower === 'on hold' || statusLower === 'onhold' || statusLower === 'reserved'
  const isLocked = isSoldOut || isOnHold
  const hasLayout = Boolean(plot.hasLayoutMap || plot.layoutBackgroundUrl || plot.layoutUrl)
  const layoutLink = `/layout-viewer?slug=${plot.layoutSlug || plot.slug || plot.id}`

  return (
    <div className="gallery-card plot-gallery-card">
      {/* Media without any overlays on the image */}
      <div className="gallery-card__media">
        <img
          src={plot.image || '/images/hero-estate.jpg'}
          alt={`${plot.name} ${plot.type || 'plot'} in ${plot.location}`}
          className="gallery-card__img"
          loading="lazy"
        />
      </div>

      {/* Card Info matching Gallery card layout */}
      <div className="gallery-card__info plot-gallery-card__info">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
          {(plot.approval || plot.type) && (
            <span className="project-card__type-pill">{plot.approval || plot.type}</span>
          )}
          {plot.status && (
            <span
              className={`project-card__status-pill project-card__status-pill--${plot.status.toLowerCase().replace(/\s+/g, '-')}`}
            >
              {plot.status}
            </span>
          )}
        </div>
        <div className="plot-gallery-card__title-row">
          <h4 className="gallery-card__title plot-gallery-card__title">{plot.name}</h4>
          <span className="plot-gallery-card__price">
            {plot.priceDisplay || formatPrice(plot.price)}
          </span>
        </div>

        <p className="gallery-card__caption plot-gallery-card__specs">
          {plot.location} • {typeof plot.area === 'number' ? `${plot.area.toLocaleString('en-IN')} sq.ft` : plot.area || 'Individual Plots'}
          {plot.facing ? ` • ${plot.facing} facing` : (plot.plotSizes ? ` • ${plot.plotSizes}` : '')}
        </p>

        {/* Clean, Uncluttered CTA Row */}
        <div className="plot-gallery-card__actions">
          {isLocked ? (
            <button
              type="button"
              disabled
              className="btn btn--primary btn--sm btn--block"
            >
              {isSoldOut ? 'Sold Out' : 'On Hold'}
            </button>
          ) : hasLayout ? (
            <>
              <Link
                href={layoutLink}
                className="btn btn--primary btn--sm plot-gallery-card__btn-main"
              >
                <Map size={14} /> View Layout Map
              </Link>
              <button
                type="button"
                onClick={() => onEnquire && onEnquire(plot)}
                className="btn btn--outline btn--sm plot-gallery-card__btn-sub"
              >
                Enquire
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={isLocked}
              onClick={() => onEnquire && onEnquire(plot)}
              className="btn btn--primary btn--sm btn--block"
              style={isSoldOut ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
            >
              {isSoldOut ? 'Sold Out' : 'Enquire Now'} <ArrowUpRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Plots({ filters = {}, onEnquire, onReset }) {
  const sectionRef = useRef(null)
  const [dbPlots, setDbPlots] = useState([])
  const [activeTab, setActiveTab] = useState('All')
  const [downloadModal, setDownloadModal] = useState(false)
  const [brochureLead, setBrochureLead] = useState({ name: '', phone: '' })
  const [brochureError, setBrochureError] = useState('')
  const [brochureDownloaded, setBrochureDownloaded] = useState(false)

  // Fetch plot details dynamically from MongoDB
  useEffect(() => {
    let isMounted = true
    fetch('/api/plots')
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data.success && Array.isArray(data.plots)) {
          setDbPlots(data.plots)
        }
      })
      .catch((err) => {
        console.warn('Could not fetch plots from MongoDB API:', err.message)
      })

    return () => {
      isMounted = false
    }
  }, [])

  const flagshipProject = dbPlots.find((p) => p.isFlagship || p.featured) || (dbPlots.length > 0 ? dbPlots[0] : null)
  const otherPlots = dbPlots.filter((p) => p !== flagshipProject)

  // Filter based on active tab
  let displayList = otherPlots
  if (activeTab === 'Farm Lands') {
    displayList = dbPlots.filter((p) => {
      const t = (p.propertyType || p.type || '').toLowerCase()
      return t.includes('farm') || t.includes('agri')
    })
  } else if (activeTab === 'Residential Plots') {
    displayList = dbPlots.filter((p) => {
      const t = (p.propertyType || p.type || '').toLowerCase()
      return t.includes('residential')
    })
  }

  // Filter based on search props if provided
  if (filters?.type && filters.type !== 'All') {
    const fType = filters.type.toLowerCase()
    displayList = dbPlots.filter((p) => {
      const t = (p.propertyType || p.type || '').toLowerCase()
      return t.includes(fType)
    })
  }

  if (filters?.location) {
    displayList = displayList.filter((p) => (p.location || '').toLowerCase().includes(filters.location.toLowerCase()))
  }

  useGSAP(
    () => {
      if (isReducedMotion()) return

      gsap.from('.plots-sec .heading', {
        scrollTrigger: {
          trigger: '.plots-sec .heading',
          start: 'top 85%',
          toggleActions: 'play none none none',
        },
        y: 25,
        opacity: 0,
        duration: 0.7,
        ease: 'power3.out',
      })

      gsap.from('.plots-tab-bar', {
        scrollTrigger: {
          trigger: '.plots-tab-bar',
          start: 'top 85%',
          toggleActions: 'play none none none',
        },
        y: 15,
        opacity: 0,
        duration: 0.6,
        ease: 'power3.out',
      })

      gsap.from('.plot-gallery-card', {
        scrollTrigger: {
          trigger: '.plots-gallery-grid',
          start: 'top 82%',
          toggleActions: 'play none none none',
        },
        y: 30,
        opacity: 0,
        stagger: 0.08,
        duration: 0.7,
        ease: 'power3.out',
      })
    },
    { scope: sectionRef, dependencies: [displayList.length, activeTab] },
  )

  const handleBrochureSubmit = async (e) => {
    e.preventDefault()
    setBrochureDownloaded(true)
    const dlUrl =
      flagshipProject?.brochureUrl ||
      (Array.isArray(flagshipProject?.documents) && flagshipProject.documents[0]?.url) ||
      flagshipProject?.image ||
      '/images/hero-estate.jpg'

    // Automatically register brochure download lead under New Leads in CRM
    try {
      const payload = {
        name: brochureLead.name.trim(),
        phone: brochureLead.phone.trim(),
        property: flagshipProject?.name || 'Flagship Project',
        interest: flagshipProject?.name || 'Flagship Project',
        source: 'Website - Brochure Download',
        stage: 'new',
        notes: `Downloaded digital brochure for ${flagshipProject?.name || 'Flagship Project'}`,
      }

      const refused = contactProblem(payload) || (await sendEnquiry(payload))
      setBrochureError(refused)
      if (refused) {
        setBrochureDownloaded(false)
        return
      }
    } catch (err) {
      console.warn('Brochure enquiry error:', err)
    }

    setTimeout(() => {
      setDownloadModal(false)
      setBrochureDownloaded(false)
      window.open(dlUrl, '_blank')
    }, 1500)
  }

  return (
    <Section id="projects" className="plots-sec" ref={sectionRef}>
      <span id="plots" style={{ position: 'relative', top: '-100px', visibility: 'hidden' }} />
      <LeafDecor variant="laurel" className="plots-sec__leaf" opacity={0.05} style={{ top: 20, right: 20 }} />

      {/* Flagship Featured Project Spotlight */}
      {flagshipProject && (
        <div className="flagship-card">
          <div className="flagship-card__grid">
            <div className="flagship-card__media">
              <img
                src={flagshipProject.image || '/images/vedanthangal.jpg'}
                alt={flagshipProject.name}
                className="flagship-card__img"
                loading="eager"
              />
              <div className="flagship-card__badge-tag">
                <Sparkles size={14} /> {flagshipProject.type || 'Property'} • {flagshipProject.area || 'Demarcated Land'}
              </div>
            </div>

            <div className="flagship-card__content">
              <div className="flagship-card__header">
                <span className="eyebrow" style={{ marginBottom: 6 }}>Featured Project</span>
                <h3 className="flagship-card__title">{flagshipProject.name}</h3>
                <p className="flagship-card__location">
                  <MapPin size={15} /> {flagshipProject.location}
                </p>
              </div>

              <p className="flagship-card__desc">
                {flagshipProject.description}
              </p>

              {/* Highlights List */}
              <div className="flagship-card__highlights">
                {flagshipProject.highlights?.map((h, i) => (
                  <div key={i} className="flagship-card__highlight-item">
                    <CheckCircle2 size={14} className="flagship-card__check" />
                    <span>{h}</span>
                  </div>
                ))}
              </div>

              {/* Action Buttons */}
              <div className="flagship-card__actions">
                <button
                  type="button"
                  onClick={() => setDownloadModal(true)}
                  className="btn btn--gold btn--sm"
                >
                  <Download size={15} /> Download Brochure
                </button>

                <button
                  type="button"
                  onClick={() => onEnquire && onEnquire(flagshipProject)}
                  className="btn btn--primary btn--sm"
                >
                  <Calendar size={15} /> Book Site Visit
                </button>

                <Link
                  href={
                    flagshipProject?.layoutBackgroundUrl || flagshipProject?.layoutSlug
                      ? `/layout-viewer?slug=${flagshipProject.layoutSlug || flagshipProject.id}`
                      : '/layout-viewer'
                  }
                  className="btn btn--outline btn--sm"
                >
                  <Map size={15} /> View Master Plan
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Section Heading matching Gallery layout */}
      <SectionHeading
        center
        eyebrow="Available Approved Plots"
        title="Find Your Dream Plot Today"
        text="Explore our handpicked, approved residential layouts in the most sought-after prime locations across West Chennai. Every plot is legally vetted and ready for registration."
      />

      {/* Filter Tabs matching Gallery Tab style & alignment */}
      <div className="plots-tab-bar">
        <div className="gallery-filters plots-filters" role="tablist">
          {categories.map((cat) => (
            <button
              key={cat}
              role="tab"
              aria-selected={activeTab === cat}
              className={`gallery-filter-pill ${activeTab === cat ? 'gallery-filter-pill--active' : ''}`}
              onClick={() => setActiveTab(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Explore Interactive Layout Map Link Pill */}
        <Link
          href="/layout-viewer"
          className="plots-map-cta-pill"
        >
          <Map size={14} /> Explore Interactive Layout Map
        </Link>
      </div>

      {/* Plots Card Grid matching Gallery visual consistency */}
      {displayList.length > 0 ? (
        <div className="gallery-grid plots-gallery-grid">
          {displayList.map((p) => (
            <PlotCard
              key={p.id}
              plot={p}
              onEnquire={onEnquire}
            />
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>No plots found matching your criteria.</p>
          <button
            type="button"
            className="btn btn--outline btn--sm"
            onClick={() => {
              setActiveTab('All')
              if (onReset) onReset()
            }}
            style={{ marginTop: 16 }}
          >
            Clear Filters
          </button>
        </div>
      )}

      {/* Brochure Modal */}
      {downloadModal && (
        <div className="brochure-modal" onClick={() => setDownloadModal(false)}>
          <div className="brochure-modal__dialog" onClick={(e) => e.stopPropagation()}>
            <div className="brochure-modal__header">
              <span className="eyebrow" style={{ marginBottom: 4 }}>Official Brochure</span>
              <h3>Download Project Brochure</h3>
              <p>Please enter your contact details to download the complete {flagshipProject?.name || 'Project'} brochure & layout map.</p>
            </div>

            {brochureDownloaded ? (
              <div className="brochure-modal__success">
                <CheckCircle2 size={36} color="var(--green-600)" />
                <h4>Thank you!</h4>
                <p>Downloading brochure now...</p>
              </div>
            ) : (
              <form onSubmit={handleBrochureSubmit} className="brochure-modal__form">
                <div className="brochure-modal__field">
                  <label>Full Name</label>
                  <input
                    required
                    type="text"
                    placeholder="Enter your name"
                    value={brochureLead.name}
                    onChange={(e) => setBrochureLead({ ...brochureLead, name: e.target.value })}
                  />
                </div>
                <div className="brochure-modal__field">
                  <label>Mobile Number (for WhatsApp copy)</label>
                  <input
                    required
                    type="tel"
                    placeholder="e.g. 98400 12345"
                    inputMode="numeric"
                    value={brochureLead.phone}
                    onChange={(e) => setBrochureLead({ ...brochureLead, phone: phoneInput(e.target.value) })}
                  />
                </div>
                {brochureError && (
                  <p role="alert" style={{ color: '#d9534f', fontSize: '13px' }}>
                    {brochureError}
                  </p>
                )}
                <div className="brochure-modal__actions">
                  <button type="submit" className="btn btn--gold btn--block">
                    <Download size={15} /> Download PDF Now
                  </button>
                  <button
                    type="button"
                    className="btn btn--outline btn--sm btn--block"
                    onClick={() => setDownloadModal(false)}
                    style={{ marginTop: 8 }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </Section>
  )
}
