import React, { useMemo, useRef, useState } from 'react'
import { Plus, Search, Pencil, Trash2, Eye, EyeOff, ExternalLink, Newspaper, Upload, Loader2, Send } from 'lucide-react'
import { Card, EmptyState, LoadingBlock, ErrorBlock, Badge, btnPrimary, btnGhost, inputCls } from '../common/PageKit'
import { LandModal, Field, TextInput, SelectInput, FormError, useAsync, fmtDate } from '../land/LandKit'
import { listNews, createNews, updateNews, deleteNews, uploadNewsPicture, pictureProblem, sitePictureUrl } from '../../lib/websiteApi'
import { getClientUrl } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'
import { useDialog } from '../../context/DialogContext'

const CATEGORIES = ['News', 'Project update', 'Market insights', 'Announcement', 'Events', 'Investment guide']
const STATE = {
  Published: { tone: 'green', hint: 'Visible on the website' },
  Scheduled: { tone: 'blue', hint: 'Appears on its publish date' },
  Draft: { tone: 'amber', hint: 'Not on the website yet' },
  Hidden: { tone: 'slate', hint: 'Taken off the website' },
}
export const newsStateOf = (a) => (a.status === 'draft' ? 'Draft' : a.status === 'hidden' ? 'Hidden' : new Date(a.publishAt) > new Date() ? 'Scheduled' : 'Published')

const pad = (n) => String(n).padStart(2, '0')
const toLocalInput = (value) => {
  const d = value ? new Date(value) : new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function ArticleForm({ article, categories, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({
    title: article?.title || '',
    category: article?.category || 'News',
    author: article?.author || 'Crystal Estates',
    publishAt: toLocalInput(article?.publishAt),
    status: article?.status || 'draft',
    excerpt: article?.excerpt || '',
    image: article?.image || '',
    body: article?.body || '',
  }))
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }))

  const upload = async (file) => {
    if (!file) return
    const problem = pictureProblem(file)
    if (problem) return setError(problem)
    setError('')
    setBusy('image')
    try {
      const { url } = await uploadNewsPicture(file)
      set('image')(url)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const save = async (status) => {
    if (!form.title.trim()) return setError('Enter the headline.')
    if (status === 'published' && !form.body.trim()) return setError('Write the article before publishing it.')
    setError('')
    setBusy(status)
    const payload = { ...form, status, publishAt: form.publishAt ? new Date(form.publishAt).toISOString() : '' }
    try {
      const { article: saved } = article ? await updateNews(article.id, payload) : await createNews(payload)
      onSaved(saved, Boolean(article))
    } catch (err) {
      setError(err.message)
      setBusy('')
    }
  }

  return (
    <LandModal
      open
      onClose={busy ? () => {} : onClose}
      width="max-w-2xl"
      title={article ? 'Edit article' : 'New article'}
      subtitle="Published articles appear on the website’s News page."
      footer={
        <>
          <button type="button" className={btnGhost} onClick={onClose} disabled={Boolean(busy)}>Cancel</button>
          <button type="button" className={btnGhost} onClick={() => save(form.status === 'published' ? 'draft' : form.status)} disabled={Boolean(busy)}>
            {busy && busy !== 'published' && busy !== 'image' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {form.status === 'hidden' ? 'Save as hidden' : form.status === 'published' ? 'Move to draft' : 'Save draft'}
          </button>
          <button type="button" className={btnPrimary} onClick={() => save('published')} disabled={Boolean(busy)}>
            {busy === 'published' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {article?.status === 'published' ? 'Update article' : 'Publish'}
          </button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
        <FormError message={error} />
        <Field label="Headline" htmlFor="news-title" required>
          <TextInput id="news-title" value={form.title} onChange={set('title')} maxLength={180} placeholder="New plots open in Somamangalam" />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Category" htmlFor="news-category">
            <TextInput id="news-category" value={form.category} onChange={set('category')} list="news-categories" maxLength={60} />
            <datalist id="news-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Author" htmlFor="news-author">
            <TextInput id="news-author" value={form.author} onChange={set('author')} maxLength={100} />
          </Field>
          <Field label="Publish date" htmlFor="news-date" hint="A future date schedules it.">
            <TextInput id="news-date" type="datetime-local" value={form.publishAt} onChange={set('publishAt')} />
          </Field>
        </div>

        <Field label="Cover picture" hint="JPG, PNG or WebP. A wide picture looks best.">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <div className="w-full sm:w-44 aspect-[16/10] rounded-xl bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center text-slate-400">
              {form.image ? <img src={sitePictureUrl(form.image)} alt="Cover of this article" className="w-full h-full object-cover" /> : <Newspaper className="w-6 h-6" />}
            </div>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
            <button type="button" className={btnGhost} onClick={() => fileRef.current?.click()} disabled={Boolean(busy)}>
              {busy === 'image' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {form.image ? 'Change picture' : 'Upload picture'}
            </button>
          </div>
        </Field>

        <Field label="Short summary" htmlFor="news-excerpt" hint="Shown on news cards. Left empty, the start of the article is used.">
          <textarea id="news-excerpt" rows={2} className={inputCls} value={form.excerpt} onChange={(e) => set('excerpt')(e.target.value)} maxLength={400} />
        </Field>
        <Field label="Article" htmlFor="news-body" required hint="Leave a blank line between paragraphs. Start a line with “## ” for a heading or “- ” for a list. Wrap words in **two stars** for bold.">
          <textarea id="news-body" rows={12} className={`${inputCls} leading-relaxed`} value={form.body} onChange={(e) => set('body')(e.target.value)} maxLength={40000} />
        </Field>
        {article && (
          <Field label="Visibility" htmlFor="news-status">
            <SelectInput
              id="news-status"
              value={form.status}
              onChange={set('status')}
              options={[{ value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }, { value: 'hidden', label: 'Hidden from website' }]}
            />
          </Field>
        )}
      </form>
    </LandModal>
  )
}

export default function NewsPage({ onShowToast }) {
  const { can } = useAuth()
  const { confirm } = useDialog()
  const canEdit = can('news', 'edit')
  const { data, loading, error, reload, setData } = useAsync(() => listNews().then((d) => d.articles || []))
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [editing, setEditing] = useState(null) // article, or 'new'
  const [busyId, setBusyId] = useState('')

  const articles = useMemo(() => data || [], [data])
  const counts = useMemo(() => {
    const c = { All: articles.length, Published: 0, Scheduled: 0, Draft: 0, Hidden: 0 }
    articles.forEach((a) => { c[newsStateOf(a)] += 1 })
    return c
  }, [articles])
  const categories = useMemo(() => [...new Set([...CATEGORIES, ...articles.map((a) => a.category).filter(Boolean)])], [articles])
  const shown = articles.filter((a) => {
    if (filter !== 'All' && newsStateOf(a) !== filter) return false
    const q = search.trim().toLowerCase()
    return !q || [a.title, a.category, a.author, a.excerpt].join(' ').toLowerCase().includes(q)
  })

  const byDate = (list) => [...list].sort((a, b) => new Date(b.publishAt) - new Date(a.publishAt))
  const onSaved = (saved, existed) => {
    setData((list) => byDate(existed ? list.map((a) => (a.id === saved.id ? saved : a)) : [saved, ...(list || [])]))
    setEditing(null)
    onShowToast?.({ Published: 'Published. It is on the website now.', Scheduled: 'Scheduled for its publish date.', Draft: 'Saved as draft.', Hidden: 'Saved and hidden from the website.' }[newsStateOf(saved)])
  }

  const setStatus = async (a, status) => {
    setBusyId(a.id)
    try {
      const { article } = await updateNews(a.id, { status })
      setData((list) => list.map((x) => (x.id === article.id ? article : x)))
      onShowToast?.(status === 'published' ? 'The article is on the website.' : 'The article is hidden from the website.')
    } catch (err) {
      onShowToast?.(err.message, 'error')
    } finally {
      setBusyId('')
    }
  }

  const remove = async (a) => {
    const ok = await confirm({ title: 'Delete article', message: `Delete “${a.title}”? It leaves the website and cannot be restored.`, confirmText: 'Delete', type: 'danger' })
    if (!ok) return
    setBusyId(a.id)
    try {
      await deleteNews(a.id)
      setData((list) => list.filter((x) => x.id !== a.id))
      onShowToast?.('Article deleted.')
    } catch (err) {
      onShowToast?.(err.message, 'error')
    } finally {
      setBusyId('')
    }
  }

  const iconBtn = 'p-2 rounded-lg text-slate-500 hover:text-[#0F3D2E] hover:bg-[#E2EDE8] disabled:opacity-50'
  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
        <div className="flex gap-1.5 overflow-x-auto pb-1 lg:pb-0" role="tablist" aria-label="Filter by visibility">
          {Object.keys(counts).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              onClick={() => setFilter(k)}
              className={`shrink-0 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${filter === k ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white' : 'bg-white border-slate-200 text-slate-600 hover:border-[#0F3D2E]'}`}
            >
              {k} <span className="tabular-nums opacity-70">{counts[k]}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1 lg:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={`${inputCls} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search news" aria-label="Search news" />
          </div>
          {canEdit && (
            <button type="button" className={`${btnPrimary} shrink-0`} onClick={() => setEditing('new')} disabled={loading || Boolean(error)}>
              <Plus className="w-4 h-4" /> New article
            </button>
          )}
        </div>
      </div>

      {loading && !data ? (
        <Card><LoadingBlock label="Loading news…" /></Card>
      ) : error ? (
        <Card bodyClassName="p-0"><ErrorBlock message={error} onRetry={reload} /></Card>
      ) : !shown.length ? (
        <Card>
          <EmptyState icon={Newspaper} title={articles.length ? 'No articles match' : 'No news yet'} text={articles.length ? 'Try another filter or search.' : 'Write the first article for the website.'} />
        </Card>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {shown.map((a) => {
            const state = newsStateOf(a)
            return (
              <li key={a.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_8px_rgba(0,0,0,0.03)] overflow-hidden flex flex-col min-w-0">
                <div className="aspect-[16/9] bg-slate-100">
                  <img src={sitePictureUrl(a.image)} alt="" loading="lazy" className="w-full h-full object-cover" />
                </div>
                <div className="p-4 flex-1 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={STATE[state].tone}>{state}</Badge>
                    <span className="text-[11px] text-slate-500">{fmtDate(a.publishAt)}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 leading-snug line-clamp-2">{a.title}</h3>
                  <p className="text-xs text-slate-500 line-clamp-2">{a.excerpt || STATE[state].hint}</p>
                  <p className="text-[11px] font-semibold text-slate-400 mt-auto truncate">{a.category} · {a.author}</p>
                </div>
                <div className="px-3 py-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  {state === 'Published' ? (
                    <a href={getClientUrl(`/news/${a.slug}`)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F3D2E] hover:underline px-1">
                      <ExternalLink className="w-3.5 h-3.5" /> View on website
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-400 px-1">{STATE[state].hint}</span>
                  )}
                  {canEdit && (
                    <div className="flex items-center gap-0.5">
                      {busyId === a.id && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
                      {a.status === 'published' ? (
                        <button type="button" className={iconBtn} onClick={() => setStatus(a, 'hidden')} disabled={Boolean(busyId)} aria-label={`Hide ${a.title} from the website`} title="Hide from website"><EyeOff className="w-4 h-4" /></button>
                      ) : (
                        <button type="button" className={iconBtn} onClick={() => setStatus(a, 'published')} disabled={Boolean(busyId)} aria-label={`Publish ${a.title}`} title="Publish"><Eye className="w-4 h-4" /></button>
                      )}
                      <button type="button" className={iconBtn} onClick={() => setEditing(a)} disabled={Boolean(busyId)} aria-label={`Edit ${a.title}`} title="Edit"><Pencil className="w-4 h-4" /></button>
                      <button type="button" className="p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-50" onClick={() => remove(a)} disabled={Boolean(busyId)} aria-label={`Delete ${a.title}`} title="Delete"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editing && <ArticleForm article={editing === 'new' ? null : editing} categories={categories} onClose={() => setEditing(null)} onSaved={onSaved} />}
    </div>
  )
}
