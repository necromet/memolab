import type { Editor, Range } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { isNoteToggleTitle } from '@memolab/ui/note-document-data';
import { findNoteBlock } from '../../../lib/native-agent/noteAssistant';
import {
  NOTE_LAYOUT_PRESET_SLOTS,
  isNoteLayoutPreset,
  noteLayoutLabel,
  noteLayoutSlotLabel,
  type NoteLayoutPreset,
} from '../../../lib/notes/noteLayouts';
import { groupsInNote, revealEditorTab, tabAt } from './noteTabCommands';

export const canCreateNoteLayouts = import.meta.env === undefined || import.meta.env.VITE_MEMOLAB_LAYOUTS_ENABLED !== 'false';
export const NOTE_MOVE_ANNOUNCE_EVENT = 'memolab:note_move_announce';

export interface NoteFlowContainer {
  kind: 'doc' | 'noteTabPanel' | 'noteLayoutSlot' | 'toggle';
  node: ProseMirrorNode;
  nodePos: number;
  contentStart: number;
  contentEnd: number;
  id: string;
  tabPanelId?: string;
  tabTitle?: string;
  layoutId?: string;
  layoutPreset?: NoteLayoutPreset;
  slotIndex?: number;
}

export interface NoteLayoutEntry {
  node: ProseMirrorNode;
  pos: number;
  index: number;
  preset: NoteLayoutPreset;
  tabPanelId?: string;
  tabTitle?: string;
  slots: Array<{ node: ProseMirrorNode; pos: number; index: number }>;
}

export interface NoteMoveTarget {
  id: string;
  label: string;
  detail?: string;
  containerKind: NoteFlowContainer['kind'];
  containerId: string;
  childIndex: number;
  tabPanelId?: string;
  current?: boolean;
}

function newBlockId() {
  return `block_${crypto.randomUUID()}`;
}

export function announceNoteMove(message: string) {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(new CustomEvent(NOTE_MOVE_ANNOUNCE_EVENT, { detail: { message } }));
}

export function layoutSlotAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'noteLayoutSlot') {
      return { node, pos: $pos.before(depth), depth, index: $pos.index(depth - 1) };
    }
  }
  return undefined;
}

export function layoutAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'noteLayout') {
      return { node, pos: $pos.before(depth), depth, index: $pos.index(depth - 1) };
    }
  }
  return undefined;
}

export function layoutsInNote(doc: ProseMirrorNode): NoteLayoutEntry[] {
  const layouts: NoteLayoutEntry[] = [];
  const collect = (parent: ProseMirrorNode, baseContentPos: number, tabPanelId?: string, tabTitle?: string) => {
    parent.forEach((child, offset, index) => {
      const pos = baseContentPos + offset;
      if (child.type.name === 'noteLayout') {
        const preset: NoteLayoutPreset = isNoteLayoutPreset(child.attrs.preset) ? child.attrs.preset : 'columns-2';
        const slots: NoteLayoutEntry['slots'] = [];
        child.forEach((slot, slotOffset, slotIndex) => {
          slots.push({ node: slot, pos: pos + 1 + slotOffset, index: slotIndex });
        });
        layouts.push({ node: child, pos, index, preset, tabPanelId, tabTitle, slots });
        return;
      }
      if (child.type.name === 'noteTabs') {
        child.forEach((panel, panelOffset) => {
          if (panel.type.name === 'noteTabPanel') {
            collect(panel, pos + 1 + panelOffset + 1, String(panel.attrs.blockId || ''), String(panel.attrs.title || 'Tab'));
          }
        });
      }
    });
  };
  collect(doc, 0);
  return layouts;
}

export function flowContainerAt($pos: ResolvedPos, includeCards = false): NoteFlowContainer {
  const doc = $pos.doc;
  const tab = tabAt($pos);
  const slot = layoutSlotAt($pos);
  if (includeCards) {
    for (let depth = $pos.depth; depth > Math.max(tab?.depth ?? 0, slot?.depth ?? 0); depth--) {
      const node = $pos.node(depth);
      if (node.type.name !== 'toggle') continue;
      if ($pos.depth > depth && $pos.index(depth) === 0 && isNoteToggleTitle(node.firstChild?.type.name)) continue;
      return {
        kind: 'toggle', node, nodePos: $pos.before(depth), contentStart: $pos.start(depth),
        contentEnd: $pos.end(depth), id: node.attrs.blockId, tabPanelId: tab?.node.attrs.blockId,
      };
    }
  }
  if (slot) {
    const layout = layoutAt($pos);
    const preset: NoteLayoutPreset = layout && isNoteLayoutPreset(layout.node.attrs.preset) ? layout.node.attrs.preset : 'columns-2';
    return {
      kind: 'noteLayoutSlot',
      node: slot.node,
      nodePos: slot.pos,
      contentStart: slot.pos + 1,
      contentEnd: slot.pos + slot.node.nodeSize - 1,
      id: String(slot.node.attrs.blockId || ''),
      tabPanelId: tab ? String(tab.node.attrs.blockId || '') : undefined,
      tabTitle: tab ? String(tab.node.attrs.title || 'Tab') : undefined,
      layoutId: layout ? String(layout.node.attrs.blockId || '') : undefined,
      layoutPreset: preset,
      slotIndex: slot.index,
    };
  }
  if (tab) {
    return {
      kind: 'noteTabPanel',
      node: tab.node,
      nodePos: tab.pos,
      contentStart: tab.pos + 1,
      contentEnd: tab.pos + tab.node.nodeSize - 1,
      id: String(tab.node.attrs.blockId || ''),
      tabPanelId: String(tab.node.attrs.blockId || ''),
      tabTitle: String(tab.node.attrs.title || 'Tab'),
    };
  }
  return {
    kind: 'doc',
    node: doc,
    nodePos: -1,
    contentStart: 0,
    contentEnd: doc.content.size,
    id: 'doc',
  };
}

export function findFlowContainer(doc: ProseMirrorNode, kind: NoteFlowContainer['kind'], containerId: string): NoteFlowContainer | undefined {
  if (kind === 'doc') {
    return { kind: 'doc', node: doc, nodePos: -1, contentStart: 0, contentEnd: doc.content.size, id: 'doc' };
  }
  const hit = findNoteBlock(doc, containerId);
  if (!hit || hit.node.type.name !== kind) return undefined;
  return flowContainerAt(doc.resolve(hit.pos + 1), kind === 'toggle');
}

export function childStartPos(container: NoteFlowContainer, childIndex: number): number {
  let pos = container.contentStart;
  const clamped = Math.max(0, Math.min(childIndex, container.node.childCount));
  for (let i = 0; i < clamped; i++) {
    pos += container.node.child(i).nodeSize;
  }
  return pos;
}

export function isEmptyPlaceholderSlot(container: NoteFlowContainer): boolean {
  if (container.kind !== 'noteLayoutSlot' || container.node.childCount !== 1) return false;
  const first = container.node.firstChild;
  return Boolean(first && first.type.name === 'paragraph' && first.content.size === 0);
}

export function canInsertNoteLayout(editor: Editor, fromPos?: number, strictParagraph = false): boolean {
  if (!canCreateNoteLayouts) return false;
  const pos = fromPos ?? editor.state.selection.from;
  const $pos = editor.state.doc.resolve(Math.max(0, Math.min(pos, editor.state.doc.content.size)));
  if (layoutSlotAt($pos) || flowContainerAt($pos, true).kind === 'toggle') return false;
  if (!strictParagraph) return true;
  const container = flowContainerAt($pos);
  const directDepth = container.kind === 'doc' ? 1 : tabAt($pos)!.depth + 1;
  return $pos.depth === directDepth && $pos.parent.type.name === 'paragraph';
}

export function createNoteLayoutNode(editor: Editor, preset: NoteLayoutPreset): ProseMirrorNode | null {
  const schema = editor.state.schema;
  const layoutType = schema.nodes.noteLayout;
  const slotType = schema.nodes.noteLayoutSlot;
  const paragraphType = schema.nodes.paragraph;
  if (!layoutType || !slotType || !paragraphType) return null;
  const slotCount = NOTE_LAYOUT_PRESET_SLOTS[preset];
  const slots = Array.from({ length: slotCount }, () =>
    slotType.create({ blockId: newBlockId() }, paragraphType.create({ blockId: newBlockId() })),
  );
  return layoutType.create({ blockId: newBlockId(), preset }, slots);
}

export function insertNoteLayout(editor: Editor, preset: NoteLayoutPreset, range?: Range): boolean {
  if (!canCreateNoteLayouts) return false;
  const from = range?.from ?? editor.state.selection.from;
  if (!canInsertNoteLayout(editor, from, Boolean(range))) return false;
  const layoutNode = createNoteLayoutNode(editor, preset);
  if (!layoutNode) return false;

  const { doc } = editor.state;
  const $pos = doc.resolve(from);
  const container = flowContainerAt($pos);
  const directDepth = container.kind === 'doc' ? 1 : (tabAt($pos)?.depth ?? 0) + 1;
  if (directDepth < 1 || $pos.depth < directDepth) {
    // Selection is at container boundary (e.g. NodeSelection on empty doc); insert after selection.
  }

  let insertPos = container.contentEnd;
  let replaceFrom = insertPos;
  let replaceTo = insertPos;

  if (range) {
    const paragraphPos = $pos.before(directDepth);
    const paragraphNode = $pos.node(directDepth);
    const remainingText = paragraphNode.textBetween(0, Math.max(0, range.from - paragraphPos - 1)) +
      paragraphNode.textBetween(Math.min(paragraphNode.content.size, range.to - paragraphPos - 1), paragraphNode.content.size);
    if (!remainingText.trim()) {
      replaceFrom = paragraphPos;
      replaceTo = paragraphPos + paragraphNode.nodeSize;
    } else {
      const tr = editor.state.tr.delete(range.from, range.to);
      const afterPara = tr.mapping.map(paragraphPos + paragraphNode.nodeSize);
      tr.insert(afterPara, layoutNode);
      const caretPos = Math.min(afterPara + 3, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos))).scrollIntoView();
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.view.dispatch(closeHistory(tr));
      editor.view.focus();
      announceNoteMove(`Inserted ${noteLayoutLabel(preset)} layout.`);
      return true;
    }
  } else if ($pos.depth >= directDepth) {
    const ancestorPos = $pos.before(directDepth);
    const ancestorNode = $pos.node(directDepth);
    const isEmptyPara = ancestorNode.type.name === 'paragraph' && ancestorNode.content.size === 0;
    if (isEmptyPara) {
      replaceFrom = ancestorPos;
      replaceTo = ancestorPos + ancestorNode.nodeSize;
    } else {
      replaceFrom = ancestorPos + ancestorNode.nodeSize;
      replaceTo = replaceFrom;
    }
  }

  const tr = editor.state.tr.replaceWith(replaceFrom, replaceTo, layoutNode);
  const firstCaretPos = Math.min(replaceFrom + 3, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(firstCaretPos))).scrollIntoView();
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.dispatch(closeHistory(tr));
  editor.view.focus();
  announceNoteMove(`Inserted ${noteLayoutLabel(preset)} layout.`);
  return true;
}

function focusRestoredElement(editor: Editor, selector: string | null, fallbackPos?: number) {
  if (typeof window === 'undefined') return;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      if (selector) {
        const el = editor.view.dom.closest('.relative')?.querySelector<HTMLElement>(selector)
          ?? document.querySelector<HTMLElement>(selector);
        if (el) {
          el.scrollIntoView({ block: 'nearest' });
          el.focus({ preventScroll: true });
          return;
        }
      }
      if (typeof fallbackPos === 'number' && !editor.isDestroyed) {
        const safePos = Math.max(0, Math.min(fallbackPos, editor.state.doc.content.size));
        const tr = editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(safePos))).scrollIntoView();
        editor.view.dispatch(tr);
        editor.view.focus();
      }
    });
  });
}

export function reorderNoteLayoutSlot(
  editor: Editor,
  layoutId: string,
  slotIndex: number,
  target: 'earlier' | 'later' | number,
  restoreFocusSelector?: string | null,
): boolean {
  const hit = findNoteBlock(editor.state.doc, layoutId);
  if (!hit || hit.node.type.name !== 'noteLayout') return false;
  const count = hit.node.childCount;
  const targetIndex = target === 'earlier' ? slotIndex - 1 : target === 'later' ? slotIndex + 1 : target;
  if (slotIndex < 0 || slotIndex >= count || targetIndex < 0 || targetIndex >= count || slotIndex === targetIndex) {
    return false;
  }
  const slots: ProseMirrorNode[] = [];
  for (let i = 0; i < count; i++) slots.push(hit.node.child(i));
  const [moved] = slots.splice(slotIndex, 1);
  slots.splice(targetIndex, 0, moved);

  const tr = editor.state.tr.replaceWith(hit.pos + 1, hit.pos + hit.node.nodeSize - 1, slots).scrollIntoView();
  editor.view.dispatch(closeHistory(tr));

  const preset: NoteLayoutPreset = isNoteLayoutPreset(hit.node.attrs.preset) ? hit.node.attrs.preset : 'columns-2';
  announceNoteMove(`Moved slot ${slotIndex + 1} to position ${targetIndex + 1} in ${noteLayoutLabel(preset)}.`);
  const slotId = String(moved.attrs.blockId || '');
  focusRestoredElement(editor, restoreFocusSelector ?? (slotId ? `[data-note-slot-grip="${CSS.escape(slotId)}"]` : null));
  return true;
}

export function ungroupNoteLayout(editor: Editor, layoutId: string): boolean {
  const { doc } = editor.state;
  const hit = findNoteBlock(doc, layoutId);
  if (!hit || hit.node.type.name !== 'noteLayout') return false;

  const container = flowContainerAt(doc.resolve(hit.pos + 1));
  const lifted: ProseMirrorNode[] = [];
  hit.node.forEach(slot => {
    slot.forEach(block => {
      lifted.push(block);
    });
  });
  if (lifted.length === 0) {
    const paragraph = editor.state.schema.nodes.paragraph?.create({ blockId: newBlockId() });
    if (paragraph) lifted.push(paragraph);
  }
  const invalid = lifted.some(node => !container.node.type.validContent(Fragment.from(node)));
  if (invalid) return false;

  const tr = editor.state.tr.replaceWith(hit.pos, hit.pos + hit.node.nodeSize, Fragment.fromArray(lifted));
  const caretPos = Math.min(hit.pos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos))).scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  editor.view.focus();
  announceNoteMove(`Ungrouped layout into ${container.kind === 'noteTabPanel' ? container.tabTitle || 'tab' : 'main flow'}.`);
  return true;
}

export function containerTargetsInNote(
  doc: ProseMirrorNode,
  kind: 'layout' | 'blocks',
  currentContainer?: NoteFlowContainer,
): NoteMoveTarget[] {
  const targets: NoteMoveTarget[] = [];
  const layouts = layoutsInNote(doc);
  const groups = groupsInNote(doc);

  if (kind === 'blocks') {
    for (const layout of layouts) {
      const labelPrefix = noteLayoutLabel(layout.preset);
      const tabSuffix = layout.tabTitle ? ` (${layout.tabTitle})` : '';
      for (const slot of layout.slots) {
        const slotId = String(slot.node.attrs.blockId || '');
        targets.push({
          id: `slot:${slotId}`,
          label: `${labelPrefix} · ${noteLayoutSlotLabel(layout.preset, slot.index)}${tabSuffix}`,
          containerKind: 'noteLayoutSlot',
          containerId: slotId,
          childIndex: slot.node.childCount,
          tabPanelId: layout.tabPanelId,
          current: currentContainer?.kind === 'noteLayoutSlot' && currentContainer.id === slotId,
        });
      }
    }
    if (currentContainer?.kind === 'noteLayoutSlot' && currentContainer.layoutId) {
      const enclosing = findNoteBlock(doc, currentContainer.layoutId);
      if (enclosing) {
        const parentContainer = flowContainerAt(doc.resolve(enclosing.pos));
        let layoutChildIndex = 0;
        parentContainer.node.forEach((child, _offset, index) => {
          if (child.attrs.blockId === currentContainer.layoutId) layoutChildIndex = index;
        });
        targets.push({
          id: `after-layout:${currentContainer.layoutId}`,
          label: parentContainer.kind === 'noteTabPanel'
            ? `After layout in ${parentContainer.tabTitle || 'tab'}`
            : 'After current layout',
          containerKind: parentContainer.kind,
          containerId: parentContainer.id,
          childIndex: layoutChildIndex + 1,
          tabPanelId: parentContainer.tabPanelId,
        });
      }
    }
  }

  for (const group of groups) {
    for (const panel of group.panels) {
      const panelId = String(panel.node.attrs.blockId || '');
      const title = String(panel.node.attrs.title || 'Tab');
      targets.push({
        id: `tab:${panelId}`,
        label: `Tab · ${title}`,
        containerKind: 'noteTabPanel',
        containerId: panelId,
        childIndex: panel.node.childCount,
        tabPanelId: panelId,
        current: currentContainer?.kind === 'noteTabPanel' && currentContainer.id === panelId,
      });
    }
  }

  targets.push({
    id: 'doc:top',
    label: 'Main flow · Top',
    containerKind: 'doc',
    containerId: 'doc',
    childIndex: 0,
    current: currentContainer?.kind === 'doc' && currentContainer.node.childCount === 0,
  });
  targets.push({
    id: 'doc:end',
    label: 'Main flow · End',
    containerKind: 'doc',
    containerId: 'doc',
    childIndex: doc.childCount,
    current: false,
  });

  return targets;
}

export function canPlaceNodesInContainer(
  nodes: ProseMirrorNode[],
  destContainer: NoteFlowContainer,
): boolean {
  if (nodes.length === 0) return false;
  for (const node of nodes) {
    if (destContainer.kind === 'noteLayoutSlot') {
      if (node.type.name === 'noteLayout' || node.type.name === 'noteTabs' || node.type.name === 'noteLayoutSlot') {
        return false;
      }
    }
    if (destContainer.kind === 'noteTabPanel') {
      if (node.type.name === 'noteTabs' || node.type.name === 'noteTabPanel' || node.type.name === 'noteLayoutSlot') {
        return false;
      }
    }
    if (destContainer.kind === 'doc') {
      if (node.type.name === 'noteTabPanel' || node.type.name === 'noteLayoutSlot') {
        return false;
      }
    }
    if (destContainer.kind === 'toggle' && ['noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot'].includes(node.type.name)) {
      return false;
    }
    if (!destContainer.node.type.validContent(Fragment.from(node))) {
      return false;
    }
  }
  return true;
}

export function resolveBlockSpan(
  doc: ProseMirrorNode,
  blockIds: string[],
): {
  sourceContainer: NoteFlowContainer;
  startIndex: number;
  endIndex: number;
  sliceFrom: number;
  sliceTo: number;
  nodes: ProseMirrorNode[];
} | undefined {
  if (blockIds.length === 0) return undefined;
  const firstHit = findNoteBlock(doc, blockIds[0]);
  if (!firstHit) return undefined;
  const sourceContainer = flowContainerAt(doc.resolve(firstHit.pos), true);

  const indices: number[] = [];
  let startIndex = -1;
  let endIndex = -1;
  let sliceFrom = -1;
  let sliceTo = -1;
  const nodes: ProseMirrorNode[] = [];

  const wanted = new Set(blockIds);
  sourceContainer.node.forEach((child, offset, index) => {
    const id = String(child.attrs?.blockId || '');
    if (id && wanted.has(id)) {
      indices.push(index);
      if (startIndex === -1) {
        startIndex = index;
        sliceFrom = sourceContainer.contentStart + offset;
      }
      endIndex = index;
      sliceTo = sourceContainer.contentStart + offset + child.nodeSize;
      nodes.push(child);
    }
  });

  if (indices.length !== wanted.size) return undefined;
  if (endIndex - startIndex + 1 !== indices.length) return undefined;
  return { sourceContainer, startIndex, endIndex, sliceFrom, sliceTo, nodes };
}

export function moveNoteBlocksOrLayout(
  editor: Editor,
  options: {
    blockIds: string[];
    destKind: NoteFlowContainer['kind'];
    destContainerId: string;
    destChildIndex: number;
    restoreFocusSelector?: string | null;
    focusMovedContent?: boolean;
  },
): boolean {
  const { doc, schema } = editor.state;
  const span = resolveBlockSpan(doc, options.blockIds);
  if (!span) return false;
  const destContainer = findFlowContainer(doc, options.destKind, options.destContainerId);
  if (!destContainer) return false;
  if (!canPlaceNodesInContainer(span.nodes, destContainer)) return false;

  // Guard against moving a node into itself or its own subtree.
  if (
    destContainer.nodePos >= span.sliceFrom &&
    destContainer.nodePos < span.sliceTo
  ) {
    return false;
  }

  const firstBodyIndex = destContainer.kind === 'toggle' && isNoteToggleTitle(destContainer.node.firstChild?.type.name) ? 1 : 0;
  const clampedDestIndex = Math.max(firstBodyIndex, Math.min(options.destChildIndex, destContainer.node.childCount));
  let tr = editor.state.tr;
  let movedLandingStart = 0;

  if (span.sourceContainer.nodePos === destContainer.nodePos) {
    if (clampedDestIndex >= span.startIndex && clampedDestIndex <= span.endIndex + 1) {
      return false;
    }
    const children: ProseMirrorNode[] = [];
    for (let i = 0; i < span.sourceContainer.node.childCount; i++) {
      children.push(span.sourceContainer.node.child(i));
    }
    const moved = children.splice(span.startIndex, span.endIndex - span.startIndex + 1);
    const adjustedIndex = clampedDestIndex > span.endIndex ? clampedDestIndex - moved.length : clampedDestIndex;
    children.splice(adjustedIndex, 0, ...moved);
    tr.replaceWith(span.sourceContainer.contentStart, span.sourceContainer.contentEnd, children);

    let offset = span.sourceContainer.contentStart;
    for (let i = 0; i < adjustedIndex; i++) offset += children[i].nodeSize;
    movedLandingStart = offset;
  } else {
    const replaceEmptyDest = isEmptyPlaceholderSlot(destContainer);
    const rawInsertPos = replaceEmptyDest ? destContainer.contentStart : childStartPos(destContainer, clampedDestIndex);

    const leavesSourceEmpty = span.endIndex - span.startIndex + 1 === span.sourceContainer.node.childCount;
    if (leavesSourceEmpty) {
      const emptyPara = schema.nodes.paragraph?.create({ blockId: newBlockId() });
      if (!emptyPara) return false;
      tr.replaceWith(span.sliceFrom, span.sliceTo, emptyPara);
    } else {
      tr.delete(span.sliceFrom, span.sliceTo);
    }

    const mappedInsert = tr.mapping.map(rawInsertPos);
    if (replaceEmptyDest) {
      const emptyDestChild = tr.doc.nodeAt(mappedInsert);
      if (emptyDestChild) {
        tr.replaceWith(mappedInsert, mappedInsert + emptyDestChild.nodeSize, Fragment.fromArray(span.nodes));
      } else {
        tr.insert(mappedInsert, Fragment.fromArray(span.nodes));
      }
    } else {
      tr.insert(mappedInsert, Fragment.fromArray(span.nodes));
    }
    movedLandingStart = mappedInsert;
  }

  const firstMoved = span.nodes[0];
  if (options.focusMovedContent && firstMoved.type.name === 'toggle') {
    tr.setSelection(NodeSelection.create(tr.doc, movedLandingStart));
  } else if (options.focusMovedContent && !firstMoved.isAtom && firstMoved.type.name !== 'noteLayout') {
    const targetPos = Math.min(movedLandingStart + 1, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  } else if (firstMoved.isAtom && options.focusMovedContent) {
    try {
      tr.setSelection(NodeSelection.create(tr.doc, movedLandingStart));
    } catch {
      // Ignore if node cannot hold NodeSelection.
    }
  }

  tr.scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  if (span.nodes.some(node => node.type.name === 'toggle')) {
    editor.view.dispatch(closeHistory(editor.state.tr).setMeta('skipTrailingNode', true));
  }

  if (destContainer.tabPanelId) {
    revealEditorTab(editor, destContainer.tabPanelId, false);
  }

  const isLayoutMove = span.nodes.length === 1 && firstMoved.type.name === 'noteLayout';
  const itemLabel = isLayoutMove
    ? `${noteLayoutLabel(firstMoved.attrs.preset)} layout`
    : span.nodes.length > 1
      ? `${span.nodes.length} blocks`
      : 'block';
  const destLabel = destContainer.kind === 'noteLayoutSlot'
    ? `${noteLayoutLabel(destContainer.layoutPreset)} ${noteLayoutSlotLabel(destContainer.layoutPreset, destContainer.slotIndex ?? 0)}${destContainer.tabTitle ? ` in ${destContainer.tabTitle}` : ''}`
    : destContainer.kind === 'noteTabPanel'
      ? `tab ${destContainer.tabTitle || 'Tab'}`
      : destContainer.kind === 'toggle' ? 'expandable card' : 'main flow';
  announceNoteMove(`Moved ${itemLabel} to ${destLabel}.`);

  const firstId = String(firstMoved.attrs?.blockId || '');
  if (options.restoreFocusSelector !== undefined) {
    focusRestoredElement(editor, options.restoreFocusSelector, movedLandingStart + 1);
  } else if (options.focusMovedContent) {
    const control = firstMoved.type.name === 'toggle' ? '> .note-card-disclosure' : '[tabindex]';
    focusRestoredElement(editor, firstId ? `[data-block-id="${CSS.escape(firstId)}"] ${control}` : null, movedLandingStart + 1);
  }
  return true;
}

export function selectionContiguousBlockIds(doc: ProseMirrorNode, from: number, to: number): string[] {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  const fromContainer = flowContainerAt($from, true);
  const toContainer = flowContainerAt($to, true);
  if (fromContainer.nodePos !== toContainer.nodePos) return [];

  const ids: string[] = [];
  fromContainer.node.forEach((child, offset) => {
    const start = fromContainer.contentStart + offset;
    const end = start + child.nodeSize;
    if (end > from && start < to) {
      const id = String(child.attrs?.blockId || '');
      if (id) ids.push(id);
    }
  });
  return ids;
}
