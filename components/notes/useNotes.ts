import { useState, useEffect, useCallback, useRef } from 'react';
import * as db from '../../services/apiDatabaseAdapter';
import type { Note, NoteSummary } from '../../types';

export function useNotes() {
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);

  const loadNotes = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const tree = await db.getNoteSummaries();
      if (id !== requestId.current) return;
      setNotes(tree);
      setLoadError(false);
    } catch (err) {
      if (id !== requestId.current || (err instanceof DOMException && err.name === 'AbortError')) return;
      setLoadError(true);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotes();
    return () => { requestId.current++; };
  }, [loadNotes]);

  useEffect(() => {
    const reload = (event: Event) => {
      if ((event as CustomEvent).detail?.mode !== 'notes') return;
      db.invalidateNoteLists();
      void loadNotes();
    };
    window.addEventListener('memolab_native_collection_changed', reload);
    return () => window.removeEventListener('memolab_native_collection_changed', reload);
  }, [loadNotes]);
  const openOrCreateBlankNote = useCallback(async (parentId: string | null) => {
    const result = await db.openOrCreateBlankNote(parentId);
    await loadNotes();
    return result;
  }, [loadNotes]);

  const createNoteWithContent = useCallback(async (title: string, blocks: any, parentId: string | null = null) => {
    const note = await db.createNote(title, 'FileText', parentId, blocks);
    await loadNotes();
    return note;
  }, [loadNotes]);

  const updateNote = useCallback(async (id: string, updates: Partial<Note> & { expectedUpdatedAt?: string }) => {
    const note = await db.saveNote(id, {
      title: updates.title,
      icon: updates.icon,
      iconColor: updates.iconColor,
      coverUrl: updates.coverUrl,
      parentId: updates.parentId,
      sortOrder: updates.sortOrder,
      blocks: updates.blocks as any,
      isFavorite: updates.isFavorite,
      portfolioKind: updates.portfolioKind,
      portfolioProjectKey: updates.portfolioProjectKey,
      portfolioMetadata: updates.portfolioMetadata,
      isPublished: updates.isPublished,
      slug: updates.slug,
      summary: updates.summary,
      expectedUpdatedAt: updates.expectedUpdatedAt,
    });
    await loadNotes();
    return note;
  }, [loadNotes]);

  const deleteNote = useCallback(async (id: string) => {
    await db.deleteNote(id);
    await loadNotes();
  }, [loadNotes]);

  const moveNote = useCallback(async (id: string, newParentId: string | null, sortOrder?: number) => {
    await db.moveNote(id, newParentId, sortOrder);
    await loadNotes();
  }, [loadNotes]);

  const toggleFavorite = useCallback(async (id: string, current: boolean) => {
    const saved = await db.saveNote(id, { isFavorite: !current });
    await loadNotes();
    return saved;
  }, [loadNotes]);

  const findNote = useCallback((id: string, tree: NoteSummary[] = notes): NoteSummary | null => {
    for (const note of tree) {
      if (note.id === id) return note;
      if (note.children) {
        const found = findNote(id, note.children);
        if (found) return found;
      }
    }
    return null;
  }, [notes]);

  return {
    notes,
    loading,
    loadError,
    loadNotes,
    openOrCreateBlankNote,
    createNoteWithContent,
    updateNote,
    deleteNote,
    moveNote,
    toggleFavorite,
    findNote,
  };
}
