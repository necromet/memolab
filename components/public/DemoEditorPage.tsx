import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { deleteNoteDatasetBytes } from '../../lib/notes/wasm/noteDatasetStore';
import { NoteKernelRegistry } from '../../lib/notes/wasm/noteKernelRegistry';
import type { Note } from '../../types';
import { NoteEditor } from '../notes/NoteEditor';
import { AppLoadingScreen } from '../shared/AppLoadingScreen';
import { MemoLogo } from '../shared/MemoLogo';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { PublicThemeSwitcher } from './PublicShell';

const draftKey = 'memolab.demo-draft.v1';

function sampleMemo(): Note {
  const now = new Date().toISOString();
  return {
    id: `demo_${crypto.randomUUID()}`, title: 'Library visits', icon: 'FileText', sortOrder: 0,
    isFavorite: false, createdAt: now, updatedAt: now,
    blocks: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'This sample compares weekly visits across three fictional library branches. Edit this memo, run the SQL and Python cells, or use Insert to import your own dataset.' }] },
        { type: 'sqlCell', attrs: {
          sourceKind: 'local-duckdb', connectionId: 'local-duckdb', connectionName: 'DuckDB (Local WASM)',
          sql: "SELECT * FROM (VALUES ('Central', 820), ('East', 540), ('West', 610)) AS branches(branch, visits) ORDER BY visits DESC",
          viewMode: 'table',
        } },
        { type: 'pythonCell', attrs: { code: 'visits = [820, 540, 610]\nprint(f"Total weekly visits: {sum(visits):,}")' } },
        { type: 'paragraph' },
      ],
    },
  };
}

function readDraft(): Note | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey) || 'null');
    if (typeof value?.id === 'string' && /^demo_[\da-f-]{36}$/.test(value.id) &&
        typeof value.title === 'string' && typeof value.updatedAt === 'string' &&
        value.blocks?.type === 'doc' && Array.isArray(value.blocks.content)) return value;
  } catch { /* Start with the sample if browser storage is unavailable. */ }
}

function DemoEditor({ themeSettings }: { themeSettings: ReturnType<typeof useThemeSettings> }) {
  const [note, setNote] = useState(() => readDraft() ?? sampleMemo());
  const [kernelRegistry] = useState(() => new NoteKernelRegistry());
  const noteRef = useRef(note);
  const [resetOpen, setResetOpen] = useState(false);
  const [storageError, setStorageError] = useState('');

  useEffect(() => {
    const previous = document.title;
    document.title = 'Demo editor | MemoLab';
    return () => { document.title = previous; };
  }, []);
  useEffect(() => () => kernelRegistry.destroy(), [kernelRegistry]);

  const writeDraft = useCallback((next: Note) => {
    localStorage.setItem(draftKey, JSON.stringify(next));
    noteRef.current = next;
    setNote(next);
    setStorageError('');
    return next;
  }, []);

  const saveDraft = useCallback(async (id: string, { blocks, title }: Partial<Note>) => {
    const current = noteRef.current;
    if (current.id !== id) return;
    const stored = readDraft();
    if (stored && (stored.id !== id || stored.updatedAt !== current.updatedAt)) {
      throw new Error('This demo draft changed in another tab. Export your edits as Markdown before reloading.');
    }
    try {
      return writeDraft({ ...current, blocks: blocks ?? current.blocks, title: title ?? current.title, updatedAt: new Date().toISOString() });
    } catch {
      throw new Error('Browser storage is unavailable or full. Export your memo as Markdown to keep it.');
    }
  }, [writeDraft]);

  const updateTitle = async (title: string) => { await saveDraft(note.id, { title }); };

  function reset() {
    const current = noteRef.current;
    const stored = readDraft();
    if (stored && (stored.id !== current.id || stored.updatedAt !== current.updatedAt)) {
      setResetOpen(false);
      setStorageError('The demo draft changed in another tab. Reload to open the latest draft.');
      return;
    }
    try {
      writeDraft(sampleMemo());
      setResetOpen(false);
      void kernelRegistry.delete(current.id).finally(() => deleteNoteDatasetBytes(current.id)).catch(() => {
        setStorageError('The sample was restored. The browser could not clear all saved compute data.');
      });
    } catch {
      setStorageError('Browser storage is unavailable or full. Your current draft is still open.');
      setResetOpen(false);
    }
  }

  return (
    <div className="flex h-dvh flex-col bg-base-100 text-base-content">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base-300 px-3 py-2 sm:px-5">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label="MemoLab home"><MemoLogo height={20} decorative /></Link>
        </div>
        <div className="flex items-center gap-2">
          <PublicThemeSwitcher themeSettings={themeSettings} />
          <Button variant="outline" size="sm" onClick={() => setResetOpen(true)}>Reset demo</Button>
        </div>
      </header>
      <p className="shrink-0 border-b border-base-300 bg-base-200 px-3 py-2 text-sm sm:px-5">
        Your draft and imported datasets stay in this browser. Use Export as Markdown to take a copy.
      </p>
      {storageError && <p role="alert" className="px-3 py-2 text-sm text-error sm:px-5">{storageError}</p>}
      <main className="min-h-0 flex-1">
        <NoteEditor key={note.id} localOnly kernelRegistry={kernelRegistry} note={note} onSave={saveDraft} onUpdateTitle={updateTitle}
          renderPageHeading={() => (
            <h1 className="mb-4">
              <input key={note.title} aria-label="Memo title" defaultValue={note.title} maxLength={160}
                className="w-full rounded-field bg-transparent text-3xl font-semibold sm:text-4xl"
                onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                onBlur={event => {
                  const field = event.currentTarget;
                  const title = field.value.trim() || 'Untitled memo';
                  if (title === note.title) { field.value = title; return; }
                  void updateTitle(title).catch(error => setStorageError(error.message));
                }} />
            </h1>
          )} />
      </main>
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset the demo?</DialogTitle>
            <DialogDescription>This replaces your edits and removes imported datasets from this browser.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={reset}>Reset demo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DemoEditorPage({ themeSettings }: { themeSettings: ReturnType<typeof useThemeSettings> }) {
  const { loading, demoEditorEnabled } = useAuth();
  if (loading) return <AppLoadingScreen />;
  if (!demoEditorEnabled) return <Navigate to="/" replace />;
  return <DemoEditor themeSettings={themeSettings} />;
}
