import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Pencil, Trash2, Check, X, FileText, Image as ImageIcon, Upload, Loader2, FolderPlus, Eye, Download } from 'lucide-react'
import { EmptyState, ErrorBlock, LoadingBlock, btnGhost, btnPrimary } from '../common/PageKit'
import { useDialog } from '../../context/DialogContext'
import { LandModal, Field, TextInput, SelectInput, FormError, FilePreview, useAsync, formatBytes } from './LandKit'
import { listProjectFiles, addProjectSection, renameProjectSection, deleteProjectSection, uploadProjectFile, updateProjectFile, deleteProjectFile, projectFileBlobUrl, downloadBlobUrl } from '../../lib/landApi'
import { plotDocumentProblem, PLOT_DOC_ACCEPT } from '../../lib/plotDocumentsApi'

/** Image thumbnail loaded through the signed-in API. */
function Thumb({ file }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let active = true
    let made = null
    projectFileBlobUrl(file.id)
      .then((u) => {
        made = u
        if (active) setUrl(u)
        else URL.revokeObjectURL(u)
      })
      .catch(() => {})
    return () => {
      active = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [file.id])
  return url ? <img src={url} alt={file.title} className="w-full h-full object-cover" loading="lazy" /> : <div className="w-full h-full grid place-items-center bg-slate-100"><ImageIcon className="w-6 h-6 text-slate-300" /></div>
}

/** Add a photo or document, with its own title, to a section. */
function AddFileModal({ projectId, sections, sectionId, onClose, onSaved }) {
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [section, setSection] = useState(sectionId || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [progress, setProgress] = useState(0)
  const inputRef = useRef(null)

  const choose = (f) => {
    if (!f) return
    const problem = plotDocumentProblem(f)
    if (problem) return setError(problem)
    setError(null)
    setFile(f)
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ''))
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!file) return setError('Choose a photo or document.')
    if (!title.trim()) return setError('Give it a title.')
    setSaving(true)
    setError(null)
    try {
      await uploadProjectFile(projectId, { title: title.trim(), sectionId: section }, file, { onProgress: setProgress })
      onSaved()
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <LandModal
      open
      onClose={onClose}
      title="Add a photo or document"
      subtitle="PDF, JPG or PNG, up to 15 MB. Photos are compressed automatically."
      footer={
        <>
          <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
          <button type="submit" form="add-project-file" className={btnPrimary} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {saving ? `Uploading ${progress ? `${Math.round(progress)}%` : '…'}` : 'Upload'}
          </button>
        </>
      }
    >
      <form id="add-project-file" onSubmit={submit} className="space-y-4" noValidate>
        <FormError message={error} />
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            choose(e.dataTransfer.files?.[0])
          }}
          className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-5 text-center"
        >
          {file ? (
            <p className="text-sm font-semibold text-slate-800 flex items-center justify-center gap-2">
              <FileText className="w-4 h-4 text-[#0F3D2E]" /> {file.name} <span className="text-xs font-normal text-slate-400">{formatBytes(file.size)}</span>
              <button type="button" onClick={() => setFile(null)} className="p-1 text-slate-400 hover:text-rose-600" aria-label="Remove file"><X className="w-4 h-4" /></button>
            </p>
          ) : (
            <>
              <Upload className="w-6 h-6 text-slate-400 mx-auto" />
              <button type="button" onClick={() => inputRef.current?.click()} className="mt-2 text-sm font-bold text-[#0F3D2E] hover:underline">Choose a file</button>
              <p className="text-[11px] text-slate-500 mt-0.5">or drop it here</p>
            </>
          )}
          <input ref={inputRef} type="file" accept={PLOT_DOC_ACCEPT} className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
        </div>
        <Field label="Title" htmlFor="pf-title" required hint="Shown with the file, e.g. “Boundary survey sketch”">
          <TextInput id="pf-title" value={title} onChange={setTitle} maxLength={120} />
        </Field>
        <Field label="Section / phase" htmlFor="pf-section">
          <SelectInput id="pf-section" value={section} onChange={setSection} options={sections.map((s) => ({ value: s.id, label: s.title }))} placeholder="No section" />
        </Field>
      </form>
    </LandModal>
  )
}

/** One file: thumbnail or document row with open, rename, move and delete. */
function FileItem({ file, sections, canEdit, onOpen, onChanged }) {
  const { confirm } = useDialog()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(file.title)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const save = async (patch) => {
    setBusy(true)
    setError(null)
    try {
      await updateProjectFile(file.id, patch)
      setEditing(false)
      onChanged()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    const ok = await confirm({ title: 'Delete file', message: `Delete “${file.title}”? This cannot be undone.`, confirmText: 'Delete', cancelText: 'Cancel', type: 'danger' })
    if (!ok) return
    try {
      await deleteProjectFile(file.id)
      onChanged()
    } catch (err) {
      setError(err.message)
    }
  }

  const controls = (
    <div className="flex items-center gap-0.5">
      <button type="button" onClick={() => onOpen(file)} className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-slate-100" aria-label={`Open ${file.title}`} title="Open"><Eye className="w-4 h-4" /></button>
      <button type="button" onClick={async () => downloadBlobUrl(await projectFileBlobUrl(file.id), file.name)} className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-slate-100" aria-label={`Download ${file.title}`} title="Download"><Download className="w-4 h-4" /></button>
      {canEdit && (
        <>
          <button type="button" onClick={() => setEditing(true)} className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-slate-100" aria-label={`Edit ${file.title}`} title="Rename or move"><Pencil className="w-4 h-4" /></button>
          <button type="button" onClick={remove} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label={`Delete ${file.title}`} title="Delete"><Trash2 className="w-4 h-4" /></button>
        </>
      )}
    </div>
  )

  const editor = editing && (
    <div className="space-y-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} aria-label="Title" className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F3D2E]" autoFocus />
      <select value={file.sectionId || ''} onChange={(e) => save({ sectionId: e.target.value })} aria-label="Move to section" className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg">
        <option value="">No section</option>
        {sections.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={btnGhost} onClick={() => { setEditing(false); setTitle(file.title) }}>Cancel</button>
        <button type="button" className={btnPrimary} disabled={busy || !title.trim()} onClick={() => save({ title })}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Save</button>
      </div>
    </div>
  )

  if (file.kind === 'image') {
    return (
      <div className="group rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button type="button" onClick={() => onOpen(file)} className="block w-full aspect-[4/3] bg-slate-100" aria-label={`View ${file.title}`}>
          <Thumb file={file} />
        </button>
        <div className="p-2.5 space-y-1.5">
          <p className="text-xs font-bold text-slate-900 truncate" title={file.title}>{file.title}</p>
          {editor || controls}
          {!editing && error && <p className="text-xs text-rose-600">{error}</p>}
        </div>
      </div>
    )
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-lg bg-rose-50 text-rose-600 grid place-items-center shrink-0"><FileText className="w-5 h-5" /></span>
        <button type="button" onClick={() => onOpen(file)} className="min-w-0 flex-1 text-left">
          <p className="text-sm font-bold text-slate-900 truncate" title={file.title}>{file.title}</p>
          <p className="text-[11px] text-slate-500 truncate">{file.name} · {formatBytes(file.size)}</p>
        </button>
        {!editing && controls}
      </div>
      {editor && <div className="mt-2">{editor}</div>}
    </div>
  )
}

/**
 * Photos and documents of a land project, organised in sections such as Phase 1 and Phase 2.
 * Every file has its own title; photos show as a gallery, documents as a list.
 */
export default function ProjectFilesTab({ project, canEdit, onChanged, onShowToast }) {
  const { confirm } = useDialog()
  const { data, loading, error, reload } = useAsync(() => listProjectFiles(project.id), [project.id])
  const [newTitle, setNewTitle] = useState('')
  const [addingSection, setAddingSection] = useState(false)
  const [sectionError, setSectionError] = useState(null)
  const [renaming, setRenaming] = useState(null) // { id, title }
  const [upload, setUpload] = useState(null) // section id ('' = none)
  const [preview, setPreview] = useState(null)

  const sections = useMemo(() => data?.sections || [], [data])
  const files = useMemo(() => data?.files || [], [data])
  const changed = () => {
    reload()
    onChanged?.()
  }

  const addSection = async (e) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    setSectionError(null)
    setAddingSection(true)
    try {
      await addProjectSection(project.id, newTitle.trim())
      setNewTitle('')
      changed()
    } catch (err) {
      setSectionError(err.message)
    } finally {
      setAddingSection(false)
    }
  }
  const saveRename = async () => {
    try {
      await renameProjectSection(renaming.id, renaming.title)
      setRenaming(null)
      changed()
    } catch (err) {
      setSectionError(err.message)
    }
  }
  const removeSection = async (s) => {
    const n = files.filter((f) => f.sectionId === s.id).length
    const ok = await confirm({ title: 'Delete section', message: `Delete the section “${s.title}”?${n ? ` Its ${n} file${n === 1 ? '' : 's'} are kept and move to “No section”.` : ''}`, confirmText: 'Delete section', cancelText: 'Cancel', type: 'danger' })
    if (!ok) return
    try {
      await deleteProjectSection(s.id)
      changed()
    } catch (err) {
      onShowToast?.(err.message, 'error')
    }
  }

  if (loading && !data) return <LoadingBlock label="Loading files…" />
  if (error && !data) return <ErrorBlock message={error} onRetry={reload} />

  const groups = [...sections.map((s) => ({ section: s, files: files.filter((f) => f.sectionId === s.id) })), ...(files.some((f) => !f.sectionId) ? [{ section: null, files: files.filter((f) => !f.sectionId) }] : [])]

  const renderFiles = (list) => {
    const images = list.filter((f) => f.kind === 'image')
    const docs = list.filter((f) => f.kind !== 'image')
    return (
      <div className="space-y-3">
        {images.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {images.map((f) => <FileItem key={f.id} file={f} sections={sections} canEdit={canEdit} onOpen={setPreview} onChanged={changed} />)}
          </div>
        )}
        {docs.length > 0 && <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">{docs.map((f) => <FileItem key={f.id} file={f} sections={sections} canEdit={canEdit} onOpen={setPreview} onChanged={changed} />)}</div>}
        {list.length === 0 && <p className="text-xs text-slate-400">Nothing here yet.</p>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {canEdit && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col md:flex-row gap-3 md:items-end">
          <form onSubmit={addSection} className="flex-1 flex flex-col sm:flex-row gap-2 sm:items-end">
            <div className="flex-1">
              <label htmlFor="new-section" className="block text-xs font-semibold text-slate-600 mb-1.5">New section or phase</label>
              <input id="new-section" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={80} placeholder="e.g. Phase 1, Survey documents, Site photos" className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0F3D2E]" />
            </div>
            <button type="submit" disabled={addingSection || !newTitle.trim()} className={btnGhost}>
              {addingSection ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderPlus className="w-4 h-4" />} Add section
            </button>
          </form>
          <button type="button" className={btnPrimary} onClick={() => setUpload(sections[0]?.id || '')}>
            <Plus className="w-4 h-4" /> Add photo or document
          </button>
        </div>
      )}
      {sectionError && <p role="alert" className="text-sm text-rose-600">{sectionError}</p>}

      {groups.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80">
          <EmptyState icon={ImageIcon} title="No files yet" text={canEdit ? 'Create a section such as “Phase 1”, then add photos and documents with their own titles.' : 'No photos or documents have been added to this project.'} />
        </div>
      ) : (
        groups.map(({ section, files: list }) => (
          <section key={section?.id || 'none'} className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              {section && renaming?.id === section.id ? (
                <div className="flex items-center gap-2 flex-1">
                  <input value={renaming.title} onChange={(e) => setRenaming({ ...renaming, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && saveRename()} maxLength={80} aria-label="Section title" className="flex-1 px-3 py-2 text-sm border border-[#0F3D2E] rounded-lg focus:outline-none" autoFocus />
                  <button type="button" onClick={saveRename} className="p-2 rounded-lg text-[#0F3D2E] hover:bg-[#E2EDE8]" aria-label="Save title"><Check className="w-4 h-4" /></button>
                  <button type="button" onClick={() => setRenaming(null)} className="p-2 rounded-lg text-slate-400 hover:bg-slate-100" aria-label="Cancel"><X className="w-4 h-4" /></button>
                </div>
              ) : (
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  {section ? section.title : 'No section'} <span className="text-xs font-medium text-slate-400">{list.length} file{list.length === 1 ? '' : 's'}</span>
                </h3>
              )}
              {canEdit && !(section && renaming?.id === section.id) && (
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => setUpload(section?.id || '')} className={`${btnGhost} !py-1.5 !px-2.5 !text-xs`}><Plus className="w-3.5 h-3.5" /> Add file</button>
                  {section && (
                    <>
                      <button type="button" onClick={() => setRenaming({ id: section.id, title: section.title })} className="p-2 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-slate-100" aria-label={`Rename ${section.title}`}><Pencil className="w-4 h-4" /></button>
                      <button type="button" onClick={() => removeSection(section)} className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label={`Delete section ${section.title}`}><Trash2 className="w-4 h-4" /></button>
                    </>
                  )}
                </div>
              )}
            </div>
            {renderFiles(list)}
          </section>
        ))
      )}

      {upload !== null && <AddFileModal projectId={project.id} sections={sections} sectionId={upload} onClose={() => setUpload(null)} onSaved={() => { onShowToast?.('File added', 'success'); changed() }} />}
      {preview && <FilePreview title={preview.title} name={preview.name} ext={preview.ext} load={() => projectFileBlobUrl(preview.id)} onClose={() => setPreview(null)} />}
    </div>
  )
}
