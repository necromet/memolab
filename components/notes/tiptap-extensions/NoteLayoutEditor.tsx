import React, { useState } from 'react';
import { Extension } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';
import { PopoverClose } from '@radix-ui/react-popover';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Ellipsis,
  GripVertical,
  Ungroup,
} from 'lucide-react';
import { NotePopover } from '@memolab/ui/note-controls';
import {
  isNoteLayoutPreset,
  noteLayoutLabel,
  noteLayoutSlotLabel,
  type NoteLayoutPreset,
} from '../../../lib/notes/noteLayouts';
import {
  containerTargetsInNote,
  flowContainerAt,
  moveNoteBlocksOrLayout,
  reorderNoteLayoutSlot,
  ungroupNoteLayout,
} from './noteLayoutCommands';
import { NoteLayoutNode, NoteLayoutSlotNode } from './NoteLayoutSchema';
import { startNotePointerDrag } from './useNotePointerDrag';

function NoteLayoutView({ editor, node, getPos }: NodeViewProps) {
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const preset: NoteLayoutPreset = isNoteLayoutPreset(node.attrs.preset) ? node.attrs.preset : 'columns-2';
  const layoutId = String(node.attrs.blockId || '');
  const label = noteLayoutLabel(preset);

  const pos = typeof getPos === 'function' ? getPos() : undefined;
  const doc = editor.state.doc;
  const $before = typeof pos === 'number' && pos >= 0 && pos <= doc.content.size ? doc.resolve(pos) : undefined;
  const parentContainer = $before ? flowContainerAt($before) : undefined;
  const myIndex = $before ? $before.index() : 0;
  const siblingCount = parentContainer ? parentContainer.node.childCount : 1;
  const canMoveEarlier = myIndex > 0;
  const canMoveLater = myIndex < siblingCount - 1;
  const targets = moveMenuOpen ? containerTargetsInNote(doc, 'layout', parentContainer) : [];

  const moveRelative = (delta: -1 | 1) => {
    if (!parentContainer || !layoutId) return;
    const targetIndex = delta < 0 ? myIndex - 1 : myIndex + 2;
    moveNoteBlocksOrLayout(editor, {
      blockIds: [layoutId],
      destKind: parentContainer.kind,
      destContainerId: parentContainer.id,
      destChildIndex: targetIndex,
      restoreFocusSelector: `[data-note-layout-grip="${CSS.escape(layoutId)}"]`,
    });
  };

  return (
    <NodeViewWrapper
      className="note-layout"
      data-note-layout=""
      data-note-layout-id={layoutId}
      data-block-id={layoutId}
      data-layout-preset={preset}
    >
      <div className="note-layout-chrome" contentEditable={false}>
        <span className="note-layout-badge">{label}</span>
        <NotePopover
          label={`${label} layout actions`}
          align="start"
          className="note-layout-popover"
          trigger={
            <button
              type="button"
              className="note-control note-layout-grip"
              data-note-layout-grip={layoutId}
              aria-label={`${label} layout actions`}
            >
              <Ellipsis size={14} aria-hidden="true" />
              <span>Layout</span>
            </button>
          }
        >
          <div className="note-layout-menu-list">
            <PopoverClose asChild>
              <button type="button" className="note-control" disabled={!canMoveEarlier} onClick={() => moveRelative(-1)}>
                <ArrowUp size={14} aria-hidden="true" />
                Move earlier
              </button>
            </PopoverClose>
            <PopoverClose asChild>
              <button type="button" className="note-control" disabled={!canMoveLater} onClick={() => moveRelative(1)}>
                <ArrowDown size={14} aria-hidden="true" />
                Move later
              </button>
            </PopoverClose>
            <button
              type="button"
              className="note-control note-layout-submenu-toggle"
              aria-expanded={moveMenuOpen}
              onClick={() => setMoveMenuOpen(open => !open)}
            >
              <ChevronRight size={14} className={moveMenuOpen ? 'rotate-90 transition-transform' : 'transition-transform'} aria-hidden="true" />
              Move to…
            </button>
            {moveMenuOpen && (
              <div className="note-layout-move-targets">
                {targets.map(target => (
                  <PopoverClose asChild key={target.id}>
                    <button
                      type="button"
                      className="note-control"
                      disabled={target.current}
                      onClick={() => {
                        setMoveMenuOpen(false);
                        moveNoteBlocksOrLayout(editor, {
                          blockIds: [layoutId],
                          destKind: target.containerKind,
                          destContainerId: target.containerId,
                          destChildIndex: target.childIndex,
                          restoreFocusSelector: `[data-note-layout-grip="${CSS.escape(layoutId)}"]`,
                        });
                      }}
                    >
                      {target.label}
                    </button>
                  </PopoverClose>
                ))}
              </div>
            )}
            <PopoverClose asChild>
              <button
                type="button"
                className="note-control"
                onClick={() => ungroupNoteLayout(editor, layoutId)}
              >
                <Ungroup size={14} aria-hidden="true" />
                Ungroup layout
              </button>
            </PopoverClose>
          </div>
        </NotePopover>
      </div>
      <NodeViewContent className="note-layout-grid" />
    </NodeViewWrapper>
  );
}

function NoteLayoutSlotView({ editor, node, getPos }: NodeViewProps) {
  const slotId = String(node.attrs.blockId || '');
  const pos = typeof getPos === 'function' ? getPos() : undefined;
  const doc = editor.state.doc;
  const $before = typeof pos === 'number' && pos >= 0 && pos <= doc.content.size ? doc.resolve(pos) : undefined;
  const parentLayout = $before?.parent.type.name === 'noteLayout' ? $before.parent : undefined;
  const layoutId = String(parentLayout?.attrs?.blockId || '');
  const preset: NoteLayoutPreset = isNoteLayoutPreset(parentLayout?.attrs?.preset) ? parentLayout!.attrs.preset : 'columns-2';
  const slotIndex = $before ? $before.index() : 0;
  const slotCount = parentLayout ? parentLayout.childCount : 2;
  const slotLabel = noteLayoutSlotLabel(preset, slotIndex);
  const canDrag = preset === 'bento' && Boolean(layoutId);

  return (
    <NodeViewWrapper
      className="note-layout-slot"
      data-note-layout-slot=""
      data-note-slot-id={slotId}
      data-block-id={slotId}
    >
      <div className="note-layout-slot-chrome" contentEditable={false}>
        <span className="note-layout-slot-label">{slotLabel}</span>
        <NotePopover
          label={`${slotLabel} actions`}
          align="end"
          className="note-layout-popover"
          trigger={
            <button
              type="button"
              className="note-control note-slot-grip"
              data-note-slot-grip={slotId}
              data-note-drag-handle={canDrag ? '' : undefined}
              aria-label={`${slotLabel} actions`}
              title={canDrag ? 'Drag to reorder this tile, or click for tile actions' : `${slotLabel} actions`}
              onPointerDown={canDrag ? event => {
                startNotePointerDrag(
                  event,
                  editor,
                  { layoutId, slotId, label: slotLabel },
                );
              } : undefined}
            >
              {canDrag ? <GripVertical size={13} aria-hidden="true" /> : <Ellipsis size={13} aria-hidden="true" />}
            </button>
          }
        >
          <div className="note-layout-menu-list">
            <PopoverClose asChild>
              <button
                type="button"
                className="note-control"
                disabled={!layoutId || slotIndex <= 0}
                onClick={() => reorderNoteLayoutSlot(editor, layoutId, slotIndex, 'earlier')}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Move earlier
              </button>
            </PopoverClose>
            <PopoverClose asChild>
              <button
                type="button"
                className="note-control"
                disabled={!layoutId || slotIndex >= slotCount - 1}
                onClick={() => reorderNoteLayoutSlot(editor, layoutId, slotIndex, 'later')}
              >
                <ArrowRight size={14} aria-hidden="true" />
                Move later
              </button>
            </PopoverClose>
          </div>
        </NotePopover>
      </div>
      <NodeViewContent className="note-layout-slot-content" />
    </NodeViewWrapper>
  );
}

export const EditableNoteLayout = NoteLayoutNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(NoteLayoutView);
  },
});

export const EditableNoteLayoutSlot = NoteLayoutSlotNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(NoteLayoutSlotView, { trackNodeViewPosition: true });
  },
});

export const noteLayoutBehaviorKey = new PluginKey('noteLayoutBehavior');

export const NoteLayoutBehavior = Extension.create({
  name: 'noteLayoutBehavior',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: noteLayoutBehaviorKey,
        props: {
          handleKeyDown(view, event) {
            if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
            const { selection } = view.state;
            if (selection instanceof NodeSelection && selection.node.type.name === 'noteLayout') {
              return ungroupNoteLayout(editor, String(selection.node.attrs.blockId || ''));
            }
            return false;
          },
        },
      }),
    ];
  },
});
