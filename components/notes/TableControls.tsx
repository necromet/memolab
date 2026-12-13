import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Table as TableIcon,
  Trash2,
  Rows3,
  Columns3,
  ArrowDownToLine,
  ArrowUpToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Combine,
  SplitSquareHorizontal,
  Heading1,
} from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { cn } from '@/lib/utils';

export interface TableMenuState {
  open: boolean;
  x: number;
  y: number;
}

interface TableContextMenuProps {
  editor: Editor;
  state: TableMenuState;
  onClose: () => void;
}

const MenuItem: React.FC<{
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
  icon: React.ReactNode;
  label: string;
  hint?: string;
}> = ({ onClick, danger, active, icon, label, hint }) => (
  <button
    type="button"
    onClick={onClick}
    className={cn(
      'w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-field text-left transition-colors cursor-pointer',
      danger
        ? 'text-error hover:bg-error/10'
        : active
          ? 'bg-primary/15 text-primary'
          : 'text-base-content/85 hover:bg-base-300/70',
    )}
  >
    <span
      className={cn(
        'w-5 h-5 flex items-center justify-center shrink-0',
        danger ? 'text-error' : active ? 'text-primary' : 'text-base-content/70',
      )}
    >
      {icon}
    </span>
    <span className="flex-1 text-xs font-medium">{label}</span>
    {hint && (
      <span className="text-ui-meta text-base-content/65">
        {hint}
      </span>
    )}
  </button>
);

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="px-2.5 pt-2 pb-1 text-ui-meta font-semibold uppercase tracking-wider text-base-content/65">
    {children}
  </div>
);

const Sep = () => <div className="my-1 mx-2 border-t border-base-300" />;

/**
 * Right-click context menu for table cells.
 * Opens only when the user right-clicks a cell (driven by NoteEditor).
 */
export const TableContextMenu: React.FC<TableContextMenuProps> = ({ editor, state, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!state.open) {
      setPos(null);
      return;
    }
    const width = 240;
    const estHeight = 360;
    let left = state.x;
    let top = state.y;
    if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
    if (top + estHeight > window.innerHeight - 12) top = Math.max(12, state.y - estHeight);
    if (left < 12) left = 12;
    if (top < 12) top = 12;
    setPos({ top, left });
  }, [state]);

  useEffect(() => {
    if (!state.open) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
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

    // Use rAF so the opening contextmenu click doesn't immediately close it
    const raf = requestAnimationFrame(() => {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKey, true);
    });

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [state.open, onClose]);

  if (!state.open || !pos) return null;

  /** Run a table command; keep menu open for follow-up edits unless destroy. */
  const run = (fn: () => void, opts?: { close?: boolean }) => {
    fn();
    if (opts?.close) onClose();
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="Table actions"
      className="tiptap-popover table-context-menu rounded-box border border-base-300 bg-base-200 text-base-content shadow-xl p-1"
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        width: 240,
        zIndex: 'var(--memolab-layer-menu)',
        overflow: 'hidden',
      }}
    >
      <div className="flex items-center gap-1.5 px-2.5 py-1.5">
        <TableIcon size={12} className="text-primary" />
        <span className="text-ui-meta font-semibold uppercase tracking-wider text-base-content/65">
          Table
        </span>
      </div>
      <Sep />

      <SectionLabel>Rows</SectionLabel>
      <MenuItem
        icon={<ArrowUpToLine size={13} />}
        label="Insert row above"
        onClick={() => run(() => editor.chain().focus().addRowBefore().run())}
      />
      <MenuItem
        icon={<ArrowDownToLine size={13} />}
        label="Insert row below"
        onClick={() => run(() => editor.chain().focus().addRowAfter().run())}
      />
      <MenuItem
        icon={<Rows3 size={13} />}
        label="Delete row"
        danger
        onClick={() => run(() => editor.chain().focus().deleteRow().run())}
      />

      <Sep />
      <SectionLabel>Columns</SectionLabel>
      <MenuItem
        icon={<ArrowLeftToLine size={13} />}
        label="Insert column left"
        onClick={() => run(() => editor.chain().focus().addColumnBefore().run())}
      />
      <MenuItem
        icon={<ArrowRightToLine size={13} />}
        label="Insert column right"
        onClick={() => run(() => editor.chain().focus().addColumnAfter().run())}
      />
      <MenuItem
        icon={<Columns3 size={13} />}
        label="Delete column"
        danger
        onClick={() => run(() => editor.chain().focus().deleteColumn().run())}
      />

      <Sep />
      <SectionLabel>Cell</SectionLabel>
      <MenuItem
        icon={<Heading1 size={13} />}
        label="Toggle header row"
        active={editor.isActive('tableHeader')}
        onClick={() => run(() => editor.chain().focus().toggleHeaderRow().run())}
      />
      <MenuItem
        icon={<Combine size={13} />}
        label="Merge cells"
        hint="select range"
        onClick={() => run(() => editor.chain().focus().mergeCells().run())}
      />
      <MenuItem
        icon={<SplitSquareHorizontal size={13} />}
        label="Split cell"
        onClick={() => run(() => editor.chain().focus().splitCell().run())}
      />

      <Sep />
      <MenuItem
        icon={<Trash2 size={13} />}
        label="Delete table"
        danger
        onClick={() =>
          run(() => editor.chain().focus().deleteTable().run(), { close: true })
        }
      />
    </div>,
    document.body
  );
};

/** Compact insert helper used from toolbar / slash when not already in a table. */
export function insertTable(editor: Editor, rows = 3, cols = 3, withHeaderRow = true) {
  editor
    .chain()
    .focus()
    .insertTable({ rows, cols, withHeaderRow })
    .run();
}

/** True when the event target is inside a table cell in the editor. */
export function isTableEvent(target: EventTarget | null, editorDom: HTMLElement): boolean {
  if (!(target instanceof Node)) return false;
  if (!editorDom.contains(target)) return false;
  const el = target instanceof Element ? target : target.parentElement;
  return Boolean(el?.closest('td, th, table'));
}
