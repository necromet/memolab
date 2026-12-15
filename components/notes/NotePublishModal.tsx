import { NoteArtifactReader, noteArtifactUrl, type ArtifactDownload } from './NoteArtifactReader';
import { DashboardBlock } from './NoteDashboardDialog';
import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Copy, Eye, FileText, Folder, Globe, ImagePlus, Link2, LockKeyhole, Share2, Tags, Upload, X } from 'lucide-react';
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
import { useAuth } from '../../hooks/useAuth';
import type { Note, NoteSummary, NoteLinkedPublicationReview, NoteLinkedPublicationSelection, NoteProjectOutline } from '../../types';
import { NoteProjectPages, OutlineImpact, projectBranchIds } from './NoteProjectPages';
import './note-publishing.css';

const publicOrigin = defaultPublicOrigin();
const publicHost = new URL(publicOrigin).host;
const views = [
  { value: 'sharing', label: 'Sharing', icon: Link2 },
  { value: 'details', label: 'Details', icon: FileText },
  { value: 'preview', label: 'Preview', icon: Eye },
] as const;
type View = typeof views[number]['value'] | 'published' | 'unpublish';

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
  const { user } = useAuth();
  const id = useId();
  const coverInput = useRef<HTMLInputElement>(null);
  const [dialogSurface, setDialogSurface] = useState<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState(listedArticle);
  const [slug, setSlug] = useState('');
  const [summary, setSummary] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [metadata, setMetadata] = useState<PortfolioMetadata>({});
  const [pendingAction, setPendingAction] = useState<'draft' | 'publish' | 'unpublish' | 'cover' | null>(null);
  const [view, setView] = useState<View>('sharing');
  const preview = view === 'preview';
  const published = view === 'published';
  const confirmUnpublish = view === 'unpublish';
  const linkInput = useRef<HTMLTextAreaElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const [editingSlug, setEditingSlug] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [outline, setOutline] = useState<NoteProjectOutline | null>(null);
  const [outlineError, setOutlineError] = useState('');
  const [outlineAttempt, setOutlineAttempt] = useState(0);
  const [outlineBusy, setOutlineBusy] = useState(false);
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
    setSlug(note.slug || slugify(note.title) || note.id);
    setEditingSlug(Boolean(note.publishedSlug && note.slug !== note.publishedSlug));
    setSummary(note.summary || '');
    setCoverUrl(note.coverUrl || '');
    setMetadata(savedMetadata);
    setLinkedChoices(new Map());
    setError('');
    setCopied(false);
    setView('sharing');
  }, [isOpen, note.id]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (published) copyButton.current?.focus();
    if (confirmUnpublish) cancelButton.current?.focus();
  }, [published, confirmUnpublish]);

  const readingFont = isPortfolioReadingFont(metadata.readingFont) ? metadata.readingFont : 'portfolio-default';
  const previewFont = preview ? portfolioReadingFontStack(readingFont) : undefined;
  useEffect(() => {
    if (preview) requestFontFamily('Fredoka');
    if (previewFont) requestFontFamily(previewFont);
  }, [preview, previewFont]);

  const publicUrl = portfolioEntryUrl(note.publishedSlug || note.slug || note.id, publicOrigin, user?.username);
  const slugChanged = slug !== (note.publishedSlug || note.slug || note.id);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      toast.error('Copy the selected link manually.');
    }
  };
  const supporting = placement === supportingArticle;
  const project = placement === listedProject;
  const linkedPages = linkedReview?.pages || [];
  const isIncluded = (page: NoteLinkedPublicationReview['pages'][number]) => linkedChoices.get(page.id) ?? page.included;
  const selectedLinks = linkedPages.filter(isIncluded);
  const detailsChanged = summary.trim() !== (note.summary || '') || coverUrl !== (note.coverUrl || '') ||
    project !== (note.portfolioKind === 'project') || supporting !== Boolean(note.portfolioMetadata?.supporting || note.projectRootId) ||
    JSON.stringify(metadata) !== JSON.stringify(note.portfolioMetadata || {});
  const unpublishedChanges = slugChanged || detailsChanged || note.hasUnpublishedChanges || hasOutlineControls && outline?.changed ||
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
    if (isPublished !== false && (!slug || slug === '.' || slug === '..')) {
      setView('sharing');
      setEditingSlug(true);
      setError('Enter a URL slug other than a single or double dot.');
      return;
    }
    setPendingAction(isPublished === undefined ? 'draft' : isPublished ? 'publish' : 'unpublish'); setError('');
    try {
      if (isPublished === false) { await onUpdatePublishing({ isPublished: false }, hasOutlineControls ? outline?.revision : undefined); toast.success('Unpublished'); onClose(); return; }
      await onUpdatePublishing({
        portfolioKind: project ? 'project' : 'article',
        portfolioProjectKey: project ? note.portfolioProjectKey || null : null,
        portfolioMetadata: validatePortfolioMetadata({ ...metadata, projectName, listed: project ? metadata.listed : undefined, supporting: supporting || undefined, featured: supporting ? undefined : metadata.featured }),
        slug, summary: summary.trim() || null, coverUrl,
        ...(isPublished === undefined ? {} : { isPublished }),
      }, project ? outline?.revision : undefined, isPublished && linkedReview ? {
        expectedPublicationRevision: linkedReview.revision,
        pages: selectedLinks.map(({ id, updatedAt }) => ({ id, updatedAt })),
      } : undefined);
      if (isPublished) {
        setCopied(false);
        setView('published');
      } else {
        toast.success('Draft saved');
        onClose();
      }
    } catch (err: any) {
      setError(err.message);
      if (/slug|URL is already reserved/i.test(err.message)) {
        setView('sharing');
        setEditingSlug(true);
      }
      if (isPublished && err.status === 409 && err.message.includes('Reload linked drafts')) {
        setLinkedReview(null);
        setLinkedError('Review the latest versions before publishing.');
        setView('sharing');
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

  const slugField = (
    <div className="note-publish-field">
      <label htmlFor={`${id}-slug`}>{note.isPublished ? 'URL for the next update' : 'Share link'}</label>
      <div className="note-publish-url-field">
        <span>{publicHost}/p/{user?.username ? `${user.username}/` : ''}</span>
        <Input id={`${id}-slug`} aria-label="URL slug" placeholder="memo-name" value={slug} maxLength={160}
          autoCapitalize="off" spellCheck={false} onChange={event => {
            setSlug(slugify(event.target.value));
            setError('');
          }} />
      </div>
      {note.isPublished && slugChanged && <p className="note-publish-hint">The current link will redirect to the new URL when you publish updates.</p>}
    </div>
  );

  return <Dialog open={isOpen} onOpenChange={open => !open && !busy && onClose()}>
    <DialogContent ref={setDialogSurface} className="note-publish-dialog" data-preview={preview ? 'true' : undefined} hideCloseButton onCloseAutoFocus={event => {
      event.preventDefault();
      onRestoreFocus();
    }}>
      <DialogHeader className="note-publish-header">
        <span className="note-publish-header-icon" data-success={published}>
          {published ? <Check size={20} /> : confirmUnpublish ? <LockKeyhole size={19} /> : <Share2 size={19} />}
        </span>
        <div className="note-publish-heading">
          <div className="note-publish-title">
            <DialogTitle>{published ? 'Memo published' : confirmUnpublish ? 'Unpublish memo?' : 'Share memo'}</DialogTitle>
            {!published && !confirmUnpublish && (
              <span className="note-publish-status" data-published={note.isPublished && !unpublishedChanges}>
                <span className="note-publish-status-dot" />
                {note.isPublished ? unpublishedChanges ? 'Unpublished changes' : 'Published' : 'Draft'}
              </span>
            )}
          </div>
          <DialogDescription title={note.title}>{note.title || 'Untitled'}</DialogDescription>
        </div>
        <Button variant="ghost" size="icon" className="note-publish-close" aria-label="Close sharing" disabled={busy} onClick={onClose}><X size={18} /></Button>
      </DialogHeader>

      {!published && !confirmUnpublish && (
        <div className="note-publish-tabs" role="group" aria-label="Publishing view">
          {views.map(({ value, label, icon: Icon }) => (
            <Button key={value} variant="ghost" size="sm" aria-pressed={view === value}
              disabled={busy} onClick={() => setView(value)}>
              <Icon size={15} />{label}
            </Button>
          ))}
        </div>
      )}

      <div key={view} className="note-publish-body">
        {confirmUnpublish && (
          <div className="note-publish-section">
            <p>The shared link will stop working. Your memo will stay in your workspace as a private draft.</p>
            <OutlineImpact pages={affected} />
          </div>
        )}

        {(view === 'sharing' || published) && (
          <fieldset className="note-publish-fields" disabled={busy}>
            <section className="note-publish-section">
              <div className="note-publish-access">
                <Globe size={19} aria-hidden="true" />
                <div className="note-publish-section-heading">
                  <h3>Anyone with the link</h3>
                  <p>{note.isPublished
                    ? 'Readers can view the published version without signing in. Draft edits stay private.'
                    : 'Once published, anyone with this link can read the memo without signing in.'}</p>
                </div>
              </div>
              {note.isPublished ? (
                <>
                  <div className="note-published-link">
                    <div>
                      <Link2 size={16} aria-hidden="true" />
                      <textarea ref={linkInput} aria-label="Published link" value={publicUrl} rows={2} readOnly
                        onFocus={event => event.currentTarget.select()} />
                      <a href={publicUrl} target="_blank" rel="noopener noreferrer" aria-label="Open shared link" title="Open shared link">
                        <ArrowUpRight size={18} />
                      </a>
                    </div>
                    <Button ref={copyButton} variant={published ? 'default' : 'outline'} onClick={copyLink} aria-live="polite">
                      {copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy link'}
                    </Button>
                  </div>
                  {!published && (
                    <details className="note-publish-edit-link" open={editingSlug} onToggle={event => setEditingSlug(event.currentTarget.open)}>
                      <summary>Change URL <ChevronDown size={14} /></summary>
                      {slugField}
                    </details>
                  )}
                </>
              ) : slugField}
            </section>
            {!published && linkedPagesEnabled && (!linkedReview || linkedPages.length > 0 || linkedReview.removed.length > 0) &&
              <section className="note-publish-section" aria-labelledby={`${id}-linked`}>
                <div className="note-publish-section-heading">
                  <h3 id={`${id}-linked`}>Linked drafts {linkedReview && `(${selectedLinks.length} selected)`}</h3>
                  <p>Publishing includes the saved versions of selected drafts. Saving a draft does not keep these selections.</p>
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
          </fieldset>
        )}

        {preview && <article className="note-publish-preview" aria-label="Memo draft preview" style={{ '--note-reading-font': previewFont } as React.CSSProperties}>
          <NoteArticleHeader
            page={{ ...metadata, title: projectName || note.title, icon: note.icon, iconColor: note.iconColor, coverUrl, summary, publishedAt: note.publishedAt }}
            readingMinutes={getNoteDocumentInfo(note.blocks).readingMinutes}
          />
          <NoteArticleBody page={{ blocks: note.blocks, reproducibility: metadata.reproducibility }} theme={theme}
            artifactAdapter={{ artifact: attrs => <NoteArtifactReader noteId={note.id} attrs={attrs} disabled={busy} onDownloadChange={download => void updateArtifactDownload(attrs, download)} />, dashboard: attrs => <DashboardBlock noteId={note.id} attrs={attrs} /> }} />
        </article>}

        {view === 'details' && <fieldset className="note-publish-fields note-publish-details" disabled={busy}>
          <div className="note-publish-section">
            <div className="note-publish-grid">
              <div className="note-publish-field">
                <label htmlFor={`${id}-placement`}>Memo type</label>
                <Select value={placement} onValueChange={setPlacement} disabled={busy}>
                  <SelectTrigger id={`${id}-placement`} aria-label="Memo type" className="note-publish-select"><SelectValue /></SelectTrigger>
                  <SelectContent className="note-publish-dropdown">
                    <SelectItem value={listedProject} disabled={!!note.projectRootId}>Project</SelectItem>
                    <SelectItem value={listedArticle}>Article</SelectItem>
                    <SelectItem value={supportingArticle}>Supporting article</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="note-publish-field">
                <label htmlFor={`${id}-reading-font`}>Reading font</label>
                <Select value={readingFont} disabled={busy} onValueChange={value => {
                  if (isPortfolioReadingFont(value)) {
                    setMeta('readingFont', value === 'portfolio-default' && !note.portfolioMetadata?.readingFont ? undefined : value);
                  }
                }}>
                  <SelectTrigger id={`${id}-reading-font`} aria-label="Reading font" className="note-publish-select"><SelectValue /></SelectTrigger>
                  <SelectContent className="note-publish-dropdown">
                    {Object.entries(PORTFOLIO_READING_FONTS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {project && projectPagesEnabled && <label className="note-publish-field">Project discovery
              <select className="note-publish-input rounded-lg border px-2 py-2" value={metadata.listed === false ? 'link' : 'listed'} onChange={event => setMeta('listed', event.target.value === 'listed' ? undefined : false)}>
                <option value="listed">Listed in portfolio</option><option value="link">Link only</option>
              </select>
            </label>}
            {supporting && <p className="note-publish-hint">This article has its own URL. In the main article, type <code>[[</code> to link to it from the text.</p>}
            {project && <div className="note-publish-field">
              <label htmlFor={`${id}-project-name`}>Project name <span>optional</span></label>
              <Input id={`${id}-project-name`} value={metadata.projectName || ''} onChange={event => setMeta('projectName', event.target.value)} placeholder="Name shown on the portfolio" maxLength={500} className="note-publish-input" />
            </div>}
            <div className="note-publish-field">
              <label htmlFor={`${id}-summary`}>Summary <span>optional</span></label>
              <Textarea id={`${id}-summary`} rows={3} value={summary} onChange={event => setSummary(event.target.value)} placeholder="What should readers know about this memo?" className="note-publish-input note-publish-summary" />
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
          </div>

          {project && projectPagesEnabled && (hasOutlineControls
            ? <NoteProjectPages note={note} notes={notes} outline={outline} loadError={outlineError} reload={() => setOutlineAttempt(value => value + 1)}
                onChange={result => { setOutline(result); onOutlineChange(result.changed); }}
                onBusy={setOutlineBusy} onOpenPage={onClose} />
            : <p className="note-publish-hint">Save this page as a project to start adding project pages.</p>)}

          <details className="note-publish-disclosure">
            <summary>
              <span className="note-publish-disclosure-icon"><Tags size={16} /></span>
              <span><strong>Tags and links</strong><small>Technologies, GitHub and live demo</small></span>
              <ChevronDown size={16} />
            </summary>
            <div className="note-publish-disclosure-body">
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
            </div>
          </details>
          <details className="note-publish-disclosure">
            <summary><span className="note-publish-disclosure-icon"><Folder size={16} /></span><span><strong>Resources and project details</strong><small>Category, resources and reproducibility</small></span><ChevronDown size={16} /></summary>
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

          {!supporting && <label className="note-publish-feature"><span><strong>Featured in portfolio</strong><small>Mark this memo as featured in portfolio metadata.</small></span><input type="checkbox" checked={metadata.featured ?? false} onChange={event => setMeta('featured', event.target.checked)} /></label>}
        </fieldset>}
      </div>

      <div className="note-publish-footer">
        {error && <p role="alert" className="note-publish-error">{error}</p>}
        {published ? (
          <div className="note-publish-actions">
            <a href={publicUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">View memo <ArrowUpRight size={15} /></a>
            <Button variant="outline" onClick={onClose}>Done</Button>
          </div>
        ) : confirmUnpublish ? (
          <div className="note-publish-actions">
            <Button variant="outline" ref={cancelButton} disabled={busy} onClick={() => { setView('sharing'); setError(''); }}>Cancel</Button>
            <Button variant="destructive" disabled={busy || requiresImpact} onClick={() => save(false)}>
              {pendingAction === 'unpublish' ? 'Unpublishing…' : 'Confirm unpublish'}
            </Button>
          </div>
        ) : (
          <>
            {outlineError && <Button variant="outline" size="sm" onClick={() => setOutlineAttempt(value => value + 1)}>Retry loading project pages</Button>}
            {view !== 'sharing' && (linkedError || selectedLinks.some(page => page.unavailable)) && (
              <Button variant="outline" size="sm" onClick={() => setView('sharing')}>Review linked drafts before publishing</Button>
            )}
            <div className="note-publish-actions">
              {note.isPublished ? (
                <Button variant="ghost" size="sm" disabled={busy || requiresImpact} className="note-publish-unpublish"
                  onClick={() => { setView('unpublish'); setError(''); }}>Unpublish</Button>
              ) : <span className="note-publish-private"><LockKeyhole size={13} />Private draft</span>}
              <div>
                <Button variant="outline" disabled={busy} onClick={() => save()}>{pendingAction === 'draft' ? 'Saving…' : 'Save draft'}</Button>
                <Button disabled={busy || requiresOutline || requiresLinkedReview} onClick={() => save(true)}>
                  {pendingAction === 'publish' ? 'Publishing…' : note.isPublished ? 'Publish updates' : 'Publish'}<ArrowUpRight size={15} />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </DialogContent>
  </Dialog>;
};
