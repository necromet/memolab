import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link2, FileText, ExternalLink, Check, X } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { NotePicker } from '../NotePicker';
import type { NotePickerItem } from '../NotePicker';
import * as db from '../../../services/apiDatabaseAdapter';
import type { NoteSummary } from '../../../types';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';

interface LinkDialogProps {
  editor: Editor;
  /** Initial URL when editing an existing link */
  initialHref?: string;
  /** Whether the current selection already has a note link */
  initialNoteId?: string | null;
  allowPageLinks?: boolean;
  rect: DOMRect | null;
  onClose: () => void;
}

type DialogMode = 'url' | 'page';

function flattenNotes(notes: NoteSummary[], acc: NotePickerItem[] = []): NotePickerItem[] {
  for (const note of notes) {
    acc.push({ id: note.id, title: note.title || 'Untitled', icon: note.icon || 'FileText' });
    if (note.children?.length) flattenNotes(note.children, acc);
  }
  return acc;
}

function normalizeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  if (/^[\w.-]+@[\w.-]+\.\w+$/.test(value)) return `mailto:${value}`;
  if (/^\/\//.test(value)) return `https:${value}`;
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(value)) return `https://${value}`;
  return value;
}

export const LinkDialog: React.FC<LinkDialogProps> = ({
  editor,
  initialHref = '',
  initialNoteId = null,
  allowPageLinks = true,
  rect,
  onClose,
}) => {
  const [mode, setMode] = useState<DialogMode>(allowPageLinks && initialNoteId ? 'page' : 'url');
  const [url, setUrl] = useState(initialHref);
  const [notes, setNotes] = useState<NotePickerItem[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setUrl(initialHref);
    setMode(allowPageLinks && initialNoteId ? 'page' : 'url');
  }, [allowPageLinks, initialHref, initialNoteId]);

  useEffect(() => {
    if (mode === 'page' && notes.length === 0) {
      setNotesLoading(true);
      db.getNoteSummaries()
        .then((tree) => setNotes(flattenNotes(Array.isArray(tree) ? tree : [])))
        .catch(() => setNotes([]))
        .finally(() => setNotesLoading(false));
    }
  }, [mode, notes.length]);

  useEffect(() => {
    if (mode === 'url') {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [mode]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [onClose]);

  const applyUrl = useCallback(() => {
    const normalized = normalizeUrl(url);
    if (!normalized) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      editor.chain().focus().unsetNoteLink().run();
    } else {
      editor.chain().focus().extendMarkRange('link').unsetNoteLink().run();
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    }
    onClose();
  }, [editor, url, onClose]);

  const applyPage = useCallback(
    (item: NotePickerItem) => {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      // If selection already has a note link, retarget it; otherwise set on selection / insert
      if (editor.isActive('noteLink')) {
        editor
          .chain()
          .focus()
          .extendMarkRange('noteLink')
          .setNoteLink({ noteId: item.id, noteTitle: item.title, noteIcon: item.icon })
          .run();
      } else {
        editor
          .chain()
          .focus()
          .setNoteLink({ noteId: item.id, noteTitle: item.title, noteIcon: item.icon })
          .run();
      }
      onClose();
    },
    [editor, onClose]
  );

  const removeLink = useCallback(() => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    editor.chain().focus().extendMarkRange('noteLink').unsetNoteLink().run();
    onClose();
  }, [editor, onClose]);

  if (!rect) return null;

  const width = Math.min(mode === 'page' ? 320 : 360, window.innerWidth - 24);
  const left = Math.min(
    Math.max(12, rect.left + rect.width / 2 - width / 2),
    window.innerWidth - width - 12
  );
  let top = rect.bottom + 10;
  if (top + 320 > window.innerHeight - 12) {
    top = Math.max(12, rect.top - 330);
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="tiptap-popover note-link-dialog rounded-box border border-base-300 bg-base-100 text-base-content shadow-xl"
      style={{
        position: 'fixed',
        top,
        left,
        width,
        zIndex: 'var(--memolab-layer-menu)',
        padding: 0,
        maxHeight: 'calc(100dvh - 24px)',
        overflowY: 'auto',
      }}
    >
      {/* Tabs */}
      <div className="flex items-center gap-1 p-1.5 border-b border-base-300">
        <div role="tablist" className="tabs tabs-box tabs-xs bg-base-200/70">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'url'}
            onClick={() => setMode('url')}
            className={`tab gap-1.5 font-medium ${mode === 'url' ? 'tab-active text-primary' : 'text-base-content/70'}`}
          >
            <Link2 size={13} /> Web link
          </button>
          {allowPageLinks && <button
            type="button"
            role="tab"
            aria-selected={mode === 'page'}
            onClick={() => setMode('page')}
            className={`tab gap-1.5 font-medium ${mode === 'page' ? 'tab-active text-primary' : 'text-base-content/70'}`}
          >
            <FileText size={13} /> Page link
          </button>}
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={removeLink}
          title="Remove link"
          aria-label="Remove link"
          className="ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 text-base-content/70"
        >
          <X size={13} />
        </button>
      </div>

      <div className="grid">
        <div
          role="tabpanel"
          aria-hidden={mode !== 'url' || undefined}
          inert={mode !== 'url' || undefined}
          className={`col-start-1 row-start-1 flex flex-col justify-between min-w-0 ${mode !== 'url' ? 'invisible pointer-events-none select-none' : ''}`}
        >
          <div className="p-3">
            <label className="block text-ui-meta font-semibold uppercase tracking-wider mb-1.5 text-base-content/65">
              URL
            </label>
            <div className="join w-full">
              <input
                ref={inputRef}
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyUrl();
                  }
                }}
                placeholder="https://example.com"
                className="input input-sm join-item flex-1 bg-base-200 text-sm"
              />
              <button
                type="button"
                onClick={applyUrl}
                className="btn btn-primary btn-sm join-item gap-1 text-ui-label"
              >
                <Check size={13} /> Apply
              </button>
            </div>
            <p className="mt-2 text-ui-meta text-base-content/65">
              Paste a URL, or switch to <strong>Page link</strong> to link another memo.
            </p>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 text-ui-meta border-t border-base-300 text-base-content/65">
            <ExternalLink size={10} />
            <span>Opens in a new tab from the link popover</span>
          </div>
        </div>

        <div
          role="tabpanel"
          aria-hidden={mode !== 'page' || undefined}
          inert={mode !== 'page' || undefined}
          className={`col-start-1 row-start-1 min-w-0 ${mode !== 'page' ? 'invisible pointer-events-none select-none' : ''}`}
        >
          {notesLoading ? (
            <div className="flex items-center justify-center py-8">
              <MathCurveLoader size={28} />
            </div>
          ) : (
            <NotePicker
              items={notes}
              onSelect={applyPage}
              onCancel={onClose}
              emptyMessage="No pages yet — create one from the sidebar"
              showSearch
              bare
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
