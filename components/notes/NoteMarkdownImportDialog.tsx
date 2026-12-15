import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileCode2, FilePlus2, FileText, Replace, Upload } from 'lucide-react';
import { getNoteDocumentInfo } from '@memolab/ui/note-document-data';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { markdownToNoteDocument, type ParsedMarkdownNote } from '../../lib/notes/noteMarkdown';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument';

export type MarkdownImportMode = 'new-page' | 'insert' | 'replace';

interface NoteMarkdownImportDialogProps {
  open: boolean;
  onClose: () => void;
  initialFile?: File | null;
  currentNoteTitle?: string;
  currentNoteIsEmpty?: boolean;
  allowNewPage?: boolean;
  onImport: (payload: {
    mode: MarkdownImportMode;
    title: string;
    doc: ParsedMarkdownNote['doc'];
    filename: string;
  }) => Promise<void> | void;
}

const MAX_MARKDOWN_BYTES = 512 * 1024;

export const NoteMarkdownImportDialog: React.FC<NoteMarkdownImportDialogProps> = ({
  open,
  onClose,
  initialFile,
  currentNoteTitle,
  currentNoteIsEmpty = false,
  allowNewPage = true,
  onImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState('');
  const [rawMarkdown, setRawMarkdown] = useState('');
  const [title, setTitle] = useState('');
  const defaultMode = currentNoteIsEmpty ? 'replace' : allowNewPage ? 'new-page' : 'insert';
  const [mode, setMode] = useState<MarkdownImportMode>(defaultMode);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadFile = async (file: File) => {
    setError(null);
    if (file.size > MAX_MARKDOWN_BYTES) {
      setError('Markdown file is too large (max 512 KB).');
      return;
    }
    try {
      const text = await file.text();
      const parsed = markdownToNoteDocument(text, {
        filename: file.name,
        stripLeadingH1: true,
      });
      validateNoteDocument(parsed.doc);
      setFilename(file.name);
      setRawMarkdown(text);
      setTitle(parsed.title);
    } catch (err: any) {
      setError(err?.message || 'Could not parse this Markdown file.');
    }
  };

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmitting(false);
    setMode(currentNoteTitle !== undefined ? defaultMode : 'new-page');
    if (initialFile) {
      void loadFile(initialFile);
    } else {
      setFilename('');
      setRawMarkdown('');
      setTitle('');
    }
  }, [open, initialFile, currentNoteTitle, defaultMode]);

  const parsed = useMemo(() => {
    if (!rawMarkdown) return null;
    try {
      return markdownToNoteDocument(rawMarkdown, {
        filename,
        stripLeadingH1: mode !== 'insert',
      });
    } catch {
      return null;
    }
  }, [rawMarkdown, filename, mode]);

  const stats = useMemo(() => {
    if (!parsed) return null;
    const info = getNoteDocumentInfo(parsed.doc);
    return {
      blocks: parsed.doc.content.length,
      headings: info.outline.length,
      words: info.wordCount,
    };
  }, [parsed]);

  const handleConfirm = async () => {
    if (!parsed) return;
    setError(null);
    setSubmitting(true);
    try {
      validateNoteDocument(parsed.doc);
      await onImport({
        mode,
        title: title.trim() || parsed.title || 'Untitled',
        doc: parsed.doc,
        filename: filename || 'import.md',
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to import Markdown.');
    } finally {
      setSubmitting(false);
    }
  };

  const hasCurrentNote = currentNoteTitle !== undefined;

  return (
    <Dialog open={open} onOpenChange={nextOpen => { if (!nextOpen && !submitting) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileCode2 size={17} className="text-primary" />
            Import Markdown
          </DialogTitle>
          <DialogDescription>
            Choose a <code className="font-mono text-xs">.md</code> or <code className="font-mono text-xs">.markdown</code> file to convert into Memo blocks.
          </DialogDescription>
        </DialogHeader>

        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.markdown,.mdx,text/markdown,text/plain"
          hidden
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void loadFile(file);
            event.currentTarget.value = '';
          }}
        />

        <div className="space-y-4">
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={event => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onDrop={event => {
              event.preventDefault();
              event.stopPropagation();
              const file = event.dataTransfer.files?.[0];
              if (file) void loadFile(file);
            }}
            className="flex flex-col items-center justify-center gap-1.5 rounded-box border border-dashed border-base-300 bg-base-200 px-4 py-5 text-center cursor-pointer transition-colors hover:bg-base-300/60"
          >
            <Upload size={18} className="text-primary" />
            <span className="text-sm font-medium text-base-content">
              {filename || 'Click to choose or drop a Markdown file'}
            </span>
            <span className="text-xs text-base-content/70">
              {stats
                ? `${stats.blocks} blocks · ${stats.headings} ${stats.headings === 1 ? 'heading' : 'headings'} · ${stats.words.toLocaleString()} words`
                : 'Supports headings, lists, tasks, tables, code blocks, callouts, and links'}
            </span>
          </div>

          {parsed && (
            <>
              {(mode === 'new-page' || mode === 'replace') && (
                <div className="space-y-1.5">
                  <Label htmlFor="notes-md-import-title" className="text-xs">Page title</Label>
                  <Input
                    id="notes-md-import-title"
                    value={title}
                    onChange={event => setTitle(event.target.value)}
                    placeholder="Untitled"
                  />
                </div>
              )}

              {hasCurrentNote && (
                <div className="space-y-1.5">
                  <Label className="text-xs">Import destination</Label>
                  <div className="grid gap-1.5" role="radiogroup" aria-label="Import destination">
                    {(
                      [
                        {
                          value: 'new-page' as const,
                          label: 'Create new page',
                          desc: 'Adds a separate page in Memo',
                          Icon: FilePlus2,
                        },
                        {
                          value: 'insert' as const,
                          label: 'Insert into this page',
                          desc: `Appends blocks into "${currentNoteTitle || 'Untitled'}"`,
                          Icon: FileText,
                        },
                        {
                          value: 'replace' as const,
                          label: 'Replace this page',
                          desc: `Replaces the content of "${currentNoteTitle || 'Untitled'}"`,
                          Icon: Replace,
                        },
                      ]
                    ).filter(option => allowNewPage || option.value !== 'new-page').map(({ value, label, desc, Icon }) => {
                      const active = mode === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setMode(value)}
                          className={`flex items-start gap-2.5 rounded-box border px-3 py-2 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-primary bg-primary/8'
                              : 'border-base-300 bg-base-100 hover:bg-base-200/70'
                          }`}
                        >
                          <Icon size={15} className={`mt-0.5 shrink-0 ${active ? 'text-primary' : 'text-base-content/70'}`} />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-base-content">{label}</div>
                            <div className="text-[11px] truncate text-base-content/70">{desc}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="text-xs text-error">{error}</p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!parsed || submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? 'Importing…' : 'Import Markdown'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
