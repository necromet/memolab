import { captureNoteInsert, type NoteInsertAnchor } from './tiptap-extensions/noteInsertAnchor';
import { NOTE_REMOVE_TAB_REQUEST, tabAt, takeNoteTabOut, type NoteRemoveTabRequest } from './tiptap-extensions/noteTabCommands';
import { noteToggleViewKey, toggleAt, toggleTitleAt } from './tiptap-extensions/noteToggleCommands';
import { layoutSlotAt } from './tiptap-extensions/noteLayoutCommands';
import { insertRowRelativeToBlock } from './tiptap-extensions/noteRowCommands';
import { NotesSavedViewDialog } from './NotesSavedViewDialog';
import { revealNoteTarget } from '@memolab/ui/note-tabs';
import { ArtifactNode, ImportedResultNode, DashboardEmbedNode, type InsertKind } from './tiptap-extensions/ArtifactNodes';
import { ArtifactInsertDialog, type ArtifactRequest } from './ArtifactInsertDialog';
import { DatasetImportDialog, type DatasetReplacementRequest } from './DatasetImportDialog';
import type { DatasetStorageSource, ExternalDatasetSource } from '../../lib/notes/datasetStorage';
import { NoteDashboardDialog } from './NoteDashboardDialog';
import { NoteTemplateDialog } from './NoteTemplateDialog';
import { requestDocumentFonts } from '@memolab/ui/fonts';
import { NoteBiProvider } from '@memolab/ui/note-bi-context';
import { toast } from 'sonner';
import { uploadNoteImage } from '../../services/apiDatabaseAdapter';
import { VideoNode } from './tiptap-extensions/VideoNode';
import { NoteImageDialog } from './NoteImageDialog';
import { NoteVideoDialog } from './NoteVideoDialog';
import { createPortal } from 'react-dom';
import { NativeBlockIdentity } from './extensions/NativeBlockIdentity';
import { findNoteBlock } from '../../lib/native-agent/noteAssistant';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { closeHistory } from '@tiptap/pm/history';
import React, { useEffect, useRef, useCallback, useState, useMemo, type ReactNode } from 'react';
import { Check, CloudOff, Database, FileSpreadsheet, Paperclip } from 'lucide-react';
import { formatCompactFileSize, getFileFormatBadge } from '../shared/DatasetModalPrimitives';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { getNoteDocumentInfo } from '@memolab/ui/note-document-data';
import { useNavigate } from 'react-router-dom';
import { Extension, type JSONContent } from '@tiptap/core';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Highlight from '@tiptap/extension-highlight';
import BaseLink from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle, FontFamily, FontSize } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Typography from '@tiptap/extension-typography';
import { NoteCodeBlockExtension } from './tiptap-extensions/CodeBlockNodeView';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableCell } from '@tiptap/extension-table-cell';
import type { Note } from '../../types';
import { NoteInsertMenu, NotePageActionsMenu, NoteToolbar, NoteWritingShortcuts } from './NoteToolbar';
import { NoteFloatingOutline, extractNoteHeadings } from './NoteFloatingOutline';
import { NoteMarkdownImportDialog } from './NoteMarkdownImportDialog';
import { attachBlockIds, downloadNoteMarkdown } from '../../lib/notes/noteMarkdown';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  EditableNoteTabs, NoteDocumentNode, NoteTabBehavior, EditableNoteTabPanel,
  EditableNoteLayout, EditableNoteLayoutSlot, NoteLayoutBehavior, NoteLayoutFeedback,
  NoteRowFlow, NoteRowInserter,
  CalloutNode,
  ToggleNode,
  DatasetCardNode,
  PythonExecutionNode,
  SqlCellNode,
  NoteFilterNode,
  SlashCommand,
  MarkdownInputRules,
  NoteLink,
  NoteLinkSuggestion,
  createLinkPopoverPlugin,
  createImagePopoverPlugin,
  closeImagePopover,
  LinkPopover,
  ImagePopover,
  EditorDropZone,
  LinkDialog,
} from './tiptap-extensions';
import { NoteKernelRegistry } from '../../lib/notes/wasm/noteKernelRegistry';
import { NoteRuntimeProvider, useNoteRuntime } from './runtime/NoteRuntimeProvider';
import { NoteKernelBar } from './runtime/NoteKernelBar';
import { NoteKernelDrawer } from './runtime/NoteKernelDrawer';
import { TableContextMenu, insertTable, isTableEvent } from './TableControls';
import type { TableMenuState } from './TableControls';
import type { LinkPopoverState, ImagePopoverState } from './tiptap-extensions';
import { collectLocalDatasetVersions, detectDatasetFormat } from '../../lib/notes/wasm/noteDatasetStore';
import { migrateBlocks, isLegacyBlocks, isTipTapDocument, normalizeNoteLinks } from './migrateBlocks';


/** External-link mark that does not claim internal page links. */
const Link = BaseLink.extend({
  parseHTML() {
    return [
      {
        tag: 'a[href]:not([data-note-link]):not([data-note-id])',
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          const href = el.getAttribute('href') || '';
          if (href.startsWith('/notes/') || href.startsWith('note://')) return false;
          return null;
        },
      },
    ];
  },
});

type InsertSource = 'artifact' | 'image-file' | 'image-url' | 'video' | 'markdown' | 'dataset' | 'saved-view' | 'drop';
type IngestDataset = (
  file: File,
  storageSource: DatasetStorageSource | undefined,
  signal: AbortSignal,
  anchor: NoteInsertAnchor,
  options?: { tableName?: string; autoRunAfterImport?: boolean; externalSource?: ExternalDatasetSource },
) => Promise<void>;

function insertNoteContent(editor: Editor, content: JSONContent | JSONContent[], anchor?: NoteInsertAnchor, offerRetry = true) {
  const range = anchor ? anchor.resolve() : editor.state.selection;
  anchor?.release();
  if (editor.isDestroyed || (anchor && anchor.editor !== editor)) return false;
  if (!range) {
    if (offerRetry) toast.error('The original insertion point was removed. Place the caret where you want to insert this content.', {
      duration: Infinity,
      action: { label: 'Insert here', onClick: () => {
        if (!editor.isDestroyed) insertNoteContent(editor, content);
      } },
    });
    return false;
  }
  const $selectionHead = editor.state.selection.$head;
  const $targetFrom = editor.state.doc.resolve(range.from);
  const currentPanel = tabAt($selectionHead)?.node.attrs.blockId;
  const targetPanel = tabAt($targetFrom)?.node.attrs.blockId;
  const currentSlot = layoutSlotAt($selectionHead)?.node.attrs.blockId;
  const targetSlot = layoutSlotAt($targetFrom)?.node.attrs.blockId;
  const card = toggleAt($targetFrom)?.node;
  const targetCard = card?.attrs.blockId;
  const currentCard = toggleAt($selectionHead)?.node.attrs.blockId;
  const cardIsExpanded = !card || (noteToggleViewKey.getState(editor.state)?.get(targetCard) ?? (card.attrs.open !== false));
  const $targetTo = editor.state.doc.resolve(range.to);
  const anchorRange = toggleTitleAt($targetFrom) && $targetFrom.sameParent($targetTo)
    ? $targetFrom.after() : { from: range.from, to: range.to };
  const inserted = editor.commands.insertContentAt(anchorRange, content, {
    updateSelection: currentPanel === targetPanel && currentSlot === targetSlot && currentCard === targetCard && cardIsExpanded,
  });
  if (!inserted && offerRetry) toast.error('This content could not be inserted here. Choose another location and retry.');
  return inserted;
}

function RuntimeDatasetBridge({
  editor,
  ingestRef,
}: {
  editor: Editor | null;
  ingestRef: React.MutableRefObject<IngestDataset | null>;
}) {
  const runtime = useNoteRuntime();
  useEffect(() => {
    if (!runtime) {
      ingestRef.current = null;
      return;
    }
    ingestRef.current = async (file, storageSource, signal, anchor, options) => {
      const meta = await runtime.ingestDatasetFile(file, attrs => {
        if (!editor || editor.isDestroyed || !editor.isEditable) return false;
        const inserted = insertNoteContent(
          editor,
          [{ type: 'datasetCard', attrs }, { type: 'paragraph' }],
          anchor,
          false,
        );
        return Boolean(inserted);
      }, { storageSource, externalSource: options?.externalSource, signal, tableName: options?.tableName });
      toast.success(`Imported "${meta.tableName}"`, {
        description: `${meta.rowCount.toLocaleString()} rows × ${meta.columnCount.toLocaleString()} columns loaded.`,
      });
      if (options?.autoRunAfterImport) {
        void runtime.runDependentCellsForTable(meta.tableName);
      }
    };
    return () => {
      ingestRef.current = null;
    };
  }, [runtime, editor, ingestRef]);
  return null;
}

interface NoteEditorProps {
  kernelRegistry?: NoteKernelRegistry;
  localOnly?: boolean;
  note: Note;
  headerHost?: HTMLElement | null;
  renderPageHeading?: (previewTitle?: string) => ReactNode;
  onFlushReady?: (flush: () => Promise<void>) => void;
  onSave: (id: string, updates: Partial<Note> & { expectedUpdatedAt?: string }) => Promise<Note | void>;
  onCreateNoteFromMarkdown?: (title: string, doc: any, parentId?: string | null) => Promise<Note | void>;
  onImportPortfolioDraft?: (trigger: HTMLButtonElement | null) => void;
  onUpdateTitle?: (newTitle: string) => Promise<void>;
}

interface LinkDialogState {
  open: boolean;
  rect: DOMRect | null;
  href: string;
  noteId: string | null;
}

const IDLE_LINK: LinkPopoverState = { active: false, href: '', rect: null, isNoteLink: false, noteId: null, noteTitle: '' };

const NoteImage = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), caption: { default: '' }, width: { default: null }, height: { default: null } };
  },
}).configure({
  HTMLAttributes: { class: 'rounded-lg max-w-full' },
  allowBase64: true,
});

export const NoteEditor: React.FC<NoteEditorProps> = ({ note, kernelRegistry, localOnly = false, headerHost, renderPageHeading, onSave, onFlushReady, onCreateNoteFromMarkdown, onImportPortfolioDraft, onUpdateTitle }) => {
  const [localRegistry] = useState(() => new NoteKernelRegistry());
  useEffect(() => () => localRegistry.destroy(), [localRegistry]);
  const navigate = useNavigate();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const editorSurfaceRef = useRef<HTMLDivElement>(null);
  const [artifactRequest, setArtifactRequest] = useState<ArtifactRequest | null>(null);
  const [datasetRequest, setDatasetRequest] = useState<{
    file?: File;
    replacement?: DatasetReplacementRequest;
    preferredTableName?: string;
    autoRunAfterImport?: boolean;
  } | null>(null);
  const [imageDialog, setImageDialog] = useState(false);
  const [removeTabRequest, setRemoveTabRequest] = useState<NoteRemoveTabRequest>();
  const [savedViewOpen, setSavedViewOpen] = useState(false);
  const [videoDialog, setVideoDialog] = useState<any>(null);
  const [markdownDialogOpen, setMarkdownDialogOpen] = useState(false);
  const [markdownInitialFile, setMarkdownInitialFile] = useState<File | null>(null);
  const [showOutline, setShowOutline] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('memolab_notesOutlineVisible');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSettingContentRef = useRef(false);
  const lastNoteIdRef = useRef<string | null>(note.id);
  const [linkPopover, setLinkPopover] = useState<LinkPopoverState>(IDLE_LINK);
  const [imagePopover, setImagePopover] = useState<ImagePopoverState>({ active: false, src: '', alt: '', rect: null, pos: null });
  const [linkDialog, setLinkDialog] = useState<LinkDialogState>({ open: false, rect: null, href: '', noteId: null });
  const [tableMenu, setTableMenu] = useState<TableMenuState>({ open: false, x: 0, y: 0 });
  const [droppedDataset, setDroppedDataset] = useState<File | null>(null);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const datasetIngestRef = useRef<IngestDataset | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const dragCounterRef = useRef(0);
  const [agentDirty, setAgentDirty] = useState(false);

  const getInitialContent = useCallback(() => {
    const blocks = note.blocks;
    if (!blocks || (Array.isArray(blocks) && blocks.length === 0)) {
      return attachBlockIds({ type: 'doc' as const, content: [{ type: 'paragraph' as const }] });
    }
    if (isLegacyBlocks(blocks)) {
      return attachBlockIds(migrateBlocks(blocks));
    }
    if (isTipTapDocument(blocks)) {
      return attachBlockIds(normalizeNoteLinks(blocks));
    }
    return attachBlockIds({ type: 'doc' as const, content: [{ type: 'paragraph' as const }] });
  }, [note.blocks]);

  const initialContent = useMemo(() => getInitialContent(), [note.id]);
  const [draftDoc, setDraftDoc] = useState<any>(() => initialContent);
  const [, publishSelection] = useState(0);
  const [focusedCell, setFocusedCell] = useState<string>();
  const saveVersionRef = useRef(0);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const savedVersionRef = useRef(note.updatedAt);
  const savedBlocksRef = useRef(JSON.stringify(note.blocks));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'pending' | 'saving' | 'error'>('saved');
  const pendingTitleRef = useRef<string | undefined>(undefined);
  const pendingSaveRef = useRef<{ content: Record<string, unknown>; version: number; title?: string } | null>(null);
  const lastSaveOkRef = useRef(true);
  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);
  const draftInfo = useMemo(() => getNoteDocumentInfo(draftDoc), [draftDoc]);
  const noteHeadings = useMemo(() => extractNoteHeadings(draftDoc), [draftDoc]);
  useEffect(() => { void collectLocalDatasetVersions(note.id, note.blocks).catch(() => {}); }, [note.id, note.blocks]);
  const handleToggleOutline = useCallback((next: boolean) => {
    setShowOutline(next);
    try { localStorage.setItem('memolab_notesOutlineVisible', String(next)); } catch {}
  }, []);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const pending = pendingSaveRef.current;
    if (!pending) {
      await saveQueueRef.current;
      return lastSaveOkRef.current;
    }
    pendingSaveRef.current = null;
    const task = saveQueueRef.current.catch(() => {}).then(async () => {
      if (mountedRef.current) setSaveStatus('saving');
      try {
        const saved = await onSave(note.id, {
          blocks: pending.content as any,
          ...(pending.title !== undefined ? { title: pending.title } : {}),
          expectedUpdatedAt: savedVersionRef.current,
        });
        if (saved) {
          savedVersionRef.current = saved.updatedAt;
          savedBlocksRef.current = JSON.stringify(saved.blocks);
          void collectLocalDatasetVersions(note.id, saved.blocks).catch(() => {});
        }
        lastSaveOkRef.current = true;
        if (pending.version === saveVersionRef.current) {
          dirtyRef.current = false;
          if (mountedRef.current) { setAgentDirty(false); setSaveError(null); setSaveStatus('saved'); }
        } else if (mountedRef.current) setSaveStatus('pending');
        return true;
      } catch (error: any) {
        lastSaveOkRef.current = false;
        if (pending.version === saveVersionRef.current) {
          pendingSaveRef.current = pending;
          if (mountedRef.current) { setSaveError(error.message || 'Could not save this draft'); setSaveStatus('error'); }
        }
        return false;
      }
    });
    saveQueueRef.current = task.then(() => {});
    return task;
  }, [note.id, onSave]);
  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;


  useEffect(() => { requestDocumentFonts(note.blocks); }, [note.blocks]);

  const debouncedSave = useCallback(
    (content: Record<string, unknown>) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      dirtyRef.current = true;
      setAgentDirty(true);
      setDraftDoc(content);
      setSaveStatus('pending');
      const nextTitle = pendingTitleRef.current ?? pendingSaveRef.current?.title;
      pendingTitleRef.current = undefined;
      pendingSaveRef.current = {
        content,
        version: ++saveVersionRef.current,
        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
      };
      saveTimerRef.current = setTimeout(() => flushSaveRef.current(), 500);
    },
    []
  );

  const handleNavigateNote = useCallback(
    (noteId: string) => {
      navigate(`/notes/${noteId}`);
    },
    [navigate]
  );

  const closeTableMenu = useCallback(() => {
    setTableMenu({ open: false, x: 0, y: 0 });
  }, []);

  const editorRef = useRef<Editor | null>(null);
  const insertionAnchors = useRef(new Map<InsertSource, NoteInsertAnchor>());
  const takeInsertAnchor = useCallback((source: InsertSource) => {
    const anchor = insertionAnchors.current.get(source);
    insertionAnchors.current.delete(source);
    return anchor;
  }, []);
  const rememberInsert = useCallback((source: InsertSource, range?: { from: number; to: number }) => {
    takeInsertAnchor(source)?.release();
    const current = editorRef.current;
    if (current && !current.isDestroyed) {
      const selection = current.state.selection;
      const target = range ?? (selection instanceof NodeSelection ? { from: selection.to, to: selection.to } : selection);
      insertionAnchors.current.set(source, captureNoteInsert(current, target));
    }
  }, [takeInsertAnchor]);
  const openDatasetPicker = useCallback((event?: Event) => {
    const current = editorRef.current;
    const detail = (event as CustomEvent<{
      blockId?: string;
      preferredTableName?: string;
      autoRunAfterImport?: boolean;
    }> | undefined)?.detail;
    const blockId = detail?.blockId;
    const block = current && blockId ? findNoteBlock(current.state.doc, blockId) : undefined;
    const insertionPoint = block ? block.pos : undefined;
    rememberInsert('dataset', insertionPoint === undefined ? undefined : { from: insertionPoint, to: insertionPoint });
    setDatasetRequest({
      preferredTableName: detail?.preferredTableName,
      autoRunAfterImport: detail?.autoRunAfterImport,
    });
  }, [rememberInsert]);
  const openSavedView = useCallback(() => {
    rememberInsert('saved-view');
    setSavedViewOpen(true);
  }, [rememberInsert]);
  const openArtifact = useCallback((request: ArtifactRequest) => {
    if (!request.attrs) rememberInsert('artifact', request.position === undefined ? undefined : { from: request.position, to: request.position });
    setArtifactRequest(request);
  }, [rememberInsert]);
  const openMarkdown = (file: File | null = null) => {
    rememberInsert('markdown');
    setMarkdownInitialFile(file);
    setMarkdownDialogOpen(true);
  };

  const extensions = useMemo(() => [
    NativeBlockIdentity, NoteDocumentNode, EditableNoteTabs, EditableNoteTabPanel, NoteTabBehavior,
    EditableNoteLayout, EditableNoteLayoutSlot, NoteLayoutBehavior, NoteRowFlow,
    Extension.create({
      name: 'notePopoverPlugins',
      addProseMirrorPlugins() {
        return [
          createLinkPopoverPlugin(setLinkPopover),
          createImagePopoverPlugin(setImagePopover),
        ];
      },
    }),
    ...(!localOnly ? [
      ArtifactNode.configure({ noteId: note.id, open: openArtifact }),
      ImportedResultNode.configure({ noteId: note.id, open: openArtifact }),
      DashboardEmbedNode.configure({ noteId: note.id, open: openArtifact }),
    ] : []),
    StarterKit.configure({
      document: false,
      codeBlock: false,
      heading: { levels: [1, 2, 3] },
      link: false,
      underline: false,
    }),
    Placeholder.configure({
      placeholder: localOnly ? "Type '/' for commands…" : "Type '/' for commands, markdown (# - [] >), or '[[' to link a page...",
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      HTMLAttributes: { 'data-type': 'taskItem' },
    }),
    Highlight.configure({ multicolor: false }),
    Link.configure({
      openOnClick: false,
      HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
    }),
    NoteLink,
    ...(!localOnly ? [NoteLinkSuggestion] : []),
    VideoNode,
    NoteImage,
    Underline,
    TextAlign.configure({
      types: ['heading', 'paragraph'],
    }),
    TextStyle,
    FontFamily,
    FontSize,
    Color,
    Typography,
    NoteCodeBlockExtension,
    Table.configure({
      resizable: true,
      allowTableNodeSelection: true,
    }),
    TableRow,
    TableHeader,
    TableCell,
    CalloutNode,
    ToggleNode,
    DatasetCardNode.configure({
      noteId: note.id,
      onAttachSource: localOnly ? undefined : (source, position) => openArtifact({ kind: 'artifact', ...source, position }),
      onReplace: replacement => setDatasetRequest({ replacement }),
    }),
    PythonExecutionNode.configure({ noteId: localOnly ? '' : note.id }),
    SqlCellNode.configure({ noteId: note.id }),
    NoteFilterNode,
    SlashCommand.configure({
      localOnly,
      onCsvImport: openDatasetPicker,
      onSavedViewInsert: localOnly ? undefined : openSavedView,
      onArtifactInsert: localOnly ? undefined : (kind: InsertKind) => openArtifact({ kind }),
    }),
  ], [note.id, localOnly, openArtifact, openDatasetPicker, openSavedView]);

  const editorProps = useMemo(() => ({
    attributes: {
      class: 'tiptap-editor outline-none min-h-[200px]',
    },
    handleKeyDown: (view: EditorView, event: KeyboardEvent) => {
      const { selection } = view.state;
      if (event.key !== 'Enter' || !(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return false;
      const actions = view.dom.ownerDocument.querySelector('[data-note-image-options]');
      const action = actions?.querySelector<HTMLElement>('a') ?? actions?.querySelector<HTMLElement>('button');
      if (!action) return false;
      action.focus();
      return true;
    },
    handleDOMEvents: {
      click: (_view: EditorView, event: MouseEvent) => event.target instanceof Element && Boolean(event.target.closest('a[data-artifact-download]')),
      mousedown: (view: any, event: MouseEvent) => {
        if (event.button !== 0 || event.shiftKey || view.hasFocus()) return false;
        const target = event.target as HTMLElement | null;
        if (!target || target.closest('[contenteditable="false"], a, button')) return false;
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!coords) return false;
        const $pos = view.state.doc.resolve(coords.pos);
        if (!$pos.parent.isTextblock) return false;
        event.preventDefault();
        view.focus();
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, coords.pos)).setMeta('addToHistory', false));
        return true;
      },
    },
    handleClick: (view: any, _pos: number, event: MouseEvent) => {
      const target = event.target as HTMLElement;
      const fragment = target.closest('a[href^="#note-section-block-"]')?.getAttribute('href')?.slice('#note-section-block-'.length);
      if (fragment && (event.metaKey || event.ctrlKey)) {
        const heading = view.dom.querySelector(`h1[data-block-id="${CSS.escape(fragment)}"], h2[data-block-id="${CSS.escape(fragment)}"], h3[data-block-id="${CSS.escape(fragment)}"]`) as HTMLElement | null;
        if (heading) {
          event.preventDefault();
          revealNoteTarget(heading, element => element.scrollIntoView({ block: 'center' }));
          return true;
        }
      }
      const noteLink = target.closest('a[data-note-link], a[data-note-id]');
      if (noteLink && view.dom.contains(noteLink)) {
        const id =
          noteLink.getAttribute('data-note-id') ||
          noteLink.getAttribute('href')?.match(/\/notes\/([\w-]+)/)?.[1];
        // Cmd/Ctrl+click jumps straight to the page (like browser links)
        if (id && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          handleNavigateNote(id);
          return true;
        }
      }
      return false;
    },
  }), [handleNavigateNote]);

  const editor = useEditor({
    extensions,
    content: initialContent,
    editorProps,
    onCreate: ({ editor: ed }) => {
      const identity = ed.state.tr.setMeta('addToHistory', false), seen = new Set<string>();
      ed.state.doc.descendants((node, pos) => {
        if ('blockId' in node.attrs) {
          let id = node.attrs.blockId;
          if (!id || seen.has(id)) {
            id = `block_${crypto.randomUUID()}`;
            identity.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: id });
          }
          seen.add(id);
        }
      });
      if (identity.docChanged) ed.view.dispatch(identity);
      setDraftDoc(ed.getJSON());
    },
    onSelectionUpdate: () => publishSelection(v => v + 1),
    onTransaction: ({ transaction }) => {
      if (transaction.selectionSet || transaction.docChanged || transaction.storedMarksSet) {
        publishSelection(v => v + 1);
      }
    },
    onUpdate: ({ editor: ed }) => {
      if (!isSettingContentRef.current) debouncedSave(ed.getJSON());
    },
  });

  editorRef.current = editor;
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const request = (event: Event) => setRemoveTabRequest((event as CustomEvent<NoteRemoveTabRequest>).detail);
    dom.addEventListener(NOTE_REMOVE_TAB_REQUEST, request);
    return () => dom.removeEventListener(NOTE_REMOVE_TAB_REQUEST, request);
  }, [editor]);

  useEffect(() => {
    const anchors = insertionAnchors.current;
    return () => {
      for (const anchor of anchors.values()) anchor.release();
      anchors.clear();
    };
  }, [editor, note.id]);

  useEffect(() => {
    if (!editor) return;
    setFocusedCell(undefined);
  }, [editor, note.id]);

  const currentDraft = editor?.getJSON() || draftDoc;
  const openLinkDialog = useCallback(() => {
    if (!editor) return;
    const { from } = editor.state.selection;
    const rect = editor.view.coordsAtPos(from);
    const domRect = new DOMRect(
      rect.left,
      rect.top,
      Math.max(rect.right - rect.left, 24),
      Math.max(rect.bottom - rect.top, 20)
    );
    const href = editor.getAttributes('link').href || '';
    const noteId = editor.getAttributes('noteLink').noteId || null;
    setLinkPopover(IDLE_LINK);
    setLinkDialog({ open: true, rect: domRect, href, noteId });
  }, [editor]);

  const openPageLinkPicker = useCallback(() => {
    if (!editor) return;
    editor.chain().focus().insertContent('[[').run();
  }, [editor]);

  const handleInsertTable = useCallback(() => {
    if (!editor) return;
    if (editor.isActive('table')) return;
    insertTable(editor, 3, 3, true);
  }, [editor]);

  // Ctrl/Cmd+K opens the link dialog
  useEffect(() => {
    if (!editor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openLinkDialog();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editor, openLinkDialog]);

  // Slash command "Web link" custom event
  useEffect(() => {
    const handler = () => openLinkDialog();
    window.addEventListener('memolab:notes_open_link_dialog', handler);
    return () => window.removeEventListener('memolab:notes_open_link_dialog', handler);
  }, [openLinkDialog]);

  useEffect(() => {
    window.addEventListener('memolab:notes_open_dataset_picker', openDatasetPicker);
    window.addEventListener('memolab:notes_open_csv_import', openDatasetPicker);
    return () => {
      window.removeEventListener('memolab:notes_open_dataset_picker', openDatasetPicker);
      window.removeEventListener('memolab:notes_open_csv_import', openDatasetPicker);
    };
  }, [openDatasetPicker]);

  // Right-click a table cell → table context menu (with labels)
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!editor) return;
      const dom = editor.view.dom;
      if (!isTableEvent(e.target, dom)) return;
      e.preventDefault();
      // Place selection in the right-clicked cell so row/col commands target it
      const target = e.target as HTMLElement;
      const cell = target.closest('td, th') as HTMLElement | null;
      if (cell) {
        try {
          const rect = cell.getBoundingClientRect();
          const pos = editor.view.posAtCoords({
            left: rect.left + 4,
            top: rect.top + 4,
          });
          if (pos && Number.isFinite(pos.pos)) {
            editor.chain().focus().setTextSelection(pos.pos).run();
          }
        } catch {
          // fall through — menu still opens
        }
      }
      setTableMenu({ open: true, x: e.clientX, y: e.clientY });
    },
    [editor]
  );

  useEffect(() => {
    if (!editor) return;
    if (note.id !== lastNoteIdRef.current) {
      lastNoteIdRef.current = note.id;
      pendingTitleRef.current = undefined;
      const content = getInitialContent();
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled || editor.isDestroyed || !mountedRef.current) return;
        isSettingContentRef.current = true;
        editor.chain().setMeta(noteToggleViewKey, 'reset').setContent(content, { emitUpdate: false }).run();
        isSettingContentRef.current = false;
        setDraftDoc(editor.getJSON());
      });
      return () => { cancelled = true; };
    }
  }, [note.id, editor, getInitialContent]);

  useEffect(() => {
    if (!editor || note.updatedAt === savedVersionRef.current) return;
    const savedBlocks = JSON.stringify(note.blocks);
    // A metadata-only update can advance the base without disturbing the draft.
    if (savedBlocks === savedBlocksRef.current) { savedVersionRef.current = note.updatedAt; return; }
    if (agentDirty) return;
    const content = getInitialContent();
    savedVersionRef.current = note.updatedAt;
    savedBlocksRef.current = savedBlocks;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed || !mountedRef.current) return;
      isSettingContentRef.current = true;
      const document = editor.schema.nodeFromJSON(content);
      editor.view.dispatch(closeHistory(editor.state.tr.replaceWith(0, editor.state.doc.content.size, document.content)));
      editor.view.dispatch(closeHistory(editor.state.tr));
      isSettingContentRef.current = false;
      setDraftDoc(editor.getJSON());
    });
    return () => { cancelled = true; };
  }, [note.updatedAt, note.blocks, editor, agentDirty, getInitialContent]);

  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        flushSaveRef.current();
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      flushSaveRef.current();
      event.preventDefault();
      event.returnValue = '';
    };
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      mountedRef.current = false;
      flushSaveRef.current();
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  const uploadQueue = useRef<Promise<void>>(Promise.resolve());
  const handleImageUpload = useCallback((file: File, origin?: NoteInsertAnchor) => {
    if (!editor || editor.isDestroyed) { origin?.release(); return; }
    const anchor = origin ?? captureNoteInsert(editor);
    uploadQueue.current = uploadQueue.current.catch(() => {}).then(async () => {
      try {
        const src = await uploadNoteImage(note.id, file);
        insertNoteContent(editor, { type: 'image', attrs: { src, alt: file.name } }, anchor);
      } catch (error: any) {
        toast.error(error.message);
        throw error;
      } finally {
        anchor.release();
      }
    });
    // Keep the rejected queue for publication, while avoiding an unhandled rejection.
    void uploadQueue.current.catch(() => {});
  }, [editor, note.id]);

  useEffect(() => {
    onFlushReady?.(async () => {
      await uploadQueue.current;
      flushSaveRef.current();
      await saveQueueRef.current;
      if (dirtyRef.current || pendingSaveRef.current) throw new Error('The draft could not be saved. Retry the save before publishing.');
    });
    const image = () => {
      if (localOnly) return;
      const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif';
      rememberInsert('image-file');
      input.onchange = () => {
        const anchor = takeInsertAnchor('image-file');
        if (input.files?.[0]) handleImageUpload(input.files[0], anchor);
        else anchor?.release();
      };
      input.oncancel = () => takeInsertAnchor('image-file')?.release();
      input.click();
    };
    const paste = (event: ClipboardEvent) => {
      if (!editor?.view.dom.contains(event.target as globalThis.Node)) return;
      const files = Array.from(event.clipboardData?.files || []).filter(file => file.type.startsWith('image/'));
      if (files.length) {
        event.preventDefault();
        if (localOnly) toast.info('Use Insert image by URL to add an image to this demo.');
        else files.forEach(file => handleImageUpload(file));
      }
    };
    const imageUrl = () => { rememberInsert('image-url'); setImageDialog(true); };
    const video = (event: Event) => {
      const initial = (event as CustomEvent).detail || {};
      const blockId = typeof initial.pos === 'number' ? editor?.state.doc.nodeAt(initial.pos)?.attrs.blockId : undefined;
      if (!blockId) rememberInsert('video');
      setVideoDialog({ ...initial, blockId });
    };
    window.addEventListener('memolab:notes_insert_image', image);
    window.addEventListener('memolab:notes_insert_video', video);
    window.addEventListener('memolab:notes_insert_image_url', imageUrl);
    document.addEventListener('paste', paste, true);
    return () => { window.removeEventListener('memolab:notes_insert_image_url', imageUrl); window.removeEventListener('memolab:notes_insert_image', image); window.removeEventListener('memolab:notes_insert_video', video); document.removeEventListener('paste', paste, true); };
  }, [editor, handleImageUpload, localOnly, onFlushReady, rememberInsert, takeInsertAnchor]);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const inlineImage = (file: File) => /^image\/(png|jpeg|webp|gif)$/.test(file.type);
  const handleDroppedFile = (file: File, range?: { from: number; to: number }, attach = false) => {
    if (!editor) return;
    if (!localOnly && !attach && inlineImage(file)) {
      handleImageUpload(file, captureNoteInsert(editor, range));
    } else if (!attach && (/\.(md|markdown|mdx)$/i.test(file.name) || /^text\/markdown$/i.test(file.type))) {
      rememberInsert('markdown', range);
      setMarkdownInitialFile(file);
      setMarkdownDialogOpen(true);
    } else if (!attach && detectDatasetFormat(file.name, file.type)) {
      rememberInsert('dataset', range);
      if (localOnly) setDatasetRequest({ file });
      else setDroppedDataset(file);
    } else if (localOnly) {
      toast.info('Drop a Markdown file or a supported dataset to import it.');
    } else {
      rememberInsert('artifact', range);
      setArtifactRequest({ kind: !attach && /\.ipynb$/i.test(file.name) ? 'notebook' : 'artifact', file });
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragOver(false);

    if (!editor) return;

    const position = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
    const range = typeof position === 'number' ? { from: position, to: position } : undefined;
    if (localOnly) {
      if (files.length === 1) handleDroppedFile(files[0], range);
      else toast.info('Import one file at a time.');
    } else if (files.length > 1 && !files.every(inlineImage)) {
      rememberInsert('drop', range);
      setDroppedFiles(files);
    } else for (const file of files) handleDroppedFile(file, range);
  };

  const clearDroppedFiles = () => {
    takeInsertAnchor('drop')?.release();
    setDroppedFiles([]);
  };

  const chooseDroppedFile = (index: number, attach: boolean) => {
    const range = insertionAnchors.current.get('drop')?.resolve();
    if (!range) {
      clearDroppedFiles();
      toast.error('The original tab or layout slot was removed. Drop the files in another location.');
      return;
    }
    handleDroppedFile(droppedFiles[index], range, attach);
    if (droppedFiles.length === 1) clearDroppedFiles();
    else setDroppedFiles(files => files.filter((_, position) => position !== index));
  };

  const removeTab = (keepContent: boolean) => {
    if (!editor || !removeTabRequest) return;
    const { groupId, panelId } = removeTabRequest;
    if (!takeNoteTabOut(editor, groupId, panelId, keepContent)) toast.error('The tab changed. Open its menu and try again.');
    setRemoveTabRequest(undefined);
  };

  const closeArtifact = () => {
    takeInsertAnchor('artifact')?.release();
    setArtifactRequest(null);
    editor?.commands.focus();
  };
  const insertArtifact = (nodes: any[]) => {
    if (!editor || !artifactRequest) return;
    if (artifactRequest.attrs) {
      const { blockId } = artifactRequest.attrs;
      let position: number | undefined;
      editor.state.doc.descendants((node, pos) => {
        if (node.attrs.blockId === blockId) { position = pos; return false; }
      });
      if (position === undefined) { toast.error('The original block was removed.'); return; }
      const previous = editor.state.doc.nodeAt(position);
      if (previous?.attrs.versionId !== artifactRequest.attrs.versionId || previous?.attrs.presentationId !== artifactRequest.attrs.presentationId) {
        toast.error('The original block changed. Reopen the replacement to compare again.');
        return;
      }
      editor.chain().focus().setNodeSelection(position).updateAttributes(nodes[0].type, nodes[0].attrs).run();
    } else {
      insertNoteContent(editor, nodes, takeInsertAnchor('artifact'));
    }
    closeArtifact();
  };

  const handleLinkPopoverClose = useCallback(() => {
    setLinkPopover(IDLE_LINK);
  }, []);

  const handleImagePopoverClose = useCallback(() => {
    if (editor) closeImagePopover(editor);
    setImagePopover({ active: false, src: '', alt: '', rect: null, pos: null });
  }, [editor]);

  const handleLinkDialogClose = useCallback(() => {
    setLinkDialog({ open: false, rect: null, href: '', noteId: null });
  }, []);

  const handleExportMarkdown = useCallback(() => {
    try {
      const filename = downloadNoteMarkdown(note.title, editor?.getJSON() || draftDoc);
      toast.success(`Exported ${filename}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not export Markdown');
    }
  }, [note.title, editor, draftDoc]);

  const headerTools = editor && <>
    <NoteInsertMenu editor={editor} localOnly={localOnly} onImageUpload={localOnly ? undefined : file => handleImageUpload(file, takeInsertAnchor('image-file'))}
      onImagePickerOpen={() => rememberInsert('image-file')} onImagePickerCancel={() => takeInsertAnchor('image-file')?.release()}
      onOpenPageLink={localOnly ? undefined : openPageLinkPicker} onInsertTable={handleInsertTable}
      onArtifactInsert={localOnly ? undefined : kind => openArtifact({ kind })}
      onCsvImport={openDatasetPicker} onSavedViewInsert={localOnly ? undefined : openSavedView} onMarkdownImport={() => openMarkdown()} />
    <NotePageActionsMenu
      onImportMarkdown={() => openMarkdown()}
      onImportPortfolioDraft={onImportPortfolioDraft}
      onExportMarkdown={handleExportMarkdown}
      showOutline={showOutline}
      onToggleOutline={handleToggleOutline}
      hasHeadings={noteHeadings.length > 0}
    />
    <NoteWritingShortcuts />
  </>;
  const renderMetadata = () => (
    <>
      <div className="flex items-center justify-between gap-3 flex-wrap text-ui-meta mb-4" style={{ color: 'var(--text-500)' }}>
        {draftInfo && <span>{draftInfo.wordCount.toLocaleString()} {draftInfo.wordCount === 1 ? 'word' : 'words'}{draftInfo.readingMinutes > 0 && ` · ${draftInfo.readingMinutes} min read`}</span>}
        <div className="flex items-center gap-2 flex-wrap ms-auto">
          <span role="status" className="flex items-center gap-1.5" style={{ color: saveStatus === 'error' ? 'var(--text-100)' : undefined }}>
            {saveStatus === 'saving' ? <MathCurveLoader size={12} color="currentColor" /> : saveStatus === 'error' ? <CloudOff size={12} /> : saveStatus === 'saved' ? <Check size={12} /> : null}
            {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Not saved' : saveStatus === 'pending' ? 'Unsaved changes' : 'All changes saved'}
          </span>
          {(saveStatus === 'pending' || saveStatus === 'error') && <button type="button" onClick={() => void flushSave()} className="cursor-pointer hover:underline" style={{ color: 'var(--neon-color)' }} title="Save now (Ctrl/Cmd+S)">{saveStatus === 'error' ? 'Retry save' : 'Save now'}</button>}
        </div>
      </div>
      {saveError && <p role="alert" className="text-sm text-error pb-3">{saveError}</p>}
    </>
  );

  const outlineElement = showOutline && noteHeadings.length > 0
    ? <NoteFloatingOutline headings={noteHeadings} scrollContainerRef={scrollContainerRef} />
    : null;

  const integratedHeader = (
    <div className="note-header-integrated">
      <NoteToolbar editor={editor} focusedBlockId={focusedCell} onOpenLinkDialog={openLinkDialog} />
      <div className="note-page-controls" role="group" aria-label="Memo controls">
        {headerTools}
      </div>
    </div>
  );

  return (
    <NoteBiProvider key={note.id} document={draftDoc} urlSync={false}>
      <NoteRuntimeProvider noteId={note.id} noteTitle={note.title} registry={kernelRegistry ?? localRegistry} editor={editor} document={draftDoc}>
        <RuntimeDatasetBridge editor={editor} ingestRef={datasetIngestRef} />
        {datasetRequest && <DatasetImportDialog noteId={note.id} localOnly={localOnly}
          title={datasetRequest.replacement?.title ?? (datasetRequest.preferredTableName ? `Import "${datasetRequest.preferredTableName}" dataset` : undefined)}
          initialFile={datasetRequest.replacement?.initialFile ?? datasetRequest.file}
          preferredTableName={datasetRequest.preferredTableName}
          onClose={() => {
            takeInsertAnchor('dataset')?.release();
            setDatasetRequest(null);
          }}
          onImport={(file, source, signal, tableName, externalSource) => {
            if (datasetRequest.replacement) return datasetRequest.replacement.onImport(file, source, signal, tableName, externalSource);
            const ingest = datasetIngestRef.current;
            const anchor = insertionAnchors.current.get('dataset');
            if (!ingest || !anchor?.resolve()) throw new Error('The original insertion point is unavailable. Close this dialog and choose another location.');
            return ingest(file, source, signal, anchor, {
              tableName: tableName || datasetRequest.preferredTableName,
              autoRunAfterImport: datasetRequest.autoRunAfterImport,
              externalSource,
            });
          }}
          onAttach={choice => {
            if (datasetRequest.replacement) {
              setDatasetRequest(null);
              datasetRequest.replacement.onAttach(choice);
              return;
            }
            takeInsertAnchor('artifact')?.release();
            const anchor = takeInsertAnchor('dataset');
            if (anchor) insertionAnchors.current.set('artifact', anchor);
            setDatasetRequest(null);
            setArtifactRequest({ kind: 'artifact', ...choice });
          }} />}
        <div className="notes-kernel-split relative flex flex-1 min-h-0 min-w-0 h-full w-full overflow-hidden">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <section className="note-workspace" aria-label="Memo editor">
              {headerHost ? createPortal(integratedHeader, headerHost) : <header className="note-page-local-header">{integratedHeader}</header>}
              <div className="note-workspace-stage">
                <div ref={scrollContainerRef} className="note-workspace-scroll">
                  <div className={`note-workspace-canvas${outlineElement ? ' has-outline' : ''}`}>
                    {outlineElement}
                    <div className="note-workspace-frame notes-page">
                      {renderPageHeading?.()}
                      {renderMetadata()}
                      <div className="note-edit-document">
                        <div
                          ref={editorSurfaceRef}
                          onFocusCapture={event => {
                            if (!event.currentTarget.contains(event.target)) return;
                            const node = event.target.closest<HTMLElement>('[data-note-cell-id]');
                            setFocusedCell(node?.dataset.noteCellId);
                          }}
                          onKeyDownCapture={event => {
                            if (!editor || event.nativeEvent.isComposing || event.key !== 'Enter') return;
                            const target = event.target instanceof HTMLElement ? event.target : null;
                            if (!target) return;
                            const insideNonEditableCard = Boolean(target.closest('[contenteditable="false"]'));
                            if (!insideNonEditableCard) return;
                            const isInsertAbove = (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey;
                            const isInsertBelow = event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey;
                            if (!isInsertAbove && !isInsertBelow) return;
                            const blockHost = target.closest<HTMLElement>('[data-note-cell-id], [data-block-id]');
                            const blockId = blockHost?.dataset.noteCellId || blockHost?.dataset.blockId;
                            if (!blockId) return;
                            if (insertRowRelativeToBlock(editor, isInsertAbove ? 'before' : 'after', blockId)) {
                              event.preventDefault();
                              event.stopPropagation();
                            }
                          }}
                          className="relative"
                          onMouseDownCapture={event => {
                            // ProseMirror treats clicks on nested button labels as clicks on the cell.
                            if (event.target instanceof Element && event.target.closest('.note-compute-header button')) {
                              event.stopPropagation();
                            }
                          }}
                          onDragStartCapture={event => {
                            // Bento tiles use their own drag handles to keep drops inside their layout.
                            if (editor?.view.dom.contains(event.target as Node)) event.preventDefault();
                          }}
                          onDragEnter={handleDragEnter}
                          onDragLeave={handleDragLeave}
                          onDragOver={handleDragOver}
                          onDrop={handleDrop}
                          onContextMenu={handleContextMenu}
                        >
                          <EditorContent editor={editor} />
                          {editor && (
                            <NoteRowInserter
                              editor={editor}
                              containerRef={editorSurfaceRef}
                              focusedBlockId={focusedCell}
                              disabled={isDragOver}
                            />
                          )}
                          {editor && <NoteLayoutFeedback />}
                          <EditorDropZone isDragOver={isDragOver} />

                          {editor && <>
                  {removeTabRequest && <Dialog open onOpenChange={open => { if (!open) setRemoveTabRequest(undefined); }}>
                    <DialogContent onCloseAutoFocus={event => {
                      event.preventDefault();
                      if (!editor.isDestroyed && !editor.view.hasFocus()) {
                        if (removeTabRequest.trigger?.isConnected) removeTabRequest.trigger.focus();
                        else editor.view.focus();
                      }
                    }}>
                      <DialogHeader>
                        <DialogTitle>{`Remove “${removeTabRequest.title}”?`}</DialogTitle>
                        <DialogDescription>Move its blocks below the group to keep them in the memo, or remove the tab and its blocks.</DialogDescription>
                      </DialogHeader>
                      <DialogFooter>
                        <Button variant="outline" onClick={() => setRemoveTabRequest(undefined)}>Cancel</Button>
                        <Button variant="outline" onClick={() => removeTab(true)}>Move blocks out</Button>
                        <Button variant="destructive" onClick={() => removeTab(false)}>Remove tab</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>}
                  {artifactRequest && (artifactRequest.kind === 'dashboard' ? <NoteDashboardDialog noteId={note.id} initial={artifactRequest.attrs} onClose={closeArtifact} onApply={attrs => insertArtifact([{ type: 'dashboardEmbed', attrs }])} />
                    : artifactRequest.kind === 'template' ? <NoteTemplateDialog onClose={closeArtifact} onInsert={insertArtifact} />
                    : <ArtifactInsertDialog noteId={note.id} request={artifactRequest} onClose={closeArtifact} onInsert={insertArtifact} />)}
                  {imageDialog && <NoteImageDialog noteId={localOnly ? undefined : note.id}
                    onClose={() => { takeInsertAnchor('image-url')?.release(); setImageDialog(false); }}
                    onSave={attrs => { insertNoteContent(editor, { type: 'image', attrs }, takeInsertAnchor('image-url')); setImageDialog(false); }} />}
                  {videoDialog && <NoteVideoDialog initial={videoDialog}
                    onClose={() => { takeInsertAnchor('video')?.release(); setVideoDialog(null); }}
                    onSave={attrs => {
                      if (videoDialog.blockId) {
                        const video = findNoteBlock(editor.state.doc, videoDialog.blockId);
                        if (!video) return toast.error('The original video was removed.');
                        editor.view.dispatch(editor.state.tr.setNodeMarkup(video.pos, undefined, { ...video.node.attrs, ...attrs }));
                      } else {
                        insertNoteContent(editor, { type: 'video', attrs }, takeInsertAnchor('video'));
                      }
                      setVideoDialog(null);
                    }} />}
                  {savedViewOpen && <NotesSavedViewDialog isOpen noteId={note.id}
                    onClose={() => { takeInsertAnchor('saved-view')?.release(); setSavedViewOpen(false); }}
                    onUploadCsv={() => {
                      const anchor = takeInsertAnchor('saved-view');
                      setSavedViewOpen(false);
                      if (!anchor) { openDatasetPicker(); return; }
                      takeInsertAnchor('dataset')?.release();
                      insertionAnchors.current.set('dataset', anchor);
                      setDatasetRequest({});
                    }}
                    onSelected={attrs => insertNoteContent(editor, { type: 'sqlCell', attrs }, takeInsertAnchor('saved-view'))} />}
                  <NoteMarkdownImportDialog
                    open={markdownDialogOpen}
                    initialFile={markdownInitialFile}
                    currentNoteTitle={note.title}
                    currentNoteIsEmpty={draftInfo.wordCount === 0 && (currentDraft?.content?.length ?? 0) <= 1}
                    allowNewPage={!localOnly}
                    onClose={() => {
                      takeInsertAnchor('markdown')?.release();
                      setMarkdownDialogOpen(false);
                      setMarkdownInitialFile(null);
                    }}
                    onImport={async ({ mode, title, doc }) => {
                      if (mode === 'new-page' && onCreateNoteFromMarkdown) {
                        await onCreateNoteFromMarkdown(title, doc, note.parentId ?? null);
                        return;
                      }
                      if (editor.isDestroyed) return;
                      if (mode === 'insert') {
                        if (insertNoteContent(editor, doc.content, takeInsertAnchor('markdown'))) toast.success('Inserted Markdown content into page');
                        return;
                      }
                      editor.commands.setContent(doc, { emitUpdate: true });
                      if (title && title !== note.title && onUpdateTitle) {
                        await onUpdateTitle(title);
                      }
                      toast.success(`Imported "${title}"`);
                    }}
                  />
                  {droppedFiles.length > 0 && !artifactRequest && !droppedDataset && !datasetRequest && !markdownDialogOpen && <Dialog open onOpenChange={open => { if (!open) clearDroppedFiles(); }}>
                    <DialogContent className="sm:max-w-lg max-h-[85dvh] flex flex-col gap-0 p-0 overflow-hidden bg-[var(--bg-100)] text-[var(--text-100)]" onCloseAutoFocus={event => event.preventDefault()}>
                      <DialogHeader className="px-6 pt-6 pb-4 border-b border-[var(--border-200)] text-left">
                        <DialogTitle className="flex items-center gap-2 text-base">
                          <Paperclip size={17} className="shrink-0 text-[var(--neon-color)]" aria-hidden="true" />
                          Dropped files
                        </DialogTitle>
                        <DialogDescription className="text-xs text-[var(--text-400)]">
                          Choose how to use each file in this memo.
                        </DialogDescription>
                      </DialogHeader>
                      <ul className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-2.5">
                        {droppedFiles.map((file, index) => {
                          const fmt = getFileFormatBadge(file.name);
                          return (
                            <li key={`${file.name}-${index}`} className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-200)] bg-[var(--bg-200)] px-3.5 py-2.5">
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-xs font-medium text-[var(--text-100)] [overflow-wrap:anywhere]">{file.name}</p>
                                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-400)]">
                                  {fmt && <span className="rounded border border-[var(--border-200)] bg-[var(--bg-100)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-300)]">{fmt}</span>}
                                  <span className="font-mono tabular-nums">{formatCompactFileSize(file.size)}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Button variant="secondary" size="sm" aria-label={`Use ${file.name}`} onClick={() => chooseDroppedFile(index, false)}>Use file</Button>
                                <Button variant="outline" size="sm" aria-label={`Attach ${file.name}`} onClick={() => chooseDroppedFile(index, true)}>Attach file</Button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                      <DialogFooter className="px-6 py-3.5 border-t border-[var(--border-200)] bg-[var(--bg-100)]">
                        <Button type="button" variant="ghost" onClick={clearDroppedFiles}>Cancel</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>}
                  {droppedDataset && (() => {
                    const droppedFormat = detectDatasetFormat(droppedDataset.name, droppedDataset.type);
                    const isReaderDelimited = droppedFormat === 'csv' || droppedFormat === 'tsv';
                    const droppedBadge = getFileFormatBadge(droppedDataset.name);
                    return <Dialog open onOpenChange={open => { if (!open) { takeInsertAnchor('dataset')?.release(); setDroppedDataset(null); } }}>
                      <DialogContent className="sm:max-w-lg max-h-[85dvh] flex flex-col gap-0 p-0 overflow-hidden bg-[var(--bg-100)] text-[var(--text-100)]" onCloseAutoFocus={event => event.preventDefault()}>
                        <DialogHeader className="px-6 pt-6 pb-4 border-b border-[var(--border-200)] text-left">
                          <DialogTitle className="flex items-center gap-2 text-base">
                            <FileSpreadsheet size={18} className="shrink-0 text-[var(--neon-color)]" aria-hidden="true" />
                            <span className="min-w-0 [overflow-wrap:anywhere]">Use {droppedDataset.name}</span>
                          </DialogTitle>
                          <DialogDescription className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-400)] pt-0.5">
                            {droppedBadge && (
                              <span className="rounded border border-[var(--border-200)] bg-[var(--bg-200)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--text-300)]">
                                {droppedBadge}
                              </span>
                            )}
                            <span className="font-mono tabular-nums">{formatCompactFileSize(droppedDataset.size)}</span>
                            <span>· Choose how to add this dataset to your memo.</span>
                          </DialogDescription>
                        </DialogHeader>
                        <div className="px-6 py-4 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-200)] bg-[var(--bg-200)] p-3.5">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-100)]">
                                <Database size={13} className="shrink-0 text-[var(--neon-color)]" aria-hidden="true" />
                                <span>Analyze in Memolab</span>
                              </div>
                              <p className="text-xs text-[var(--text-400)] leading-relaxed">
                                Load into browser DuckDB for SQL queries, Python cells, and charts.
                              </p>
                            </div>
                            <Button
                              className="shrink-0"
                              onClick={() => {
                                setDatasetRequest({ file: droppedDataset });
                                setDroppedDataset(null);
                              }}
                            >
                              Import for analysis
                            </Button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-200)] bg-[var(--bg-100)] p-3.5">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-100)]">
                                <Paperclip size={13} className="shrink-0 text-[var(--text-300)]" aria-hidden="true" />
                                <span>{isReaderDelimited ? 'Reader preview & download' : 'File attachment'}</span>
                              </div>
                              <p className="text-xs text-[var(--text-400)] leading-relaxed">
                                {isReaderDelimited
                                  ? 'Embed a sample table card and optionally allow readers to download the original.'
                                  : 'Attach the original file directly as a downloadable block in this memo.'}
                              </p>
                            </div>
                            <Button
                              variant="outline"
                              className="shrink-0"
                              onClick={() => {
                                takeInsertAnchor('artifact')?.release();
                                const anchor = takeInsertAnchor('dataset');
                                if (anchor) insertionAnchors.current.set('artifact', anchor);
                                setArtifactRequest({ kind: isReaderDelimited ? 'dataset' : 'artifact', file: droppedDataset });
                                setDroppedDataset(null);
                              }}
                            >
                              {isReaderDelimited ? 'Attach for readers' : 'Attach file'}
                            </Button>
                          </div>
                        </div>
                        <DialogFooter className="px-6 py-3.5 border-t border-[var(--border-200)] bg-[var(--bg-100)]">
                          <Button type="button" variant="ghost" onClick={() => { takeInsertAnchor('dataset')?.release(); setDroppedDataset(null); }}>
                            Cancel
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>;
                  })()}

                  {linkPopover.active && !linkDialog.open && (
                    <LinkPopover
                      editor={editor}
                      href={linkPopover.href}
                      rect={linkPopover.rect}
                      isNoteLink={linkPopover.isNoteLink}
                      noteId={linkPopover.noteId}
                      noteTitle={linkPopover.noteTitle || editor.getAttributes('noteLink').noteTitle}
                      onClose={handleLinkPopoverClose}
                      onNavigateNote={handleNavigateNote}
                      onEditLink={openLinkDialog}
                    />
                  )}

                  {linkDialog.open && (
                    <LinkDialog
                      editor={editor}
                      initialHref={linkDialog.href}
                      initialNoteId={linkDialog.noteId}
                      allowPageLinks={!localOnly}
                      rect={linkDialog.rect}
                      onClose={handleLinkDialogClose}
                    />
                  )}

                  {imagePopover.active && (
                    <ImagePopover
                      editor={editor}
                      noteId={note.id}
                      state={imagePopover}
                      onClose={handleImagePopoverClose}
                    />
                  )}

                  {tableMenu.open && !linkDialog.open && (
                    <TableContextMenu
                      editor={editor}
                      state={tableMenu}
                      onClose={closeTableMenu}
                    />
                  )}
                </>}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="note-workspace-footer"><NoteKernelBar /></div>
            </section>
          </div>
          <NoteKernelDrawer onOpenDatasetPicker={openDatasetPicker} />
        </div>
      </NoteRuntimeProvider>
    </NoteBiProvider>
  );
};
