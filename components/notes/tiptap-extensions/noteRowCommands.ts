import type { Editor } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { isNoteToggleTitle } from '@memolab/ui/note-document-data';
import { findNoteBlock } from '../../../lib/native-agent/noteAssistant';
import { announceNoteMove, childStartPos, flowContainerAt } from './noteLayoutCommands';
import { noteTabsKey } from './noteTabCommands';
import { noteToggleViewKey, toggleTitleAt } from './noteToggleCommands';

/**
 * Non-prose block cards, embeds, and containers ("modals") where placing a
 * caret between adjacent siblings or at container edges is otherwise difficult.
 */
export const STRUCTURED_BLOCK_TYPES = new Set([
  'sqlCell',
  'pythonCell',
  'datasetCard',
  'noteFilter',
  'artifact',
  'importedResult',
  'dashboardEmbed',
  'video',
  'noteLayout',
  'noteTabs',
  'toggle',
  'table',
  'callout',
  'codeBlock',
  'image',
  'horizontalRule',
]);

const FLOW_CONTAINER_TYPES = new Set([
  'doc',
  'noteTabPanel',
  'noteLayoutSlot',
  'toggle',
  'callout',
]);

export interface NoteRowSeam {
  id: string;
  pos: number;
  kind: 'between' | 'before-first' | 'after-last';
  containerKind: 'doc' | 'noteTabPanel' | 'noteLayoutSlot' | 'toggle';
  containerId: string;
  prevBlockPos?: number;
  nextBlockPos?: number;
  prevBlockId?: string;
  nextBlockId?: string;
  label: string;
}

function newBlockId(): string {
  return `block_${crypto.randomUUID()}`;
}

export function isStructuredBlockNode(node: ProseMirrorNode | null | undefined): boolean {
  return Boolean(node && STRUCTURED_BLOCK_TYPES.has(node.type.name));
}

export function isToggleNodeExpanded(state: EditorState, toggleNode: ProseMirrorNode): boolean {
  const id = String(toggleNode.attrs.blockId || '');
  const override = id ? noteToggleViewKey.getState(state)?.get(id) : undefined;
  return override ?? toggleNode.attrs.open !== false;
}

/**
 * True when Backspace on a following empty paragraph should delete the row
 * without moving the caret inside `node` (atoms, isolating layout/tab containers,
 * collapsed toggles, or toggles whose last body child is opaque).
 */
export function isOpaqueBackwardBlock(state: EditorState, node: ProseMirrorNode): boolean {
  if (node.isAtom) return true;
  if (node.type.name === 'noteLayout' || node.type.name === 'noteTabs') return true;
  if (node.type.name === 'toggle') {
    if (!isToggleNodeExpanded(state, node)) return true;
    return node.lastChild ? isOpaqueBackwardBlock(state, node.lastChild) : true;
  }
  return false;
}

function isOpaqueForwardBlock(state: EditorState, node: ProseMirrorNode): boolean {
  if (node.isAtom) return true;
  if (node.type.name === 'noteLayout' || node.type.name === 'noteTabs') return true;
  if (node.type.name === 'toggle') {
    if (!isToggleNodeExpanded(state, node)) return true;
    return node.firstChild ? isOpaqueForwardBlock(state, node.firstChild) : true;
  }
  return false;
}

function isCellEmpty(cell: ProseMirrorNode): boolean {
  if (cell.textContent.trim().length > 0) return false;
  let hasLeafContent = false;
  cell.descendants(child => {
    if (child.isAtom && !child.isText) {
      hasLeafContent = true;
      return false;
    }
    return true;
  });
  return !hasLeafContent;
}

/**
 * Removes an entirely empty table row when Backspace is pressed at the start
 * of its first cell, provided the table retains at least one row and no vertical
 * cell merges span into or out of the row.
 */
export function removeEmptyTableRowBackward(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;

  const $pos = selection.$from;
  if ($pos.parentOffset !== 0) return false;

  let cellDepth = -1;
  let rowDepth = -1;
  let tableDepth = -1;
  for (let d = $pos.depth; d > 0; d--) {
    const name = $pos.node(d).type.name;
    if (cellDepth === -1 && (name === 'tableCell' || name === 'tableHeader')) {
      cellDepth = d;
    } else if (rowDepth === -1 && name === 'tableRow') {
      rowDepth = d;
    } else if (tableDepth === -1 && name === 'table') {
      tableDepth = d;
      break;
    }
  }
  if (cellDepth === -1 || rowDepth === -1 || tableDepth === -1) return false;

  // Must be at the start of the first child of the first cell in the row.
  if ($pos.index(cellDepth) !== 0 || $pos.index(rowDepth) !== 0) return false;

  const table = $pos.node(tableDepth);
  const rowIndex = $pos.index(tableDepth);
  const row = $pos.node(rowDepth);
  if (table.childCount <= 1) return false;

  // Every cell in the row must be empty and not vertically merged.
  for (let i = 0; i < row.childCount; i++) {
    const cell = row.child(i);
    if (Number(cell.attrs.rowspan || 1) > 1) return false;
    if (!isCellEmpty(cell)) return false;
  }

  // Guard against earlier rows with rowspan reaching into this row.
  for (let r = 0; r < rowIndex; r++) {
    const priorRow = table.child(r);
    for (let c = 0; c < priorRow.childCount; c++) {
      const rowspan = Number(priorRow.child(c).attrs.rowspan || 1);
      if (rowspan > 1 && r + rowspan > rowIndex) return false;
    }
  }

  if (!dispatch) return true;

  const rowStart = $pos.before(rowDepth);
  const rowEnd = $pos.after(rowDepth);
  const tr = state.tr.delete(rowStart, rowEnd);
  const targetPos = Math.max(0, Math.min(rowStart, tr.doc.content.size));
  const landing = rowIndex > 0
    ? Selection.near(tr.doc.resolve(targetPos), -1)
    : Selection.near(tr.doc.resolve(targetPos), 1);
  tr.setSelection(landing).scrollIntoView();
  dispatch(tr);
  return true;
}

/**
 * Checks whether Backspace on an empty paragraph inside a titled toggle should
 * be allowed to delete that paragraph (true only when additional body blocks
 * remain so the card never loses its body).
 */
export function canDeleteEmptyToggleBodyRow($pos: ResolvedPos): boolean {
  if ($pos.parent.type.name !== 'paragraph' || $pos.parent.content.size !== 0) return false;
  if ($pos.depth < 2) return false;
  const parent = $pos.node($pos.depth - 1);
  if (parent.type.name !== 'toggle') return false;
  const hasTitle = isNoteToggleTitle(parent.firstChild?.type.name);
  const firstBodyIndex = hasTitle ? 1 : 0;
  const index = $pos.index($pos.depth - 1);
  if (hasTitle && index === 0) return false;
  return parent.childCount - firstBodyIndex > 1;
}

function isValidGapCursor($pos: ResolvedPos): boolean {
  // prosemirror-gapcursor defines static GapCursor.valid($pos) at runtime but omits it from .d.ts.
  const validFn = (GapCursor as unknown as { valid?: (pos: ResolvedPos) => boolean }).valid;
  return typeof validFn === 'function' ? validFn($pos) : false;
}

function selectSafeGapOrText(
  tr: Transaction,
  pos: number,
  bias: 1 | -1,
  preferGapCursor: boolean,
): Selection {
  const safePos = Math.max(0, Math.min(pos, tr.doc.content.size));
  const $pos = tr.doc.resolve(safePos);
  if (preferGapCursor && isValidGapCursor($pos)) {
    return new GapCursor($pos);
  }
  return Selection.near($pos, bias);
}

/**
 * Removes an empty paragraph row on Backspace in every Memolab case where
 * ProseMirror's default `joinBackward` either fails, jumps into hidden/inert
 * containers, or gets immediately undone by StarterKit's `TrailingNode`.
 */
export function removeEmptyRowBackward(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  if (removeEmptyTableRowBackward(state, dispatch)) return true;

  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;

  const $cursor = selection.$from;
  if ($cursor.parentOffset !== 0) return false;
  if ($cursor.parent.type.name !== 'paragraph' || $cursor.parent.content.size !== 0) return false;
  if (toggleTitleAt($cursor)) return false;

  const parentDepth = $cursor.depth - 1;
  if (parentDepth < 0) return false;
  const parent = $cursor.node(parentDepth);
  if (!FLOW_CONTAINER_TYPES.has(parent.type.name)) return false;

  const firstDeletableIndex =
    parent.type.name === 'toggle' && isNoteToggleTitle(parent.firstChild?.type.name) ? 1 : 0;
  const flowCount = parent.childCount - firstDeletableIndex;
  if (flowCount <= 1) return false;

  const childIndex = $cursor.index(parentDepth);
  if (childIndex < firstDeletableIndex) return false;

  const isFirstInFlow = childIndex === firstDeletableIndex;
  const isLastInDoc = parent.type.name === 'doc' && childIndex === parent.childCount - 1;
  const prevNode = !isFirstInFlow ? parent.child(childIndex - 1) : null;
  const nextNode = childIndex + 1 < parent.childCount ? parent.child(childIndex + 1) : null;

  const prevIsOpaque = Boolean(prevNode && isOpaqueBackwardBlock(state, prevNode));
  const isTrailingAfterNonParagraph = Boolean(
    isLastInDoc && prevNode && prevNode.type.name !== 'paragraph',
  );

  if (!isFirstInFlow && !prevIsOpaque && !isTrailingAfterNonParagraph) {
    return false;
  }

  if (!dispatch) return true;

  const blockStart = $cursor.before($cursor.depth);
  const blockEnd = $cursor.after($cursor.depth);
  const tr = state.tr.delete(blockStart, blockEnd).setMeta('skipTrailingNode', true);

  let landing: Selection;
  if (isFirstInFlow) {
    const nextIsOpaque = Boolean(nextNode && isOpaqueForwardBlock(state, nextNode));
    landing = selectSafeGapOrText(tr, blockStart, 1, nextIsOpaque);
  } else if (prevIsOpaque) {
    const $seam = tr.doc.resolve(Math.min(blockStart, tr.doc.content.size));
    if (isValidGapCursor($seam)) {
      landing = new GapCursor($seam);
    } else if (nextNode && !isOpaqueForwardBlock(state, nextNode)) {
      landing = Selection.near($seam, 1);
    } else {
      landing = Selection.near($seam, -1);
    }
  } else {
    // Trailing empty paragraph after a non-paragraph block that has an editable tail
    // (heading, codeBlock, table, list, callout, expanded toggle with text tail).
    landing = Selection.near(tr.doc.resolve(Math.min(blockStart, tr.doc.content.size)), -1);
  }

  tr.setSelection(landing).scrollIntoView();
  dispatch(tr);
  return true;
}

/**
 * Inserts a fresh empty paragraph row at an exact ProseMirror block boundary
 * position inside any flow container (`doc`, `noteTabPanel`, `noteLayoutSlot`, `toggle`).
 */
export function insertRowAtPos(
  state: EditorState,
  pos: number,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) return false;
  if (pos < 0 || pos > state.doc.content.size) return false;

  const $pos = state.doc.resolve(pos);
  if ($pos.parent.inlineContent) return false;

  const parent = $pos.parent;
  const index = $pos.index();

  // Never insert above the title child of a titled expandable card.
  if (parent.type.name === 'toggle' && index === 0 && isNoteToggleTitle(parent.firstChild?.type.name)) {
    return false;
  }

  if (!parent.canReplaceWith(index, index, paragraphType)) return false;

  if (!dispatch) return true;

  const paragraph = paragraphType.create({ blockId: newBlockId() });
  const tr = state.tr.insert(pos, paragraph);
  tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView();
  dispatch(closeHistory(tr));
  return true;
}

export function insertRowAt(
  editor: Editor,
  pos: number,
  options?: { announce?: boolean },
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const ok = insertRowAtPos(editor.state, pos, tr => {
    editor.view.dispatch(tr);
  });
  if (!ok) return false;
  editor.view.focus();
  if (options?.announce !== false) {
    announceNoteMove('Inserted row.');
  }
  return true;
}

/**
 * Inserts a new paragraph row above or below the current selection (or explicit blockId
 * when focus is inside an embedded card/editor widget).
 */
export function insertRowRelativeToBlock(
  editor: Editor,
  side: 'before' | 'after',
  blockId?: string,
): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const { doc, selection } = editor.state;

  if (!blockId && selection instanceof GapCursor) {
    return insertRowAt(editor, selection.head);
  }

  let targetPos: number | undefined;
  let targetSize: number | undefined;

  if (blockId) {
    const hit = findNoteBlock(doc, blockId);
    if (hit) {
      targetPos = hit.pos;
      targetSize = hit.node.nodeSize;
    }
  } else if (selection instanceof NodeSelection) {
    targetPos = selection.from;
    targetSize = selection.node.nodeSize;
  } else {
    const $from = selection.$from;
    const container = flowContainerAt($from, true);
    const containerDepth = container.kind === 'doc' ? 0 : doc.resolve(container.contentStart).depth;
    if ($from.depth > containerDepth) {
      const idx = $from.index(containerDepth);
      const child = container.node.maybeChild(idx);
      if (child) {
        // Inside a toggle title, inserting "before" targets the toggle card itself;
        // inserting "after" targets the start of its body.
        if (
          container.kind === 'toggle' &&
          idx === 0 &&
          isNoteToggleTitle(container.node.firstChild?.type.name)
        ) {
          targetPos = side === 'before' ? container.nodePos : childStartPos(container, 1);
          targetSize = side === 'before' ? container.node.nodeSize : 0;
        } else {
          targetPos = childStartPos(container, idx);
          targetSize = child.nodeSize;
        }
      }
    }
  }

  if (targetPos === undefined || targetSize === undefined) return false;
  const insertPos = side === 'before' ? targetPos : targetPos + targetSize;
  return insertRowAt(editor, insertPos);
}

/**
 * Collects every visible flow seam where inserting a row is otherwise hard:
 * between two adjacent structured blocks ("modals"), before a leading structured
 * block, or after a trailing structured block.
 */
export function collectInsertableSeams(state: EditorState): NoteRowSeam[] {
  const seams: NoteRowSeam[] = [];
  const activeTabs = noteTabsKey.getState(state);

  const scanContainer = (
    container: ProseMirrorNode,
    contentStart: number,
    containerKind: NoteRowSeam['containerKind'],
    containerId: string,
  ) => {
    const firstBodyIndex =
      containerKind === 'toggle' && isNoteToggleTitle(container.firstChild?.type.name) ? 1 : 0;

    let prevChild: ProseMirrorNode | null = null;
    let prevPos = 0;

    container.forEach((child, offset, index) => {
      const childPos = contentStart + offset;
      const childEnd = childPos + child.nodeSize;
      const childId = String(child.attrs?.blockId || '');
      const childStructured = isStructuredBlockNode(child);

      if (index >= firstBodyIndex) {
        if (index === firstBodyIndex && childStructured) {
          seams.push({
            id: `${containerId}:before:${childPos}`,
            pos: childPos,
            kind: 'before-first',
            containerKind,
            containerId,
            nextBlockPos: childPos,
            nextBlockId: childId || undefined,
            label: 'Insert row above',
          });
        }

        if (prevChild && isStructuredBlockNode(prevChild) && childStructured) {
          seams.push({
            id: `${containerId}:between:${childPos}`,
            pos: childPos,
            kind: 'between',
            containerKind,
            containerId,
            prevBlockPos: prevPos,
            nextBlockPos: childPos,
            prevBlockId: String(prevChild.attrs?.blockId || '') || undefined,
            nextBlockId: childId || undefined,
            label: 'Insert row between blocks',
          });
        }

        if (index === container.childCount - 1 && childStructured) {
          seams.push({
            id: `${containerId}:after:${childEnd}`,
            pos: childEnd,
            kind: 'after-last',
            containerKind,
            containerId,
            prevBlockPos: childPos,
            prevBlockId: childId || undefined,
            label: 'Insert row below',
          });
        }

        prevChild = child;
        prevPos = childPos;
      }

      // Recurse into visible nested containers.
      if (child.type.name === 'noteTabs') {
        const groupId = childId;
        const activePanelId = groupId ? activeTabs?.get(groupId) : undefined;
        let matched = false;
        child.forEach((panel, panelOffset, panelIndex) => {
          if (panel.type.name !== 'noteTabPanel') return;
          const panelId = String(panel.attrs?.blockId || '');
          const isActive = activePanelId ? panelId === activePanelId : panelIndex === 0;
          if (!isActive || matched) return;
          matched = true;
          scanContainer(panel, childPos + 1 + panelOffset + 1, 'noteTabPanel', panelId || `tab_${childPos}`);
        });
      } else if (child.type.name === 'noteLayout') {
        child.forEach((slot, slotOffset, slotIndex) => {
          if (slot.type.name !== 'noteLayoutSlot') return;
          const slotId = String(slot.attrs?.blockId || '') || `slot_${childPos}_${slotIndex}`;
          scanContainer(slot, childPos + 1 + slotOffset + 1, 'noteLayoutSlot', slotId);
        });
      } else if (child.type.name === 'toggle' && isToggleNodeExpanded(state, child)) {
        scanContainer(child, childPos + 1, 'toggle', childId || `toggle_${childPos}`);
      }
    });
  };

  scanContainer(state.doc, 0, 'doc', 'doc');
  return seams;
}
