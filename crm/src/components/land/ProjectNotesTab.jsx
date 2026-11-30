import React, { useMemo, useState } from 'react'
import { Plus, Pencil, Trash2, Check, X, Loader2, Pin, PinOff, StickyNote, Search } from 'lucide-react'
import { EmptyState, ErrorBlock, LoadingBlock, btnGhost, btnPrimary } from '../common/PageKit'
import { useDialog } from '../../context/DialogContext'
import { useAsync, fmtDateTime } from './LandKit'
import { listProjectNotes, addProjectNote, updateProjectNote, deleteProjectNote } from '../../lib/landApi'

const inputCls = 'w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/10'

/** Notes about the whole project: add, search, edit, pin and delete. */
export default function ProjectNotesTab({ project, canEdit, onChanged, onShowToast }) {
  const { confirm } = useDialog()
  const { data, loading, error, reload } = useAsync(() => listProjectNotes(project.id), [project.id])
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState(null)
  const [editing, setEditing] = useState(null) // { id, title, note }
  const [query, setQuery] = useState('')

  const notes = useMemo(() => data?.notes || [], [data])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? notes.filter((n) => `${n.title} ${n.note}`.toLowerCase().includes(q)) : notes
  }, [notes, query])
  const changed = () => {
    reload()
    onChanged?.()
  }

  const add = async (e) => {
    e.preventDefault()
    if (!text.trim()) return setFormError('Write the note first.')
    setSaving(true)
    setFormError(null)
    try {
      await addProjectNote(project.id, { title: title.trim(), note: text.trim() })
      setTitle('')
      setText('')
      changed()
    } catch (err) {
      setFormError(err.message)
    } finally {
      setSaving(false)
    }
  }
  const saveEdit = async () => {
    if (!editing.note.trim()) return
    try {
      await updateProjectNote(editing.id, { title: editing.title, note: editing.note })
      setEditing(null)
      changed()
    } catch (err) {
      onShowToast?.(err.message, 'error')
    }
  }
  const togglePin = async (n) => {
    try {
      await updateProjectNote(n.id, { pinned: !n.pinned })
      changed()
    } catch (err) {
      onShowToast?.(err.message, 'error')
    }
  }
  const remove = async (n) => {
    const ok = await confirm({ title: 'Delete note', message: 'Delete this note? This cannot be undone.', confirmText: 'Delete', cancelText: 'Cancel', type: 'danger' })
    if (!ok) return
    try {
      await deleteProjectNote(n.id)
      changed()
    } catch (err) {
      onShowToast?.(err.message, 'error')
    }
  }

  if (loading && !data) return <LoadingBlock label="Loading notes…" />
  if (error && !data) return <ErrorBlock message={error} onRetry={reload} />

  return (
    <div className="space-y-5">
      {canEdit && (
        <form onSubmit={add} className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3">
          <p className="text-sm font-bold text-slate-900">Add a note</p>
          {formError && <p role="alert" className="text-xs text-rose-600">{formError}</p>}
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Title (optional)" aria-label="Note title" className={inputCls} />
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} placeholder="Write a note about this project: negotiation, owner calls, pending work…" aria-label="Note" className={inputCls} />
          <div className="flex justify-end">
            <button type="submit" disabled={saving || !text.trim()} className={btnPrimary}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Add note
            </button>
          </div>
        </form>
      )}

      {notes.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes…" aria-label="Search notes" className={`${inputCls} pl-9`} />
        </div>
      )}

      {notes.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80">
          <EmptyState icon={StickyNote} title="No notes yet" text="Notes you add here are kept with the project, with who wrote them and when." />
        </div>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No note matches your search.</p>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {shown.map((n) => (
            <li key={n.id} className={`bg-white rounded-2xl border p-4 space-y-2 ${n.pinned ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200/80'}`}>
              {editing?.id === n.id ? (
                <div className="space-y-2">
                  <input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} maxLength={120} placeholder="Title" aria-label="Note title" className={inputCls} />
                  <textarea value={editing.note} onChange={(e) => setEditing({ ...editing, note: e.target.value })} rows={4} maxLength={4000} aria-label="Note" className={inputCls} autoFocus />
                  <div className="flex justify-end gap-2">
                    <button type="button" className={btnGhost} onClick={() => setEditing(null)}><X className="w-4 h-4" /> Cancel</button>
                    <button type="button" className={btnPrimary} onClick={saveEdit} disabled={!editing.note.trim()}><Check className="w-4 h-4" /> Save</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {n.title && <p className="text-sm font-bold text-slate-900">{n.title}</p>}
                      <p className="text-[11px] text-slate-400">
                        {fmtDateTime(n.createdAt)}{n.by?.name ? ` · ${n.by.name}` : ''}{n.editedBy ? ` · edited by ${n.editedBy.name}` : ''}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button type="button" onClick={() => togglePin(n)} className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50" aria-label={n.pinned ? 'Unpin note' : 'Pin note'} title={n.pinned ? 'Unpin' : 'Pin to the top'}>
                          {n.pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                        </button>
                        <button type="button" onClick={() => setEditing({ id: n.id, title: n.title || '', note: n.note })} className="p-1.5 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-slate-100" aria-label="Edit note" title="Edit"><Pencil className="w-4 h-4" /></button>
                        <button type="button" onClick={() => remove(n)} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label="Delete note" title="Delete"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    )}
                  </div>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap break-words">{n.note}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
