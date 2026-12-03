import React, { useRef, useState } from 'react'
import { Upload, Pencil, Trash2, Eye, EyeOff, Star, ArrowLeft, ArrowRight, RefreshCw, Image as ImageIcon, Loader2, ExternalLink, Search } from 'lucide-react'
import { Card, EmptyState, LoadingBlock, ErrorBlock, Badge, btnPrimary, btnGhost, inputCls } from '../common/PageKit'
import { LandModal, Field, TextInput, FormError, useAsync } from '../land/LandKit'
import { listGallery, addGalleryPicture, replaceGalleryPicture, updateGalleryPicture, deleteGalleryPicture, pictureProblem, sitePictureUrl } from '../../lib/websiteApi'
import { getClientUrl } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { useDialog } from '../../context/DialogContext'

function CaptionForm({ picture, onClose, onSave }) {
  const [title, setTitle] = useState(picture.title)
  const [caption, setCaption] = useState(picture.caption)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSave({ url: picture.url, title, caption })
      onClose()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <LandModal
      open
      onClose={onClose}
      title="Picture details"
      subtitle="Shown with the picture in the website gallery."
      footer={
        <>
          <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
          <button type="submit" form="picture-details" className={btnPrimary} disabled={busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save
          </button>
        </>
      }
    >
      <form id="picture-details" onSubmit={submit} className="space-y-4">
        <FormError message={error} />
        <img src={sitePictureUrl(picture.url)} alt="" className="w-full max-h-52 object-contain rounded-xl bg-slate-100" />
        <Field label="Title" htmlFor="picture-title">
          <TextInput id="picture-title" value={title} onChange={setTitle} maxLength={120} placeholder="Main entrance arch" />
        </Field>
        <Field label="Caption" htmlFor="picture-caption">
          <textarea id="picture-caption" rows={3} className={inputCls} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} />
        </Field>
      </form>
    </LandModal>
  )
}

function PictureCard({ picture, index, count, hidden, canEdit, busy, actions }) {
  const icon = 'p-2 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-[#E2EDE8] disabled:opacity-30 disabled:hover:bg-transparent'
  const label = picture.title || `Picture ${index + 1}`
  const btn = (title, Icon, onClick, disabled, cls = icon) => (
    <button type="button" className={cls} onClick={onClick} disabled={busy || disabled} title={title} aria-label={`${title}: ${label}`}>
      <Icon className="w-4 h-4" />
    </button>
  )
  return (
    <li className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden flex flex-col min-w-0">
      <div className="relative aspect-[4/3] bg-slate-100">
        <a href={sitePictureUrl(picture.url)} target="_blank" rel="noreferrer" aria-label={`Open ${label}`}>
          <img src={sitePictureUrl(picture.url)} alt={label} loading="lazy" className={`w-full h-full object-cover ${hidden ? 'opacity-50 grayscale' : ''}`} />
        </a>
        <div className="absolute top-2 left-2 flex gap-1.5">
          {picture.cover && <Badge tone="amber">Cover</Badge>}
          {hidden && <Badge>Hidden</Badge>}
        </div>
        {busy && <div className="absolute inset-0 bg-white/70 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#0F3D2E]" /></div>}
      </div>
      <div className="px-3 pt-2.5 pb-1 flex-1 min-w-0">
        <p className={`text-xs font-bold truncate ${picture.title ? 'text-slate-800' : 'text-slate-400'}`}>{picture.title || 'No title'}</p>
        <p className="text-[11px] text-slate-500 line-clamp-2 min-h-[2lh]">{picture.caption}</p>
      </div>
      {canEdit && (
        <div className="px-1.5 py-1.5 border-t border-slate-100 flex flex-wrap items-center justify-between">
          {!hidden && btn('Move earlier', ArrowLeft, () => actions.update({ url: picture.url, move: -1 }), index === 0)}
          {!hidden && btn('Move later', ArrowRight, () => actions.update({ url: picture.url, move: 1 }), index === count - 1)}
          {!hidden && btn('Make cover picture', Star, () => actions.update({ url: picture.url, cover: true }, 'Cover picture changed.'), picture.cover)}
          {btn('Edit title and caption', Pencil, () => actions.edit(picture))}
          {btn('Replace picture', RefreshCw, () => actions.replace(picture))}
          {hidden
            ? btn('Show on website', Eye, () => actions.update({ url: picture.url, hidden: false }, 'The picture is back on the website.'))
            : btn('Hide from website', EyeOff, () => actions.update({ url: picture.url, hidden: true }, 'The picture is hidden from the website.'))}
          {btn('Delete picture', Trash2, () => actions.remove(picture), false, 'p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-30')}
        </div>
      )}
    </li>
  )
}

export default function GalleryPage({ onShowToast }) {
  const { can } = useAuth()
  const { confirm } = useDialog()
  const canEdit = can('gallery', 'edit')
  const { data, loading, error, reload, setData } = useAsync(() => listGallery().then((d) => d.projects || []))
  const [selectedId, setSelectedId] = useState('')
  const [search, setSearch] = useState('')
  const [busyUrl, setBusyUrl] = useState('')
  const [progress, setProgress] = useState(null) // { done, total }
  const [editing, setEditing] = useState(null)
  const addRef = useRef(null)
  const replaceRef = useRef(null)
  const replaceTarget = useRef(null)

  const projects = data || []
  const project = projects.find((p) => p.id === selectedId) || projects[0] || null
  const listed = projects.filter((p) => !search.trim() || `${p.name} ${p.location}`.toLowerCase().includes(search.trim().toLowerCase()))
  const put = (next) => setData((list) => list.map((p) => (p.id === next.id ? next : p)))
  const working = Boolean(busyUrl) || Boolean(progress)

  const run = async (url, job, message) => {
    setBusyUrl(url)
    try {
      const result = await job()
      put(result.project)
      if (message) onShowToast?.(message)
    } catch (err) {
      onShowToast?.(err.message, 'error')
    } finally {
      setBusyUrl('')
    }
  }

  const upload = async (fileList) => {
    const files = Array.from(fileList || [])
    if (!files.length || !project) return
    const target = project.id
    const failed = []
    let added = 0
    setProgress({ done: 0, total: files.length })
    for (const [i, file] of files.entries()) {
      const problem = pictureProblem(file)
      if (problem) failed.push(problem)
      else {
        try {
          const result = await addGalleryPicture(target, file)
          put(result.project)
          added += 1
        } catch (err) {
          failed.push(`${file.name}: ${err.message}`)
        }
      }
      setProgress({ done: i + 1, total: files.length })
    }
    setProgress(null)
    if (failed.length) onShowToast?.(`${added} added. ${failed[0]}${failed.length > 1 ? ` (+${failed.length - 1} more)` : ''}`, 'error')
    else onShowToast?.(`${added} picture${added === 1 ? '' : 's'} added to the website.`)
  }

  const replaceWith = (file) => {
    const picture = replaceTarget.current
    if (!file || !picture) return
    const problem = pictureProblem(file)
    if (problem) return onShowToast?.(problem, 'error')
    run(picture.url, () => replaceGalleryPicture(project.id, picture.url, file), 'Picture replaced.')
  }

  const actions = {
    update: (patch, message) => run(patch.url, () => updateGalleryPicture(project.id, patch), message),
    edit: setEditing,
    replace: (picture) => {
      replaceTarget.current = picture
      replaceRef.current?.click()
    },
    remove: async (picture) => {
      const ok = await confirm({ title: 'Delete picture', message: `Delete this picture from ${project.name}? It leaves the website and cannot be restored.`, confirmText: 'Delete', type: 'danger' })
      if (ok) run(picture.url, () => deleteGalleryPicture(project.id, picture.url), 'Picture deleted.')
    },
  }

  if (loading && !data) return <Card><LoadingBlock label="Loading project galleries…" /></Card>
  if (error) return <Card bodyClassName="p-0"><ErrorBlock message={error} onRetry={reload} /></Card>
  if (!project) return <Card><EmptyState icon={ImageIcon} title="No projects yet" text="Add a project under Properties, then manage its pictures here." /></Card>

  const grid = (items, hidden) => (
    <ul className="grid grid-cols-1 min-[480px]:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
      {items.map((picture, i) => (
        <PictureCard key={picture.url} picture={picture} index={i} count={items.length} hidden={hidden} canEdit={canEdit} busy={busyUrl === picture.url} actions={actions} />
      ))}
    </ul>
  )

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4 items-start">
      {/* Project chooser: a list on wide screens, a drop-down on small ones */}
      <div className="lg:hidden">
        <label htmlFor="gallery-project" className="sr-only">Project</label>
        <select id="gallery-project" className={inputCls} value={project.id} onChange={(e) => setSelectedId(e.target.value)} disabled={working}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.images.length})</option>)}
        </select>
      </div>
      <Card className="hidden lg:block" bodyClassName="p-2">
        <div className="relative p-1 pb-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-4 top-[calc(50%-2px)] -translate-y-1/2" />
          <input className={`${inputCls} pl-9 py-2 text-xs`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a project" aria-label="Find a project" />
        </div>
        <ul className="max-h-[calc(100vh-260px)] overflow-y-auto space-y-0.5">
          {listed.map((p) => {
            const active = p.id === project.id
            const cover = p.images.find((x) => x.cover) || p.images[0]
            return (
              <li key={p.id}>
                <button type="button" onClick={() => setSelectedId(p.id)} disabled={working} aria-current={active} className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left transition disabled:opacity-60 ${active ? 'bg-[#E2EDE8]' : 'hover:bg-slate-50'}`}>
                  <span className="w-11 h-9 rounded-lg bg-slate-100 overflow-hidden flex items-center justify-center text-slate-400 shrink-0">
                    {cover ? <img src={sitePictureUrl(cover.url)} alt="" loading="lazy" className="w-full h-full object-cover" /> : <ImageIcon className="w-4 h-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-800 truncate">{p.name}</span>
                    <span className="block text-[11px] text-slate-500">{p.images.length} on website{p.hidden.length ? ` · ${p.hidden.length} hidden` : ''}</span>
                  </span>
                </button>
              </li>
            )
          })}
          {!listed.length && <li className="text-xs text-slate-400 text-center py-4">No project matches</li>}
        </ul>
      </Card>

      <div className="space-y-4 min-w-0">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">{project.name}</h2>
            <p className="text-xs text-slate-500 truncate">{project.location || 'Location not set'} · {project.images.length} picture{project.images.length === 1 ? '' : 's'} on the website</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={getClientUrl('/gallery')} target="_blank" rel="noreferrer" className={btnGhost}><ExternalLink className="w-3.5 h-3.5" /> Website gallery</a>
            {canEdit && (
              <button type="button" className={btnPrimary} onClick={() => addRef.current?.click()} disabled={working}>
                {progress ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : 'Upload pictures'}
              </button>
            )}
          </div>
          <input ref={addRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { upload(e.target.files); e.target.value = '' }} />
          <input ref={replaceRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { replaceWith(e.target.files?.[0]); e.target.value = '' }} />
        </div>

        {project.images.length ? grid(project.images, false) : (
          <Card>
            <EmptyState icon={ImageIcon} title="No pictures on the website" text={canEdit ? 'Upload JPG, PNG or WebP pictures of this project.' : 'Nothing has been uploaded for this project.'} />
          </Card>
        )}

        {project.hidden.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Hidden from the website ({project.hidden.length})</h3>
            {grid(project.hidden, true)}
          </section>
        )}
      </div>

      {editing && (
        <CaptionForm
          picture={editing}
          onClose={() => setEditing(null)}
          onSave={async (patch) => {
            const result = await updateGalleryPicture(project.id, patch)
            put(result.project)
            onShowToast?.('Picture details saved.')
          }}
        />
      )}
    </div>
  )
}
