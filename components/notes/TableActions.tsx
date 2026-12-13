import React from 'react';
import {
  ArrowUpToLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Rows3,
  Columns3,
  Combine,
  SplitSquareHorizontal,
  Heading1,
  Trash2,
} from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { cn } from '@/lib/utils';

interface TableActionsProps {
  editor: Editor;
  /** compact = icon-only (floating bar); full = labeled rows */
  variant?: 'compact' | 'full';
  onDeleteTable?: () => void;
}

/**
 * Shared table row/column/cell actions.
 * Used in the floating selection toolbar and the right-click table menu.
 */
export const TableActions: React.FC<TableActionsProps> = ({
  editor,
  variant = 'compact',
  onDeleteTable,
}) => {
  const run = (fn: () => void) => {
    fn();
  };

  if (variant === 'full') {
    return null; // full menu lives in TableContextMenu
  }

  const btnClass = 'note-toolbar-button btn btn-ghost btn-square btn-xs h-7 w-7 text-base-content/75';
  const dangerClass = 'note-toolbar-button btn btn-ghost btn-square btn-xs h-7 w-7 text-error hover:bg-error/10';
  const keepSelection = (event: React.MouseEvent) => event.preventDefault();

  return (
    <>
      <span aria-hidden="true" className="note-toolbar-divider" />
      <span
        className="px-1.5 text-ui-meta font-semibold uppercase tracking-wider text-base-content/65"
        title="Table"
      >
        Table
      </span>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().addRowBefore().run())} title="Insert row above" aria-label="Insert row above">
        <ArrowUpToLine size={14} />
      </button>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().addRowAfter().run())} title="Insert row below" aria-label="Insert row below">
        <ArrowDownToLine size={14} />
      </button>
      <button type="button" className={dangerClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().deleteRow().run())} title="Delete row" aria-label="Delete row">
        <Rows3 size={14} />
      </button>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().addColumnBefore().run())} title="Insert column left" aria-label="Insert column left">
        <ArrowLeftToLine size={14} />
      </button>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().addColumnAfter().run())} title="Insert column right" aria-label="Insert column right">
        <ArrowRightToLine size={14} />
      </button>
      <button type="button" className={dangerClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().deleteColumn().run())} title="Delete column" aria-label="Delete column">
        <Columns3 size={14} />
      </button>
      <button
        type="button"
        className={cn(
          'note-toolbar-button btn btn-square btn-xs h-7 w-7',
          editor.isActive('tableHeader') ? 'btn-soft btn-primary' : 'btn-ghost text-base-content/75',
        )}
        onMouseDown={keepSelection}
        onClick={() => run(() => editor.chain().focus().toggleHeaderRow().run())}
        title="Toggle header row"
        aria-label="Toggle header row"
        aria-pressed={editor.isActive('tableHeader')}
      >
        <Heading1 size={14} />
      </button>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().mergeCells().run())} title="Merge cells" aria-label="Merge cells">
        <Combine size={14} />
      </button>
      <button type="button" className={btnClass} onMouseDown={keepSelection} onClick={() => run(() => editor.chain().focus().splitCell().run())} title="Split cell" aria-label="Split cell">
        <SplitSquareHorizontal size={14} />
      </button>
      <button
        type="button"
        className={dangerClass}
        onMouseDown={keepSelection}
        onClick={() => {
          editor.chain().focus().deleteTable().run();
          onDeleteTable?.();
        }}
        title="Delete table"
        aria-label="Delete table"
      >
        <Trash2 size={14} />
      </button>
    </>
  );
};
