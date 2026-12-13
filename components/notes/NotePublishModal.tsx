import { NoteArtifactReader, noteArtifactUrl, type ArtifactDownload } from './NoteArtifactReader';
import { DashboardBlock } from './NoteDashboardDialog';
import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Copy, Eye, FileText, Folder, Globe, ImagePlus, LockKeyhole, Upload, X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { defaultPublicOrigin, PORTFOLIO_CATEGORIES, PORTFOLIO_RESOURCE_LABELS, PORTFOLIO_READING_FONTS, isPortfolioReadingFont, portfolioEntryUrl, validatePortfolioMetadata } from '@memolab/config';
import type { PortfolioMetadata } from '@memolab/config';
import { portfolioReadingFontStack, requestFontFamily } from '@memolab/ui/fonts';
import { NoteArticleBody, NoteArticleHeader } from '@memolab/ui/note-article';
import { NoteImage } from '@memolab/ui/note-document';
import { getNoteDocument, getNoteDocumentInfo } from '@memolab/ui/note-document-data';
import { PortfolioTechnologyPicker } from './PortfolioTechnologyPicker';
import { getNoteLinkedPublication, getNoteProjectOutline, uploadNoteImage } from '../../services/apiDatabaseAdapter';
import type { Note, NoteSummary, NoteLinkedPublicationReview, NoteLinkedPublicationSelection, NoteProjectOutline } from '../../types';
import { NoteProjectPages, OutlineImpact, projectBranchIds } from './NoteProjectPages';
import './note-publishing.css';

const publicOrigin = defaultPublicOrigin();
const publicHost = new URL(publicOrigin).host;
const listedArticle = '__listed__';
const listedProject = 'project';
const supportingArticle = '__supporting__';
const projectPagesEnabled = import.meta.env.VITE_NOTES_PROJECT_PAGES_ENABLED === 'true' ||
  (import.meta.env.DEV && import.meta.env.VITE_NOTES_PROJECT_PAGES_ENABLED !== 'false');
const linkedPagesEnabled = import.meta.env.VITE_NOTES_LINKED_PAGES_ENABLED !== 'false';
const slugify = (text: string) => text.toLowerCase().trim().replace(/[^\w\s.-]/g, '').replace(/[\s_]+/g, '-').slice(0, 160);
interface Props {
  isOpen: boolean; onClose: () => void; note: Note; theme?: 'dark' | 'light';
  notes: NoteSummary[];
  onRestoreFocus: () => void;
  onUpdatePublishing: (updates: Partial<Note>, expectedOutlineRevision?: number, linkedPages?: NoteLinkedPublicationSelection) => Promise<void>;
  onOutlineChange: (changed: boolean) => void;
}
export const NotePublishModal: React.FC<Props> = ({ isOpen, onClose, note, notes, theme, onRestoreFocus, onUpdatePublishing, onOutlineChange }) => {
  const id = useId();
  const coverInput = useRef<HTMLInputElement>(null);
  const [dialogSurface, setDialogSurface] = useState<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState(listedArticle);
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [metadata, setMetadata] = useState<PortfolioMetadata>({});
  const [pendingAction, setPendingAction] = useState<'draft' | 'publish' | 'unpublish' | 'cover' | null>(null);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [outline, setOutline] = useState<NoteProjectOutline | null>(null);
  const [outlineError, setOutlineError] = useState('');
  const [outlineAttempt, setOutlineAttempt] = useState(0);
  const [outlineBusy, setOutlineBusy] = useState(false);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const [linkedReview, setLinkedReview] = useState<NoteLinkedPublicationReview | null>(null);
  const [linkedError, setLinkedError] = useState('');
  const [linkedAttempt, setLinkedAttempt] = useState(0);
  const [linkedChoices, setLinkedChoices] = useState(() => new Map<string, boolean>());
  const busy = pendingAction !== null || outlineBusy;
  const hasOutlineControls = projectPagesEnabled && note.portfolioKind === 'project';
  const outlineRootId = hasOutlineControls ? note.id : note.isPublished && projectPagesEnabled ? note.projectRootId : null;

  useEffect(() => {
    setOutline(null);
    setOutlineError('');
    setConfirmUnpublish(false);
    if (!isOpen || !outlineRootId) return;
    let current = true;
    void getNoteProjectOutline(outlineRootId).then(result => {
      if (current) setOutline(result);
    }).catch(failure => { if (current) setOutlineError(failure.message); });
    return () => { current = false; };
  }, [isOpen, outlineRootId, outlineAttempt]);

  useEffect(() => {
    if (!isOpen || !linkedPagesEnabled) return;
    const controller = new AbortController();
    setLinkedReview(null);
    setLinkedError('');
    void getNoteLinkedPublication(note.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setLinkedReview(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setLinkedError(failure.message);
    });
    return () => controller.abort();
  }, [isOpen, note.id, linkedAttempt]);

  useEffect(() => {
    if (!isOpen) return;
    const savedMetadata = note.portfolioMetadata || {};
    setPlacement(note.portfolioKind === 'project' ? listedProject : savedMetadata.supporting || note.projectRootId ? supportingArticle : listedArticle);
    setSlug(note.slug || slugify(note.title) || note.id); setSummary(note.summary || '');
    setCoverUrl(note.coverUrl || '');
    setMetadata(savedMetadata);
    setLinkedChoices(new Map());
    setError(''); setPreview(false);
  }, [isOpen, note.id]);

  const readingFont = isPortfolioReadingFont(metadata.readingFont) ? metadata.readingFont : 'portfolio-default';
  const previewFont = preview ? portfolioReadingFontStack(readingFont) : undefined;
  useEffect(() => {
    if (preview) requestFontFamily('Fredoka');
    if (previewFont) requestFontFamily(previewFont);
  }, [preview, previewFont]);

  const publicUrl = portfolioEntryUrl(note.publishedSlug || note.slug || note.id, publicOrigin);
  const supporting = placement === supportingArticle;
  const project = placement === listedProject;
  const linkedPages = linkedReview?.pages || [];
  const isIncluded = (page: NoteLinkedPublicationReview['pages'][number]) => linkedChoices.get(page.id) ?? page.included;
  const selectedLinks = linkedPages.filter(isIncluded);
  const unpublishedChanges = note.hasUnpublishedChanges || hasOutlineControls && outline?.changed ||
    linkedPages.some(page => page.changed || page.assetsChanged || isIncluded(page) !== page.included) || !!linkedReview?.removed.length;
  const requiresOutline = hasOutlineControls && !outline;
  const requiresLinkedReview = linkedPagesEnabled && (!linkedReview || selectedLinks.some(page => page.unavailable));
  const requiresImpact = Boolean(outlineRootId && !outline);
  const branch = outline && projectBranchIds(outline.active ?? [], note.id);
  const affected = outline ? [...new Map((hasOutlineControls
    ? [...(outline.entries ?? []), ...(outline.active ?? [])]
    : (outline.active ?? []).filter(page => page.childId !== note.id && branch?.has(page.childId))
  ).filter(page => page.reachable).map(page => [page.childId, page])).values()] : [];
  const projectName = project ? metadata.projectName?.trim() || undefined : undefined;
  const setMeta = <K extends keyof PortfolioMetadata>(key: K, value: PortfolioMetadata[K]) => setMetadata(previous => ({ ...previous, [key]: value }));
  const reloadLinks = () => {
    setLinkedReview(null);
    setLinkedError('');
    setLinkedAttempt(attempt => attempt + 1);
  };
  const save = async (isPublished?: boolean) => {
    if (busy || isPublished !== undefined && requiresOutline || isPublished === true && requiresLinkedReview) return;
    setPendingAction(isPublished === undefined ? 'draft' : isPublished ? 'publish' : 'unpublish'); setError('');
    try {
      if (isPublished === false) { await onUpdatePublishing({ isPublished: false }, hasOutlineControls ? outline?.revision : undefined); toast.success('Unpublished'); onClose(); return; }
      await onUpdatePublishing({
        portfolioKind: project ? 'project' : 'article',
        portfolioProjectKey: project ? note.portfolioProjectKey || null : null,
        portfolioMetadata: validatePortfolioMetadata({ ...metadata, projectName, listed: project ? metadata.listed : undefined, supporting: supporting || undefined, featured: supporting ? undefined : metadata.featured }),
        slug: slug || note.id, summary: summary.trim() || null, coverUrl,
        ...(isPublished === undefined ? {} : { isPublished }),
      }, project ? outline?.revision : undefined, isPublished && linkedReview ? {
        expectedPublicationRevision: linkedReview.revision,
        pages: selectedLinks.map(({ id, updatedAt }) => ({ id, updatedAt })),
      } : undefined);
      toast.success(isPublished === undefined ? 'Publishing settings saved as draft' : 'Page published'); onClose();
    } catch (err: any) {
      setError(err.message);
      if (isPublished && err.status === 409 && err.message.includes('Reload linked drafts')) {
        setLinkedReview(null);
        setLinkedError('Review the latest versions before publishing.');
        setPreview(false);
      }
    } finally { setPendingAction(null); }
  };

  async function updateArtifactDownload(attrs: any, download: ArtifactDownload) {
    if (busy) return;
    setPendingAction('draft');
    setError('');
    try {
      const settings = await fetch(`${noteArtifactUrl(note.id, attrs.presentationId)}/settings`, { cache: 'no-store' });
      if (!settings.ok) throw new Error('Could not load this artifact’s presentation settings.');
      const root = `/api/notes/${encodeURIComponent(note.id)}/artifacts/${encodeURIComponent(attrs.artifactId)}/presentations`;
      const response = await fetch(root, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: attrs.versionId, options: { ...await settings.json(), download } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the artifact download setting.');
      const change = (node: any): any => {
        const update = (ref: any) => ref.presentationId === attrs.presentationId ? { ...ref, presentationId: result.id } : ref;
        const next = { ...node };
        if (['artifact', 'importedResult'].includes(node.type)) next.attrs = update(node.attrs);
        if (node.type === 'pythonCell' && Array.isArray(node.attrs?.savedArtifacts)) next.attrs = { ...node.attrs, savedArtifacts: node.attrs.savedArtifacts.map(update) };
        if (node.content) next.content = node.content.map(change);
        return next;
      };
      await onUpdatePublishing({ blocks: change(getNoteDocument(note.blocks)) });
    } catch (err: any) { setError(err.message); }
    finally { setPendingAction(null); }
  }

  return <Dialog open={isOpen} onOpenChange={open => !open && !busy && onClose()}>
    <DialogContent ref={setDialogSurface} className="note-publish-dialog" data-preview={preview ? 'true' : undefined} hideCloseButton onCloseAutoFocus={event => {
      event.preventDefault();
      onRestoreFocus();
    }}>
      <DialogHeader className="note-publish-header">
        <span className="note-publish-header-icon"><Globe size={20} /></span>
        <div className="note-publish-heading">
          <DialogTitle>Publishing settings</DialogTitle>
          <DialogDescription>Save a draft or publish this page publicly at /p/.</DialogDescription>
        </div>
        <Button variant="ghost" size="icon" className="note-publish-close" aria-label="Close publishing settings" disabled={busy} onClick={onClose}><X size={17} /></Button>
      </DialogHeader>

      <div className="note-publish-navigation">
        <div className="note-publish-tabs" role="group" aria-label="Publishing view">
          <Button variant="ghost" size="sm" aria-pressed={!preview} disabled={busy} onClick={() => setPreview(false)}><FileText size={14} />Settings</Button>
          <Button variant="ghost" size="sm" aria-pressed={preview} disabled={busy} onClick={() => setPreview(true)}><Eye size={14} />Preview draft</Button>
        </div>
        <span className="note-publish-status" data-published={!!note.isPublished}>
          {note.isPublished && !unpublishedChanges ? <Check size={12} /> : <span className="note-publish-status-dot" />}
          {note.isPublished ? unpublishedChanges ? 'Unpublished changes' : 'Published' : 'Draft'}
        </span>
      </div>

      <div className="note-publish-body">
        {preview ? <article className="note-publish-preview" aria-label="Portfolio draft preview" style={{ '--note-reading-font': previewFont } as React.CSSProperties}>
          <NoteArticleHeader
            page={{ ...metadata, title: projectName || note.title, icon: note.icon, iconColor: note.iconColor, coverUrl, summary, publishedAt: note.publishedAt }}
            readingMinutes={getNoteDocumentInfo(note.blocks).readingMinutes}
          />
          <NoteArticleBody page={{ blocks: note.blocks, reproducibility: metadata.reproducibility }} theme={theme}
            artifactAdapter={{ artifact: attrs => <NoteArtifactReader noteId={note.id} attrs={attrs} disabled={busy} onDownloadChange={download => void updateArtifactDownload(attrs, download)} />, dashboard: attrs => <DashboardBlock noteId={note.id} attrs={attrs} /> }} />
        </article> : <fieldset className="note-publish-fields" disabled={busy}>
          <div className="note-publish-section">
            <div className="note-publish-field note-publish-placement">
              <label htmlFor={`${id}-placement`}>Portfolio placement</label>
              <Select value={placement} onValueChange={setPlacement} disabled={busy}>
                <SelectTrigger id={`${id}-placement`} aria-label="Portfolio placement" className="note-publish-select"><SelectValue /></SelectTrigger>
                <SelectContent className="note-publish-dropdown">
                  <SelectItem value={listedProject} disabled={!!note.projectRootId}>Project</SelectItem>
                  <SelectItem value={listedArticle}>Listed article</SelectItem>
                  <SelectItem value={supportingArticle}>Supporting article</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {project && projectPagesEnabled && <label className="note-publish-field">Project discovery
              <select className="note-publish-input rounded-lg border px-2 py-2" value={metadata.listed === false ? 'link' : 'listed'} onChange={event => setMeta('listed', event.target.value === 'listed' ? undefined : false)}>
                <option value="listed">Listed in portfolio</option><option value="link">Link only</option>
              </select>
            </label>}
            {supporting && <p className="note-publish-hint">This article has its own URL. In the main article, type <code>[[</code> to link to it from the text.</p>}
            <div className="note-publish-field note-publish-placement">
              <label htmlFor={`${id}-reading-font`}>Default reading font</label>
              <Select value={readingFont} disabled={busy} onValueChange={value => {
                if (isPortfolioReadingFont(value)) {
                  setMeta('readingFont', value === 'portfolio-default' && !note.portfolioMetadata?.readingFont ? undefined : value);
                }
              }}>
                <SelectTrigger id={`${id}-reading-font`} aria-label="Default reading font" className="note-publish-select"><SelectValue /></SelectTrigger>
                <SelectContent className="note-publish-dropdown">
                  {Object.entries(PORTFOLIO_READING_FONTS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {linkedPagesEnabled && (!linkedReview || linkedPages.length > 0 || linkedReview.removed.length > 0) &&
            <section className="note-publish-section" aria-labelledby={`${id}-linked`}>
              <div className="note-publish-section-heading">
                <h3 id={`${id}-linked`}>Linked drafts</h3>
                <p>Include saved versions of these memos. Anyone who can open this page can read the drafts you select.</p>
              </div>
              {!linkedReview && (linkedError ? <div>
                <p role="alert" className="note-publish-hint">{linkedError}</p>
                <Button variant="outline" size="sm" onClick={reloadLinks}>Reload linked drafts</Button>
              </div> : <p role="status" className="note-publish-hint">Loading linked drafts…</p>)}
              {linkedReview && <fieldset aria-labelledby={`${id}-linked`} className="note-publish-linked-pages">
                {linkedPages.map((page, index) => {
                  const checked = isIncluded(page);
                  const detailId = `${id}-linked-detail-${index}`;
                  return <div key={page.id} className="note-publish-linked-page">
                    <label className="note-publish-feature">
                      <strong>{page.title || 'Untitled'}</strong>
                      <input type="checkbox" checked={checked} aria-describedby={checked ? detailId : undefined}
                        onChange={event => {
                          const value = event.target.checked;
                          setLinkedChoices(previous => new Map(previous).set(page.id, value));
                        }} />
                    </label>
                    {checked && <div id={detailId} className="note-publish-hint">
                      {page.changed && <p>Saved draft has unpublished changes.</p>}
                      {page.assetsChanged && <p>Files or dashboards changed since the last release.</p>}
                      {page.unavailable > 0 && <p role="alert">A file is unavailable. Update the linked draft or clear its selection to publish.</p>}
                      {page.files.length > 0 && <ul>{page.files.map((file, index) => <li key={index}>
                        {file.title} · {file.preview ? 'Preview on' : 'Preview off'} · {file.download === 'original' ? 'Original download' : file.download === 'selected' ? 'Selected download' : 'Downloads off'}
                      </li>)}</ul>}
                      {page.dashboardCount > 0 && <p>{page.dashboardCount === 1 ? '1 dashboard' : `${page.dashboardCount} dashboards`}</p>}
                    </div>}
                  </div>;
                })}
              </fieldset>}
              {!!linkedReview?.removed.length && <p className="note-publish-hint">This release will remove access through this memo for {linkedReview.removed.join(', ')}.</p>}
            </section>}

          {project && projectPagesEnabled && (hasOutlineControls
            ? <NoteProjectPages note={note} notes={notes} outline={outline} loadError={outlineError} reload={() => setOutlineAttempt(value => value + 1)}
                onChange={result => { setOutline(result); onOutlineChange(result.changed); }}
                onBusy={setOutlineBusy} onOpenPage={onClose} />
            : <p className="note-publish-hint">Save this page as a project to start adding project pages.</p>)}

          <section className="note-publish-section" aria-labelledby={`${id}-details`}>
            <div className="note-publish-section-heading">
              <h3 id={`${id}-details`}>{supporting ? 'Page details' : 'Portfolio card'}</h3>
              {!supporting && <p>{project ? 'The card uses the page icon and title from the editor. Set a project name to use a different title.' : 'The card uses the page icon and title from the editor.'}</p>}
            </div>
            {project && <div className="note-publish-field">
              <label htmlFor={`${id}-project-name`}>Project name <span>optional</span></label>
              <Input id={`${id}-project-name`} value={metadata.projectName || ''} onChange={event => setMeta('projectName', event.target.value)} placeholder="Name shown on the portfolio" maxLength={500} className="note-publish-input" />
            </div>}
            <div className="note-publish-field">
              <label htmlFor={`${id}-summary`}>Summary</label>
              <Textarea id={`${id}-summary`} rows={3} value={summary} onChange={event => setSummary(event.target.value)} placeholder="Short description for portfolio preview..." className="note-publish-input note-publish-summary" />
            </div>
            <PortfolioTechnologyPicker languages={metadata.languages} technologies={metadata.technologies} disabled={busy} dialogSurface={dialogSurface}
              onChange={updates => setMetadata(previous => ({ ...previous, ...updates }))} />
            <div className="note-publish-field">
              <label htmlFor={`${id}-tags`}>Tags <span>optional</span></label>
              <Input id={`${id}-tags`} aria-label="Tags" value={(metadata.tags || []).join(', ')} onChange={event => setMeta('tags', event.target.value.split(',').map(tag => tag.trimStart()))} placeholder="AI, Data science, Design" className="note-publish-input" />
              <p className="note-publish-hint">Separate tags with commas.</p>
            </div>
            <div className="note-publish-grid">
              <div className="note-publish-field"><label htmlFor={`${id}-github`}>GitHub URL</label><Input id={`${id}-github`} aria-label="GitHub URL" value={metadata.githubLink || ''} onChange={event => setMeta('githubLink', event.target.value)} placeholder="https://github.com/…" className="note-publish-input" /></div>
              <div className="note-publish-field"><label htmlFor={`${id}-demo`}>Live demo URL</label><Input id={`${id}-demo`} aria-label="Live demo URL" value={metadata.demoUrl || ''} onChange={event => setMeta('demoUrl', event.target.value)} placeholder="https://…" className="note-publish-input" /></div>
            </div>
            <details className="note-publish-disclosure">
              <summary><span className="note-publish-disclosure-icon"><ImagePlus size={16} /></span><span><strong>Cover image</strong><small>Add an image or animated GIF</small></span><ChevronDown size={16} /></summary>
              <div className="note-publish-disclosure-body">
                {coverUrl && <div className="note-publish-cover"><NoteImage src={coverUrl} alt="Cover preview" /><Button variant="secondary" size="sm" disabled={busy} onClick={() => setCoverUrl('')}>Remove cover</Button></div>}
                <div className="note-publish-field"><label htmlFor={`${id}-cover`}>Cover URL</label><Input id={`${id}-cover`} aria-label="Cover URL" value={coverUrl} onChange={event => setCoverUrl(event.target.value)} placeholder="https://…" className="note-publish-input" /></div>
                <div className="note-publish-cover-upload">
                  <input ref={coverInput} aria-label="Upload cover" type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={async event => {
                    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
                    setPendingAction('cover'); setError('');
                    try { setCoverUrl(await uploadNoteImage(note.id, file)); } catch (err: any) { setError(err.message); } finally { setPendingAction(null); }
                  }} />
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => coverInput.current?.click()}><Upload size={14} />{pendingAction === 'cover' ? 'Uploading…' : 'Upload image'}</Button><span>PNG, JPG, WebP or GIF · up to 5 MB</span>
                </div>
              </div>
            </details>
          </section>

          <div className="note-publish-section">
            <div className="note-publish-field">
              <label htmlFor={`${id}-slug`}>URL slug</label>
              <div className="note-publish-url-field"><span>{publicHost}/p/</span><Input id={`${id}-slug`} aria-label="URL slug" placeholder="slug-name" value={slug} onChange={event => setSlug(slugify(event.target.value))} /></div>
              {note.isPublished && slug !== (note.publishedSlug || note.slug) && <p className="note-publish-hint">Your previous published URL will continue to redirect to this page.</p>}
            </div>
          </div>

          <details className="note-publish-disclosure">
            <summary><span className="note-publish-disclosure-icon"><Folder size={16} /></span><span><strong>Page specifications</strong><small>Category, resources and reproducibility</small></span><ChevronDown size={16} /></summary>
            <div className="note-publish-disclosure-body">
              <div className="note-publish-field">
                <label htmlFor={`${id}-category`}>Category</label>
                <select id={`${id}-category`} className="note-publish-input" value={metadata.category || ''} onChange={event => setMeta('category', (event.target.value || undefined) as PortfolioMetadata['category'])}><option value="">None</option>{Object.entries(PORTFOLIO_CATEGORIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
              </div>
              <div className="note-publish-grid">{Object.entries(PORTFOLIO_RESOURCE_LABELS).map(([type, label]) => <div key={type} className="note-publish-field">
                <label htmlFor={`${id}-resource-${type}`}>{label} URL</label>
                <Input type="url" maxLength={2000} className="note-publish-input" id={`${id}-resource-${type}`} value={metadata.resources?.find(item => item.type === type)?.url || ''}
                  onChange={event => setMeta('resources', [...(metadata.resources || []).filter(item => item.type !== type), { type: type as NonNullable<PortfolioMetadata['resources']>[number]['type'], url: event.target.value }].filter(item => item.url))} />
              </div>)}</div>
              <div className="note-publish-field"><label htmlFor={`${id}-reproducibility`}>Reproducibility</label><Textarea id={`${id}-reproducibility`} maxLength={4000} value={metadata.reproducibility || ''} onChange={event => setMeta('reproducibility', event.target.value)} /></div>
              <div className="note-publish-grid note-publish-grid-three">{(['role', 'period', 'status'] as const).map(key => <div className="note-publish-field" key={key}><label htmlFor={`${id}-${key}`}>{key === 'period' ? 'Project period' : key === 'role' ? 'Role' : 'Status'}</label><Input id={`${id}-${key}`} aria-label={key} value={metadata[key] || ''} onChange={event => setMeta(key, event.target.value)} placeholder={key === 'role' ? 'Developer' : key === 'period' ? '2026' : 'In progress'} className="note-publish-input" /></div>)}</div>
            </div>
          </details>

          {!supporting && <label className="note-publish-feature"><span><strong>Feature on homepage</strong><small>Give this page priority in the Projects section.</small></span><input type="checkbox" checked={metadata.featured ?? false} onChange={event => setMeta('featured', event.target.checked)} /></label>}
        </fieldset>}
      </div>

      <div className="note-publish-footer">
        {error && <p role="alert" className="note-publish-error">{error}</p>}
        {note.isPublished && <div className="note-published-link"><a href={publicUrl} target="_blank" rel="noopener noreferrer"><Globe size={14} />Open published page<ArrowUpRight size={13} /></a><Button variant="ghost" size="sm" disabled={busy} onClick={async () => { try { await navigator.clipboard.writeText(publicUrl); toast.success('Public URL copied'); } catch { setError('Could not copy. Select the published link and copy its URL.'); } }}><Copy size={13} />Copy link</Button></div>}
        {confirmUnpublish && <OutlineImpact pages={affected} />}
        {outlineError && <Button variant="outline" size="sm" onClick={() => setOutlineAttempt(value => value + 1)}>Retry loading project pages</Button>}
        <div className="note-publish-actions">
          {note.isPublished ? <div className="flex flex-wrap gap-1">
            <Button variant="ghost" size="sm" disabled={busy || requiresImpact} className="note-publish-unpublish" onClick={() => {
              if (!confirmUnpublish && affected.length) setConfirmUnpublish(true);
              else void save(false);
            }}>{pendingAction === 'unpublish' ? 'Unpublishing…' : confirmUnpublish ? 'Confirm unpublish' : 'Unpublish'}</Button>
            {confirmUnpublish && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmUnpublish(false)}>Cancel</Button>}
          </div> : <span className="note-publish-private"><LockKeyhole size={13} />Draft edits stay private</span>}
          <div><Button variant="outline" disabled={busy} onClick={() => save()}>{pendingAction === 'draft' ? 'Saving…' : 'Save draft'}</Button><Button className="note-publish-primary" disabled={busy || requiresOutline || requiresLinkedReview} onClick={() => save(true)}>{pendingAction === 'publish' ? 'Publishing…' : note.isPublished ? 'Publish updates' : 'Publish'}<ArrowUpRight size={15} /></Button></div>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
};
