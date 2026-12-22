import React, { lazy, Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { StickyNote, Plus, Share2, Star, Upload, Download } from 'lucide-react';
import { NoteKernelRegistry } from '../../lib/notes/wasm/noteKernelRegistry';
import { NoteIconPicker } from './NoteIconPicker';
import { MemoTaxonomyBar } from './MemoTaxonomyBar';
import type { PortfolioCategory } from '@memolab/config';
import type { PortfolioDraft } from '../../lib/notes/portfolioDraft';
import { useNotes } from './useNotes';
import * as db from '../../services/apiDatabaseAdapter';
import type { Note, NoteLinkedPublicationSelection, NoteSummary } from '../../types';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { Badge } from '@/components/ui/badge';
import { MemoLogo } from '@/components/shared/MemoLogo';
import { cn } from '@/lib/utils';

const pageTitleClassName = 'w-full text-3xl sm:text-4xl font-bold text-base-content';
const flattenNotes = (notes: NoteSummary[]): NoteSummary[] => notes.flatMap(note => [note, ...flattenNotes(note.children)]);

const NotePublishModal = lazy(() => import('./NotePublishModal').then(module => ({ default: module.NotePublishModal })));
const NoteMarkdownImportDialog = lazy(() => import('./NoteMarkdownImportDialog').then(module => ({ default: module.NoteMarkdownImportDialog })));
const NotePortfolioImportDialog = lazy(() => import('./NotePortfolioImportDialog').then(module => ({ default: module.NotePortfolioImportDialog })));

type EditorComponent = typeof import('./NoteEditor').NoteEditor;
let editorModule: Promise<EditorComponent> | undefined;
function loadEditor() {
  return editorModule ??= import('./NoteEditor').then(module => module.NoteEditor).catch(error => {
    editorModule = undefined;
    throw error;
  });
}

export interface NotesControls {
  notes: NoteSummary[];
  selectedNoteId: string | null;
  onSelectNote: (id: string) => void;
  onCreateNote: (parentId?: string | null) => void;
  onImportMarkdown: () => void;
  onDeleteNote: (id: string) => void;
  onToggleFavorite: (id: string, current: boolean) => void;
  onRenameNote: (id: string, newTitle: string) => void;
  loading: boolean;
  loadError: boolean;
  onReload: () => void;
}

interface NotesPanelProps {
  kernelRegistry?: NoteKernelRegistry;
  theme?: 'dark' | 'light';
  headerHost?: HTMLElement | null;
  onOpenSkillDialog?: () => void;
  onNotification?: (msg: string, type: 'success' | 'error') => void;
  onControlsChange?: (controls: NotesControls | null) => void;
}

export const NotesPanel: React.FC<NotesPanelProps> = ({ kernelRegistry, theme, headerHost, onOpenSkillDialog, onNotification, onControlsChange }) => {
  const [localRegistry] = useState(() => new NoteKernelRegistry());
  const registry = kernelRegistry ?? localRegistry;
  useEffect(() => () => localRegistry.destroy(), [localRegistry]);
  const navigate = useNavigate();
  const { noteId } = useParams<{ noteId: string }>();
  const { notes, loading, loadError: listError, loadNotes, openOrCreateBlankNote, createNoteWithContent, updateNote: persistNote, deleteNote, toggleFavorite, findNote } = useNotes();
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [MemoEditor, setMemoEditor] = useState<EditorComponent | null>(null);
  const [loadedNoteId, setLoadedNoteId] = useState<string>();
  const [loadingNote, setLoadingNote] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishOpened, setPublishOpened] = useState(false);
  const [showMarkdownImport, setShowMarkdownImport] = useState(false);
  const [showPortfolioImport, setShowPortfolioImport] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [openingPublish, setOpeningPublish] = useState(false);
  const portfolioButton = useRef<HTMLButtonElement>(null);
  const portfolioImportTrigger = useRef<HTMLButtonElement | null>(null);
  const flushEditor = useRef<() => Promise<void>>(async () => {});
  const pendingWrites = useRef(new Set<Promise<any>>());
  const creatingNote = useRef(false);
  const titleDraft = useRef<{ noteId: string; value: string } | null>(null);
  const currentNoteId = useRef(noteId);
  currentNoteId.current = noteId;
  const registerFlush = useCallback((flush: () => Promise<void>) => { flushEditor.current = flush; }, []);
  const updateNote = useCallback((id: string, updates: Partial<Note> & { expectedUpdatedAt?: string }) => {
    const pending = persistNote(id, updates); pendingWrites.current.add(pending);
    void pending.finally(() => pendingWrites.current.delete(pending)).catch(() => {});
    return pending;
  }, [persistNote]);
  const openPublishing = async () => {
    if (!noteId) return; setOpeningPublish(true);
    try {
      await Promise.all([...pendingWrites.current]); await flushEditor.current();
      const note = await db.getNote(noteId);
      if (currentNoteId.current !== noteId) return;
      setSelectedNote(note);
      setPublishOpened(true);
      setShowPublishModal(true);
    } catch (error: any) { onNotification?.(error.message, 'error'); }
    finally { setOpeningPublish(false); }
  };

  useEffect(() => {
    const controller = new AbortController();
    setShowPublishModal(false);
    setPublishOpened(false);
    const loadNoteData = async () => {
      if (controller.signal.aborted) return;
      setSelectedNote(null);
      setLoadError(false);
      if (!noteId) {
        setLoadedNoteId(undefined);
        setLoadingNote(false);
        return;
      }
      try {
        setLoadingNote(true);
        const [note, Editor] = await Promise.all([db.getNote(noteId, controller.signal), loadEditor()]);
        if (controller.signal.aborted) return;
        setMemoEditor(() => Editor);
        setSelectedNote(note);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error('Failed to load memo:', err);
        setLoadError(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoadedNoteId(noteId);
          setLoadingNote(false);
        }
      }
    };
    // Wait for the effect to survive Strict Mode's immediate cleanup before fetching.
    void Promise.resolve().then(loadNoteData);
    return () => controller.abort();
  }, [noteId, loadAttempt]);

  const handleCreateNote = useCallback(async (parentId?: string | null) => {
    if (creatingNote.current) return;
    creatingNote.current = true;
    try {
      await Promise.all([...pendingWrites.current]);
      if (noteId) await flushEditor.current();
      const { note, reused } = await openOrCreateBlankNote(parentId ?? null);
      if (note.id !== noteId) navigate(`/notes/${note.id}`);
      if (!reused) onNotification?.('Page created', 'success');
    } catch {
      onNotification?.('Could not open a new page. Check that your current draft is saved and try again.', 'error');
    } finally {
      creatingNote.current = false;
    }
  }, [noteId, openOrCreateBlankNote, navigate, onNotification]);

  const handleCreateNoteFromMarkdown = useCallback(async (title: string, doc: any, parentId: string | null = null) => {
    await Promise.all([...pendingWrites.current]);
    if (noteId) await flushEditor.current();
    const created = await createNoteWithContent(title, doc, parentId);
    navigate(`/notes/${created.id}`);
    onNotification?.(`Imported "${created.title || title}"`, 'success');
    return created;
  }, [noteId, createNoteWithContent, navigate, onNotification]);

  const openPortfolioImport = (trigger: HTMLButtonElement | null) => {
    portfolioImportTrigger.current = trigger;
    setShowPortfolioImport(true);
  };

  const handlePortfolioImport = async (draft: PortfolioDraft) => {
    await Promise.all([...pendingWrites.current]);
    if (noteId) await flushEditor.current();
    const note = await db.importPortfolioDraft(draft);
    await loadNotes();
    navigate(`/notes/${note.id}`);
    onNotification?.(`Created draft “${note.title}”`, 'success');
  };

  const handleDeleteNote = useCallback(async (id: string) => {
    const deletedIds = [id, ...flattenNotes(findNote(id)?.children ?? []).map(note => note.id)];
    try {
      await deleteNote(id);
    } catch (err) {
      onNotification?.(err instanceof Error ? err.message : 'Failed to delete page', 'error');
      return;
    }
    if (noteId && deletedIds.includes(noteId)) navigate('/notes');
    const cleanup = await Promise.allSettled(deletedIds.map(async deletedId => {
      try {
        await registry.delete(deletedId);
      } finally {
        const { deleteNoteDatasetBytes } = await import('../../lib/notes/wasm/noteDatasetStore');
        await deleteNoteDatasetBytes(deletedId);
      }
    }));
    if (cleanup.some(result => result.status === 'rejected')) {
      onNotification?.('Page deleted. Some local compute data could not be cleared.', 'error');
    } else {
      onNotification?.('Page deleted', 'success');
    }
  }, [deleteNote, findNote, noteId, navigate, onNotification, registry]);

  const handleToggleFavorite = useCallback(async (id: string, current: boolean) => {
    try {
      const saved = await toggleFavorite(id, current);
      if (saved) setSelectedNote(previous => previous?.id === id ? saved : previous);
    } catch (err) {
      onNotification?.('Failed to update favorite', 'error');
    }
  }, [toggleFavorite, onNotification]);

  const handleRenameNote = useCallback(async (id: string, newTitle: string) => {
    try {
      const saved = await updateNote(id, { title: newTitle });
      setSelectedNote(prev => prev?.id === id ? saved : prev);
    } catch (err) {
      onNotification?.('Failed to rename page', 'error');
    }
  }, [updateNote, onNotification]);

  useEffect(() => {
    onControlsChange?.({
      notes,
      selectedNoteId: noteId || null,
      onSelectNote: id => navigate(`/notes/${encodeURIComponent(id)}`),
      onCreateNote: handleCreateNote,
      onImportMarkdown: () => setShowMarkdownImport(true),
      onDeleteNote: handleDeleteNote,
      onToggleFavorite: handleToggleFavorite,
      onRenameNote: handleRenameNote,
      loading,
      loadError: listError,
      onReload: loadNotes,
    });
  }, [notes, noteId, loading, listError, loadNotes, navigate, onControlsChange,
    handleCreateNote, handleDeleteNote, handleToggleFavorite, handleRenameNote]);

  useEffect(() => () => onControlsChange?.(null), [onControlsChange]);

  const handleSave = useCallback(async (id: string, updates: Partial<Note> & { expectedUpdatedAt?: string }) => {
    try {
      const saved = await updateNote(id, updates);
      setSelectedNote(previous => previous?.id === id ? saved : previous);
      return saved;
    } catch (err) {
      console.error('Failed to save memo:', err);
      throw err;
    }
  }, [updateNote]);

  const handleIconChange = useCallback(async (iconName: string) => {
    if (!selectedNote) return;
    try {
      const saved = await updateNote(selectedNote.id, { icon: iconName });
      setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
    } catch (err) {
      onNotification?.('Failed to update icon', 'error');
    }
  }, [selectedNote, updateNote, onNotification]);

  const handleIconColorChange = useCallback(async (iconColor: string | null) => {
    if (!selectedNote) return;
    const saved = await updateNote(selectedNote.id, { iconColor });
    setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
  }, [selectedNote, updateNote]);

  const handleTaxonomyChange = useCallback(async (next: { category?: PortfolioCategory; tags: string[] }) => {
    if (!selectedNote) return;
    const prevMetadata = selectedNote.portfolioMetadata || {};
    const updatedMetadata = { ...prevMetadata };
    if (next.category) updatedMetadata.category = next.category;
    else delete updatedMetadata.category;
    if (next.tags.length > 0) updatedMetadata.tags = next.tags;
    else delete updatedMetadata.tags;

    setSelectedNote(prev => prev?.id === selectedNote.id ? { ...prev, portfolioMetadata: updatedMetadata } : prev);
    try {
      const saved = await updateNote(selectedNote.id, { portfolioMetadata: updatedMetadata });
      setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
    } catch {
      setSelectedNote(prev => prev?.id === selectedNote.id ? { ...prev, portfolioMetadata: prevMetadata } : prev);
      onNotification?.('Failed to update category or tags', 'error');
    }
  }, [selectedNote, updateNote, onNotification]);

  const handleTitleChange = useCallback(async () => {
    const draft = titleDraft.current;
    if (!draft || draft.noteId !== noteId) return;
    try {
      const saved = await updateNote(draft.noteId, { title: draft.value });
      if (titleDraft.current === draft) {
        titleDraft.current = null;
        setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
      }
    } catch (err) {
      onNotification?.('Failed to update title', 'error');
    }
  }, [noteId, updateNote, onNotification]);

  const handlePublishing = useCallback(async (updates: Partial<Note>, expectedOutlineRevision?: number, linkedPages?: NoteLinkedPublicationSelection) => {
    if (!selectedNote) return;
    try {
      const { isPublished, ...draft } = updates;
      let saved = isPublished === false ? selectedNote : await updateNote(selectedNote.id, { ...draft, expectedUpdatedAt: selectedNote.updatedAt });
      setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
      if (isPublished !== undefined) {
        saved = await db.publishNote(selectedNote.id, saved.updatedAt, isPublished, expectedOutlineRevision, linkedPages);
        setSelectedNote(prev => prev?.id === saved.id ? saved : prev);
        await loadNotes();
      }
    } catch (err) {
      onNotification?.('Failed to update publishing settings', 'error');
      throw err;
    }
  }, [selectedNote, updateNote, onNotification, loadNotes]);

  const portfolioImportDialog = showPortfolioImport && <Suspense fallback={null}><NotePortfolioImportDialog
    onClose={() => setShowPortfolioImport(false)}
    onRestoreFocus={() => portfolioImportTrigger.current?.focus({ preventScroll: true })}
    onImport={handlePortfolioImport}
  /></Suspense>;
  const markdownImportDialog = showMarkdownImport && <Suspense fallback={null}><NoteMarkdownImportDialog
    open={showMarkdownImport}
    onClose={() => setShowMarkdownImport(false)}
    onImport={async ({ title, doc }) => {
      await handleCreateNoteFromMarkdown(title, doc, null);
    }}
  /></Suspense>;

  if (!noteId) {
    return (
      <div className="notes-page h-full flex flex-col items-center justify-center px-4 text-base-content">
        <div
          className="ui-card-enter mb-4 flex items-center justify-center"
          style={{ '--stagger-delay': '0ms' } as React.CSSProperties}
        >
          <MemoLogo height={46} />
        </div>
        <h2 className="sr-only">Memo</h2>
        <p
          className="ui-card-enter text-sm mb-6 max-w-sm text-center text-base-content/65"
          style={{ '--stagger-delay': '55ms' } as React.CSSProperties}
        >
          Select a page from the sidebar or create a new one.
          Type <kbd className="kbd kbd-xs mx-0.5">[[</kbd> in a page to link to another memo.
        </p>
        <div
          className="ui-card-enter flex items-center gap-2.5 flex-wrap justify-center"
          style={{ '--stagger-delay': '95ms' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => handleCreateNote(null)}
            className="btn btn-primary btn-sm gap-2"
          >
            <Plus size={15} /> Create a page
          </button>
          <button
            type="button"
            onClick={() => setShowMarkdownImport(true)}
            className="btn btn-outline border-base-300 btn-sm gap-2"
          >
            <Upload size={15} /> Import Markdown
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={event => openPortfolioImport(event.currentTarget)}
            className="btn btn-outline border-base-300 btn-sm gap-2"
          >
            <Upload size={15} aria-hidden="true" /> Import portfolio draft
          </button>
          {onOpenSkillDialog && (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onOpenSkillDialog}
              className="btn btn-outline border-base-300 btn-sm gap-2"
            >
              <Download size={15} aria-hidden="true" /> Download /memolab-pack skill
            </button>
          )}
        </div>
        {markdownImportDialog}
        {portfolioImportDialog}
      </div>
    );
  }

  if (loadingNote || loadedNoteId !== noteId || (selectedNote && selectedNote.id !== noteId)) {
    return (
      <div role="status" aria-label="Loading page" className="h-full flex items-center justify-center">
        <MathCurveLoader size={40} />
      </div>
    );
  }

  if (!selectedNote || !MemoEditor) {
    return (
      <div className="notes-page h-full flex flex-col items-center justify-center text-base-content">
        <p className="text-sm mb-3 text-base-content/70">{loadError ? 'This page could not be loaded.' : 'Page not found'}</p>
        <button type="button" onClick={() => loadError ? setLoadAttempt(value => value + 1) : navigate('/notes')} className="btn btn-outline border-base-300 btn-sm">{loadError ? 'Try again' : 'Back to Memo'}</button>
      </div>
    );
  }

  const renderPageHeading = (previewTitle?: string) => (
    <>
      <nav aria-label="Page location" className="breadcrumbs text-xs text-base-content/70 mb-5 py-0 min-w-0">
        <ul>
          <li>
            <button type="button" className="note-control inline-flex items-center gap-1 hover:text-base-content cursor-pointer" onClick={() => navigate('/notes')}>
              <StickyNote size={13} />
              <span>Memo</span>
            </button>
          </li>
          {selectedNote.parentId && (
            <li>
              <button type="button" className="note-control truncate max-w-40 hover:text-base-content cursor-pointer" onClick={() => navigate(`/notes/${selectedNote.parentId}`)}>
                {findNote(selectedNote.parentId)?.title || 'Parent page'}
              </button>
            </li>
          )}
          <li className="truncate text-base-content/85">{selectedNote.title || 'Untitled'}</li>
        </ul>
      </nav>
      {/* Cover image placeholder */}
      {selectedNote.coverUrl && (
        <div className="w-full h-48 rounded-box mb-6 overflow-hidden bg-base-200 border border-base-300">
          <img src={selectedNote.coverUrl} alt="Cover" className="w-full h-full object-cover" />
        </div>
      )}

      {/* Icon + Publish Button + Title */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-2">
          <NoteIconPicker
            value={selectedNote.icon}
            disabled={previewTitle !== undefined}
            onChange={handleIconChange}
            color={selectedNote.iconColor}
            onColorChange={handleIconColorChange}
            size={28}
            variant="page"
          />

          <div className="notes-heading-actions flex items-stretch gap-2">
            <button
              type="button"
              disabled={favoriteBusy || previewTitle !== undefined}
              aria-label={selectedNote.isFavorite ? 'Remove page from favorites' : 'Add page to favorites'}
              aria-pressed={selectedNote.isFavorite}
              title={selectedNote.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              className={cn(
                'note-control notes-favorite btn btn-ghost btn-square btn-sm disabled:cursor-default disabled:opacity-60',
                selectedNote.isFavorite ? 'text-primary' : 'text-base-content/70',
              )}
              onClick={async () => { setFavoriteBusy(true); try { await handleToggleFavorite(selectedNote.id, selectedNote.isFavorite); } finally { setFavoriteBusy(false); } }}
            >
              <Star size={16} fill={selectedNote.isFavorite ? 'currentColor' : 'none'} />
            </button>
            <button
              ref={previewTitle === undefined ? portfolioButton : undefined}
              type="button"
              disabled={openingPublish || previewTitle !== undefined}
              onClick={openPublishing}
              className="note-control notes-portfolio-settings btn btn-outline btn-sm border-base-300 gap-2 disabled:cursor-default disabled:opacity-60"
              aria-haspopup="dialog"
              aria-busy={openingPublish}
            >
              <Share2 size={15} aria-hidden="true" />
              <span className="notes-portfolio-label flex items-center gap-2">
                <span>Share memo</span>
                <Badge
                  asChild
                  variant={selectedNote.isPublished && !selectedNote.hasUnpublishedChanges ? 'success' : 'secondary'}
                  size="xs"
                >
                  <small data-public={selectedNote.isPublished && !selectedNote.hasUnpublishedChanges}>
                    {openingPublish ? 'Saving…' : selectedNote.isPublished ? selectedNote.hasUnpublishedChanges ? 'Unpublished changes' : 'Published' : 'Draft'}
                  </small>
                </Badge>
              </span>
            </button>
          </div>
        </div>
        {previewTitle !== undefined ? <h1 className={`${pageTitleClassName} break-words`}>{previewTitle || 'Untitled'}</h1> : <input
          aria-label="Page title"
          value={selectedNote.title}
          onChange={(e) => {
            const value = e.target.value;
            titleDraft.current = { noteId: selectedNote.id, value };
            setSelectedNote(prev => prev ? { ...prev, title: value } : null);
          }}
          onBlur={handleTitleChange}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          className={`${pageTitleClassName} bg-transparent border-none outline-none`}
          placeholder="Untitled"
        />}
        <MemoTaxonomyBar
          category={selectedNote.portfolioMetadata?.category}
          tags={selectedNote.portfolioMetadata?.tags}
          disabled={previewTitle !== undefined}
          onChange={handleTaxonomyChange}
        />
      </div>
    </>
  );

  return (
    <div className="h-full min-h-0 flex flex-col">
      <MemoEditor
        key={selectedNote.id}
        kernelRegistry={registry}
        note={selectedNote}
        headerHost={headerHost}
        renderPageHeading={renderPageHeading}
        onSave={handleSave}
        onFlushReady={registerFlush}
        onCreateNoteFromMarkdown={handleCreateNoteFromMarkdown}
        onImportPortfolioDraft={openPortfolioImport}
        onUpdateTitle={async (newTitle: string) => {
          await handleRenameNote(selectedNote.id, newTitle);
        }}
      />
      {markdownImportDialog}
      {portfolioImportDialog}
      {publishOpened && <Suspense fallback={null}><NotePublishModal
        isOpen={showPublishModal}
        onClose={() => setShowPublishModal(false)}
        onRestoreFocus={() => portfolioButton.current?.focus({ preventScroll: true })}
        note={selectedNote}
        notes={flattenNotes(notes)}
        onUpdatePublishing={handlePublishing}
        onOutlineChange={changed => {
          if (changed) setSelectedNote(previous => previous?.id === selectedNote.id && previous.isPublished ? { ...previous, hasUnpublishedChanges: true } : previous);
          void loadNotes();
        }}
        theme={theme}
      /></Suspense>}
    </div>
  );
};
