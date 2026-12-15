import { NodeSelection } from '@tiptap/pm/state';
import { findNoteBlock } from '../../lib/native-agent/noteAssistant';
import { groupsInNote, moveNoteBlocks, tabAt } from './tiptap-extensions/noteTabCommands';
import { canCreateNoteLayouts, canInsertNoteLayout, insertNoteLayout, selectionContiguousBlockIds } from './tiptap-extensions/noteLayoutCommands';
import { canInsertToggle, canWrapInToggle, insertToggle, wrapInToggle } from './tiptap-extensions/noteToggleCommands';
import { toast } from 'sonner';
import type { InsertKind } from './tiptap-extensions/ArtifactNodes';
import { NotePopover } from '@memolab/ui/note-controls';
import { IconButton } from '../ui/button';
import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import {
  Bold, Italic, Underline, Strikethrough, Code, Highlighter, Link2, FileText, Database,
  List, ListOrdered, AlignLeft, AlignCenter, AlignRight, AlignJustify,
  ArrowRightToLine, Play, CheckSquare, Code2, Quote, Minus, Image as ImageIcon, Table as TableIcon,
  Undo2, Redo2, RemoveFormatting, Plus, Keyboard, Slash, Save, Gauge, Filter,
  FileSpreadsheet, BarChart3, MoreHorizontal, Download, Upload, PanelTop, Columns2, Columns3, LayoutGrid, ChevronRight,
  Paperclip, BookOpen, Presentation,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { TableActions } from './TableActions';
import { NoteHeadingMenu, NoteFontFamilyMenu, NoteFontSizeMenu, NoteAlignmentMenu } from './NoteFormatMenus';

interface NoteInsertMenuProps {
  editor: Editor;
  localOnly?: boolean;
  onImageUpload?: (file: File) => void;
  onImagePickerOpen?: () => void;
  onImagePickerCancel?: () => void;
  onOpenPageLink?: () => void;
  onInsertTable?: () => void;
  onArtifactInsert?: (kind: InsertKind) => void;
  onSavedViewInsert?: () => void;
  onCsvImport?: () => void;
  onMarkdownImport?: () => void;
}

const ToolbarButton: React.FC<{
  onClick: () => void;
  isActive?: boolean;
  disabled?: boolean;
  title: string;
  children: React.ReactNode;
}> = ({ onClick, isActive, disabled, title, children }) => (
  <IconButton
    type="button"
    onMouseDown={event => event.preventDefault()}
    onClick={onClick}
    disabled={disabled}
    title={title}
    aria-label={title}
    aria-pressed={isActive}
    className="note-toolbar-button h-7 w-7"
  >
    {children}
  </IconButton>
);

const Divider: React.FC = () => (
  <span aria-hidden="true" className="note-toolbar-divider" />
);

export function NoteToolbar({
  editor,
  onOpenLinkDialog,
  focusedBlockId,
}: {
  editor: Editor | null;
  onOpenLinkDialog: () => void;
  focusedBlockId?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(960);
  const savedSelectionRef = useRef<{ from: number; to: number } | null>(null);
  const overflowAppliedRef = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) setContainerWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [editor]);

  if (!editor) return null;

  const isTable = editor.isActive('table');
  const reservedWidth = isTable ? 118 : 0;
  const available = Math.max(0, containerWidth - reservedWidth);

  // Progressive visibility tiers so the toolbar ALWAYS fits on 1 row with zero horizontal scrollbar.
  const showAlignAndClear = available >= 620;
  const showLists = available >= 530;
  const showExtraInline = available >= 435;
  const showHistory = available >= 340;
  const showFontMenus = available >= 255;
  const hasOverflow = !showAlignAndClear || !showLists || !showExtraInline || !showHistory || !showFontMenus;

  const runWithSavedSelection = (apply: (chain: ReturnType<Editor['chain']>) => void) => {
    overflowAppliedRef.current = true;
    const chain = editor.chain().focus();
    const saved = savedSelectionRef.current;
    if (saved && saved.to > saved.from && saved.to <= editor.state.doc.content.size) {
      chain.setTextSelection(saved);
    }
    apply(chain);
    chain.run();
  };

  return (
    <div ref={containerRef} className="note-format-tools" role="group" aria-label="Memo formatting">
      {showHistory && (
        <>
          <ToolbarButton
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 size={14} />
          </ToolbarButton>
          <Divider />
        </>
      )}

      <NoteHeadingMenu editor={editor} />
      {showFontMenus && (
        <>
          <NoteFontFamilyMenu editor={editor} />
          <NoteFontSizeMenu editor={editor} />
        </>
      )}
      <Divider />

      {/* Core inline formatting */}
      <ToolbarButton
        onClick={() => editor.chain().focus().toggleBold().run()}
        isActive={editor.isActive('bold')}
        title="Bold (Ctrl+B)"
      >
        <Bold size={14} />
      </ToolbarButton>
      <ToolbarButton
        onClick={() => editor.chain().focus().toggleItalic().run()}
        isActive={editor.isActive('italic')}
        title="Italic (Ctrl+I)"
      >
        <Italic size={14} />
      </ToolbarButton>
      {showFontMenus && (
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          isActive={editor.isActive('underline')}
          title="Underline (Ctrl+U)"
        >
          <Underline size={14} />
        </ToolbarButton>
      )}
      {showExtraInline && (
        <>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleStrike().run()}
            isActive={editor.isActive('strike')}
            title="Strikethrough (Ctrl+Shift+X)"
          >
            <Strikethrough size={14} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleCode().run()}
            isActive={editor.isActive('code')}
            title="Inline Code (Ctrl+E)"
          >
            <Code size={14} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleHighlight().run()}
            isActive={editor.isActive('highlight')}
            title="Highlight"
          >
            <Highlighter size={14} />
          </ToolbarButton>
        </>
      )}
      <ToolbarButton
        onClick={onOpenLinkDialog}
        isActive={editor.isActive('link') || editor.isActive('noteLink')}
        title="Web link (Ctrl+K)"
      >
        <Link2 size={14} />
      </ToolbarButton>

      {showLists && (
        <>
          <Divider />
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            isActive={editor.isActive('bulletList')}
            title="Bullet List"
          >
            <List size={14} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            isActive={editor.isActive('orderedList')}
            title="Numbered List"
          >
            <ListOrdered size={14} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            isActive={editor.isActive('taskList')}
            title="Task List"
          >
            <CheckSquare size={14} />
          </ToolbarButton>
        </>
      )}

      {showAlignAndClear && (
        <>
          <Divider />
          <NoteAlignmentMenu editor={editor} />
          <ToolbarButton
            onClick={() => editor.chain().focus().clearNodes().unsetAllMarks().run()}
            title="Clear Formatting"
          >
            <RemoveFormatting size={14} />
          </ToolbarButton>
        </>
      )}

      {isTable && <TableActions editor={editor} variant="compact" />}

      {groupsInNote(editor.state.doc).length > 0 && <MoveToTabMenu editor={editor} focusedBlockId={focusedBlockId} />}

      {hasOverflow && (
        <DropdownMenu
          modal={false}
          onOpenChange={open => {
            if (open) {
              overflowAppliedRef.current = false;
              const { from, to } = editor.state.selection;
              savedSelectionRef.current = { from, to };
            }
          }}
        >
          <DropdownMenuTrigger asChild>
            <IconButton
              type="button"
              onMouseDown={event => event.preventDefault()}
              title="More formatting"
              aria-label="More formatting"
              className="note-toolbar-button h-7 w-7"
            >
              <MoreHorizontal size={14} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            collisionPadding={12}
            className="notes-format-menu w-52"
            onCloseAutoFocus={event => {
              if (overflowAppliedRef.current) event.preventDefault();
            }}
          >
            {!showHistory && (
              <>
                <DropdownMenuItem
                  className="notes-format-item"
                  disabled={!editor.can().undo()}
                  onSelect={() => runWithSavedSelection(c => c.undo())}
                >
                  <Undo2 size={14} /><span>Undo</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  disabled={!editor.can().redo()}
                  onSelect={() => runWithSavedSelection(c => c.redo())}
                >
                  <Redo2 size={14} /><span>Redo</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}

            {(!showFontMenus || !showExtraInline) && (
              <>
                <DropdownMenuLabel className="text-ui-meta uppercase tracking-wider text-base-content/65">Text</DropdownMenuLabel>
                {!showFontMenus && (
                  <DropdownMenuItem
                    className="notes-format-item"
                    data-active={editor.isActive('underline')}
                    onSelect={() => runWithSavedSelection(c => c.toggleUnderline())}
                  >
                    <Underline size={14} /><span>Underline</span>
                  </DropdownMenuItem>
                )}
                {!showExtraInline && (
                  <>
                    <DropdownMenuItem
                      className="notes-format-item"
                      data-active={editor.isActive('strike')}
                      onSelect={() => runWithSavedSelection(c => c.toggleStrike())}
                    >
                      <Strikethrough size={14} /><span>Strikethrough</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="notes-format-item"
                      data-active={editor.isActive('code')}
                      onSelect={() => runWithSavedSelection(c => c.toggleCode())}
                    >
                      <Code size={14} /><span>Inline code</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="notes-format-item"
                      data-active={editor.isActive('highlight')}
                      onSelect={() => runWithSavedSelection(c => c.toggleHighlight())}
                    >
                      <Highlighter size={14} /><span>Highlight</span>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
              </>
            )}

            {!showLists && (
              <>
                <DropdownMenuLabel className="text-ui-meta uppercase tracking-wider text-base-content/65">Lists</DropdownMenuLabel>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive('bulletList')}
                  onSelect={() => runWithSavedSelection(c => c.toggleBulletList())}
                >
                  <List size={14} /><span>Bullet list</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive('orderedList')}
                  onSelect={() => runWithSavedSelection(c => c.toggleOrderedList())}
                >
                  <ListOrdered size={14} /><span>Numbered list</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive('taskList')}
                  onSelect={() => runWithSavedSelection(c => c.toggleTaskList())}
                >
                  <CheckSquare size={14} /><span>Task list</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}

            {!showAlignAndClear && (
              <>
                <DropdownMenuLabel className="text-ui-meta uppercase tracking-wider text-base-content/65">Alignment</DropdownMenuLabel>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive({ textAlign: 'left' })}
                  onSelect={() => runWithSavedSelection(c => c.setTextAlign('left'))}
                >
                  <AlignLeft size={14} /><span>Align left</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive({ textAlign: 'center' })}
                  onSelect={() => runWithSavedSelection(c => c.setTextAlign('center'))}
                >
                  <AlignCenter size={14} /><span>Align center</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive({ textAlign: 'right' })}
                  onSelect={() => runWithSavedSelection(c => c.setTextAlign('right'))}
                >
                  <AlignRight size={14} /><span>Align right</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="notes-format-item"
                  data-active={editor.isActive({ textAlign: 'justify' })}
                  onSelect={() => runWithSavedSelection(c => c.setTextAlign('justify'))}
                >
                  <AlignJustify size={14} /><span>Justify</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="notes-format-item"
                  onSelect={() => runWithSavedSelection(c => c.clearNodes().unsetAllMarks())}
                >
                  <RemoveFormatting size={14} /><span>Clear formatting</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function MoveToTabMenu({ editor, focusedBlockId }: { editor: Editor; focusedBlockId?: string }) {
  const moved = useRef(false);
  const getSelection = () => {
    const { doc, selection } = editor.state;
    const focused = selection.empty && focusedBlockId && findNoteBlock(doc, focusedBlockId);
    return focused ? NodeSelection.create(doc, focused.pos) : selection;
  };
  const groups = groupsInNote(editor.state.doc);
  const activePanel = tabAt(getSelection().$from)?.node.attrs.blockId;
  const performMove = (destination: Parameters<typeof moveNoteBlocks>[1]) => {
    const error = moveNoteBlocks(editor, destination, getSelection());
    if (error) toast.error(error);
    else moved.current = true;
  };
  return <DropdownMenu modal={false} onOpenChange={open => { if (open) moved.current = false; }}>
    <DropdownMenuTrigger asChild>
      <IconButton type="button" onMouseDown={event => event.preventDefault()}
        aria-label="Move to tab" title="Move to tab" className="note-toolbar-button h-7 w-7">
        <ArrowRightToLine size={14} />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (moved.current) event.preventDefault(); }}>
      {activePanel && <>
        <DropdownMenuItem onSelect={() => performMove('memo')}><FileText aria-hidden="true" /> Main document</DropdownMenuItem>
        <DropdownMenuSeparator />
      </>}
      {groups.map((group, index) => <React.Fragment key={group.node.attrs.blockId}>
        {index > 0 && <DropdownMenuSeparator />}
        <DropdownMenuLabel>Tab group {index + 1}</DropdownMenuLabel>
        {group.panels.map(({ node }) => <DropdownMenuItem key={node.attrs.blockId} disabled={node.attrs.blockId === activePanel}
          onSelect={() => performMove({ groupId: group.node.attrs.blockId, panelId: node.attrs.blockId })}>
          <PanelTop aria-hidden="true" /> <span className="truncate">{node.attrs.title}</span>
        </DropdownMenuItem>)}
      </React.Fragment>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function NoteInsertMenu({
  editor,
  localOnly = false,
  onImageUpload,
  onImagePickerOpen,
  onImagePickerCancel,
  onOpenPageLink,
  onInsertTable,
  onArtifactInsert,
  onSavedViewInsert,
  onCsvImport,
  onMarkdownImport,
}: NoteInsertMenuProps) {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const insertSelected = useRef(false);
  useEffect(() => {
    const input = imageInputRef.current;
    if (!onImagePickerCancel) return;
    input?.addEventListener('cancel', onImagePickerCancel);
    return () => input?.removeEventListener('cancel', onImagePickerCancel);
  }, [onImagePickerCancel]);
  const canInsertLayout = canInsertNoteLayout(editor);
  const { doc, selection } = editor.state;
  const selectedBlockIds = selection.empty ? [] : selectionContiguousBlockIds(doc, selection.from, selection.to);
  const insertGroups = [[
    { label: 'Expandable card', Icon: ChevronRight, disabled: !canInsertToggle(editor), run: () => insertToggle(editor) },
    ...(canWrapInToggle(editor, selectedBlockIds) ? [
      { label: 'Wrap in expandable card', Icon: ChevronRight, run: () => wrapInToggle(editor, selectedBlockIds) },
    ] : []),
    ...(canCreateNoteLayouts ? [
      { label: '2 columns', Icon: Columns2, disabled: !canInsertLayout, run: () => insertNoteLayout(editor, 'columns-2') },
      { label: '3 columns', Icon: Columns3, disabled: !canInsertLayout, run: () => insertNoteLayout(editor, 'columns-3') },
      { label: 'Bento layout', Icon: LayoutGrid, disabled: !canInsertLayout, run: () => insertNoteLayout(editor, 'bento') },
    ] : []),
  ], [
    ...(onMarkdownImport ? [{ label: 'Import Markdown (.md)', Icon: Upload, run: onMarkdownImport }] : []),
    ...(onOpenPageLink ? [{ label: 'Insert page link', Icon: FileText, run: onOpenPageLink }] : []),
    { label: 'Code block', Icon: Code2, run: () => editor.chain().focus().toggleCodeBlock().run() },
    { label: 'Quote', Icon: Quote, run: () => editor.chain().focus().toggleBlockquote().run() },
    { label: 'Divider', Icon: Minus, run: () => editor.chain().focus().setHorizontalRule().run() },
    { label: 'Insert Table', Icon: TableIcon, run: onInsertTable, disabled: editor.isActive('table') },
  ], [
    ...(onSavedViewInsert ? [{ label: 'Saved database view', Icon: Database, run: onSavedViewInsert }] : []),
    ...(onCsvImport ? [{ label: 'Import Dataset (CSV / Parquet / Excel)', Icon: FileSpreadsheet, run: onCsvImport }] : []),
    { label: 'SQL Cell (DuckDB)', Icon: Database, run: () => (editor.chain().focus() as any).insertSqlCell?.({ sourceKind: 'local-duckdb', connectionId: 'local-duckdb', connectionName: 'DuckDB (Local WASM)' }).run() },
    { label: 'Linked Visualization', Icon: BarChart3, run: () => (editor.chain().focus() as any).insertSqlCell?.({ sourceKind: 'note-query', viewMode: 'chart', sql: '', connectionId: '', connectionName: '' }).run() },
    { label: 'KPI / Big Value', Icon: Gauge, run: () => (editor.chain().focus() as any).insertKpiCell?.().run() },
    { label: 'Page Filter', Icon: Filter, run: () => (editor.chain().focus() as any).insertNoteFilter?.().run() },
  ], [
    ...(!localOnly ? [{ label: 'Insert Image', Icon: ImageIcon, run: () => { onImagePickerOpen?.(); imageInputRef.current?.click(); } }] : []),
    { label: 'Insert image by URL', Icon: Link2, run: () => window.dispatchEvent(new CustomEvent('memolab:notes_insert_image_url')) },
    { label: 'Insert Video', Icon: Play, run: () => window.dispatchEvent(new CustomEvent('memolab:notes_insert_video')) },
  ]];
  const artifacts = [
    ['dataset', 'Dataset (CSV/TSV)', FileSpreadsheet],
    ['notebook', 'Notebook results', BookOpen],
    ['artifact', 'Attach file', Paperclip],
    ['result', 'Saved result', Save],
    ['dashboard', 'Dashboard', Presentation],
    ['template', 'Page & project templates', LayoutGrid],
  ] as const;

  function selectInsert(run: (() => void) | undefined) {
    if (run) {
      insertSelected.current = true;
      run();
    }
  }

  return <>
    <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={event => {
      const file = event.currentTarget.files?.[0];
      if (file) onImageUpload?.(file);
      event.currentTarget.value = '';
    }} />
    <DropdownMenu modal={false} onOpenChange={open => { if (open) insertSelected.current = false; }}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="note-control note-header-button" aria-label="Insert" title="Insert">
          <Plus size={15} /><span className="note-header-button-label">Insert</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Insert" className="notes-format-menu w-72"
        onCloseAutoFocus={event => { if (insertSelected.current) event.preventDefault(); }}>
        {insertGroups.map((group, index) => (
          <React.Fragment key={group[0].label}>
            {index > 0 && <DropdownMenuSeparator />}
            {group.map(({ label, Icon, run, disabled }) => (
              <DropdownMenuItem key={label} disabled={disabled} onSelect={() => selectInsert(run)}>
                <Icon aria-hidden="true" /> {label}
              </DropdownMenuItem>
            ))}
          </React.Fragment>
        ))}
        {onArtifactInsert && <DropdownMenuSeparator />}
        {onArtifactInsert && artifacts.map(([kind, label, Icon]) => (
          <DropdownMenuItem key={kind} onSelect={() => selectInsert(() => onArtifactInsert(kind))}>
            <Icon aria-hidden="true" /> {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}

export function NotePageActionsMenu({
  onImportMarkdown,
  onImportPortfolioDraft,
  onExportMarkdown,
  showOutline,
  onToggleOutline,
  hasHeadings,
}: {
  onImportMarkdown: () => void;
  onImportPortfolioDraft?: (trigger: HTMLButtonElement | null) => void;
  onExportMarkdown: () => void;
  showOutline: boolean;
  onToggleOutline: (next: boolean) => void;
  hasHeadings: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton
          ref={trigger}
          type="button"
          aria-label="Page actions"
          title="Import, export & page options"
          className="note-header-button"
        >
          <MoreHorizontal size={15} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} collisionPadding={12} className="notes-format-menu w-56">
        <DropdownMenuLabel>Import and export</DropdownMenuLabel>
        <DropdownMenuItem className="notes-format-item" onSelect={onImportMarkdown}>
          <Upload size={14} /><span>Import Markdown (.md)…</span>
        </DropdownMenuItem>
        {onImportPortfolioDraft && <DropdownMenuItem className="notes-format-item" onSelect={() => onImportPortfolioDraft(trigger.current)}>
          <Upload size={14} /><span>Import portfolio draft…</span>
        </DropdownMenuItem>}
        <DropdownMenuItem className="notes-format-item" onSelect={onExportMarkdown}>
          <Download size={14} /><span>Export as Markdown (.md)</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={showOutline}
          onCheckedChange={checked => onToggleOutline(Boolean(checked))}
          className="pl-[2.125rem] [&>span:first-child]:left-2.5 [&>span:first-child]:size-4"
        >
          <span>Show page outline{!hasHeadings ? ' (no headings)' : ''}</span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NoteWritingShortcuts() {
  return (
    <NotePopover label="Writing shortcuts" className="notes-header-popover" trigger={<IconButton aria-label="Writing shortcuts" title="Writing shortcuts" className="note-header-button"><Keyboard size={14} /></IconButton>}>
      <div className="notes-shortcuts">
        <span><Slash size={14} />Insert a block<kbd className="kbd kbd-xs">/</kbd></span>
        <span><Link2 size={14} />Link a page<kbd className="kbd kbd-xs">[[</kbd></span>
        <span><Link2 size={14} />Add a link<kbd className="kbd kbd-xs">Ctrl / ⌘ K</kbd></span>
        <span><Save size={14} />Save now<kbd className="kbd kbd-xs">Ctrl / ⌘ S</kbd></span>
        <span><Code2 size={14} />Run a code cell<kbd className="kbd kbd-xs">Ctrl / ⌘ ↵</kbd></span>
        <span><Plus size={14} />Insert row above<kbd className="kbd kbd-xs">Ctrl / ⌘ ⇧ ↵</kbd></span>
        <span><Plus size={14} />Insert row below<kbd className="kbd kbd-xs">Alt ↵</kbd></span>
      </div>
      <p className="note-option-hint">Code blocks have language and line-wrap controls in their header.</p>
    </NotePopover>
  );
}
