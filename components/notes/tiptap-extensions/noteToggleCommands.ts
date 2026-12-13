import type { Editor, Range } from '@tiptap/core';
import { isNoteToggleTitle } from '@memolab/ui/note-document-data';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment, type Node, type ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, PluginKey, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { findNoteBlock } from '../../../lib/native-agent/noteAssistant';
import { canPlaceNodesInContainer, childStartPos, flowContainerAt, resolveBlockSpan } from './noteLayoutCommands';

export const noteToggleViewKey = new PluginKey<ReadonlyMap<string, boolean>>('noteToggleView');

export function toggleAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === 'toggle') return { node: $pos.node(depth), pos: $pos.before(depth), depth };
  }
}

export function toggleTitleAt($pos: ResolvedPos) {
  const card = toggleAt($pos);
  return card && $pos.depth === card.depth + 1 && $pos.index(card.depth) === 0 && isNoteToggleTitle($pos.parent.type.name)
    ? card : undefined;
}

export function setToggleExpanded(editor: Editor, pos: number, open: boolean, selectCard = false) {
  const { state, view } = editor;
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== 'toggle' || !node.attrs.blockId) return;
  const tr = state.tr.setMeta(noteToggleViewKey, { id: node.attrs.blockId, open })
    .setMeta('addToHistory', false).setMeta('skipTrailingNode', true);
  const { from, to } = state.selection;
  const inside = (point: number) => point > pos && point < pos + node.nodeSize;
  if (selectCard || (!open && (inside(from) || inside(to)))) tr.setSelection(NodeSelection.create(tr.doc, pos));
  view.dispatch(tr);
}

function paragraph(doc: Node) {
  return doc.type.schema.nodes.paragraph.create({ blockId: `block_${crypto.randomUUID()}` });
}

function commit(editor: Editor, tr: Transaction, pos: number) {
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos))).scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  editor.view.dispatch(closeHistory(editor.state.tr).setMeta('skipTrailingNode', true));
  editor.commands.focus();
  return true;
}

function insertionPoint(editor: Editor, range?: Range) {
  const { doc, selection } = editor.state;
  const $pos = range ? doc.resolve(range.from) : selection.$from;
  const container = flowContainerAt($pos, true);
  const depth = doc.resolve(container.contentStart).depth;
  const index = $pos.index(depth);
  const block = container.node.maybeChild(index);
  const blockStart = childStartPos(container, index);
  if (range) {
    if ($pos.depth !== depth + 1 || block?.type.name !== 'paragraph' || range.to > blockStart + block.nodeSize - 1) return;
    const text = block.textBetween(0, range.from - blockStart - 1) + block.textBetween(range.to - blockStart - 1, block.content.size);
    if (text.trim() || block.textContent.length !== block.content.size) return;
    return { container, index, from: blockStart, to: blockStart + block.nodeSize, replace: true };
  }
  if (block?.type.name === 'paragraph' && !block.content.size && selection.empty) {
    return { container, index, from: blockStart, to: blockStart + block.nodeSize, replace: true };
  }
  const after = childStartPos(container, index + (block ? 1 : 0));
  return { container, index: index + (block ? 1 : 0), from: after, to: after, replace: false };
}

export function canInsertToggle(editor: Editor, range?: Range) {
  const target = insertionPoint(editor, range);
  const type = editor.schema.nodes.toggle;
  return Boolean(target && type && target.container.node.canReplaceWith(target.index, target.index + Number(target.replace), type));
}

function createToggle(editor: Editor, from: number, to: number, body: Node[]) {
  const { state } = editor;
  const id = `block_${crypto.randomUUID()}`;
  const node = state.schema.nodes.toggle.create({ blockId: id, open: false }, [paragraph(state.doc), ...body]);
  const tr = state.tr.replaceWith(from, to, node).setMeta(noteToggleViewKey, { id, open: true });
  return commit(editor, tr, from + 2);
}

export function insertToggle(editor: Editor, range?: Range) {
  const target = insertionPoint(editor, range);
  if (!target || !canInsertToggle(editor, range)) return false;
  return createToggle(editor, target.from, target.to, [paragraph(editor.state.doc)]);
}

function wrappableSpan(editor: Editor, blockIds: string[]) {
  const span = resolveBlockSpan(editor.state.doc, blockIds);
  if (!span || !span.sourceContainer.node.canReplaceWith(span.startIndex, span.endIndex + 1, editor.schema.nodes.toggle)) return;
  const { sourceContainer, nodes } = span;
  if (sourceContainer.kind === 'toggle' && span.startIndex === 0 && isNoteToggleTitle(sourceContainer.node.firstChild?.type.name)) return;
  if (!canPlaceNodesInContainer(nodes, { ...sourceContainer, kind: 'toggle', node: editor.schema.nodes.toggle.create() })) return;
  return span;
}

export function canWrapInToggle(editor: Editor, blockIds: string[]) {
  return Boolean(wrappableSpan(editor, blockIds));
}

export function wrapInToggle(editor: Editor, blockIds: string[]) {
  const span = wrappableSpan(editor, blockIds);
  return span ? createToggle(editor, span.sliceFrom, span.sliceTo, span.nodes) : false;
}

export function ungroupToggle(editor: Editor, id: string) {
  const { state } = editor;
  const target = findNoteBlock(state.doc, id);
  if (target?.node.type.name !== 'toggle') return false;
  const { node, pos } = target;
  const title = node.firstChild;
  const omitTitle = title && isNoteToggleTitle(title.type.name) && !title.textContent.trim();
  let content = omitTitle ? node.content.cut(title.nodeSize) : node.content;
  const $pos = state.doc.resolve(pos);
  const index = $pos.index();
  if (!content.size && $pos.parent.childCount === 1) content = Fragment.from(paragraph(state.doc));
  if (!$pos.parent.canReplace(index, index + 1, content)) return false;
  return commit(editor, state.tr.replaceWith(pos, pos + node.nodeSize, content), pos);
}

export function setToggleDefault(editor: Editor, id: string) {
  const target = findNoteBlock(editor.state.doc, id);
  if (target?.node.type.name !== 'toggle') return;
  const open = target.node.attrs.open === false;
  const tr = editor.state.tr.setNodeMarkup(target.pos, undefined, { ...target.node.attrs, open });
  // Changing the published default must not change the current view.
  if (!noteToggleViewKey.getState(editor.state)?.has(id)) tr.setMeta(noteToggleViewKey, { id, open: !open });
  editor.view.dispatch(closeHistory(tr));
}

export function addToggleTitle(editor: Editor, pos: number) {
  const { state } = editor;
  const card = state.doc.nodeAt(pos);
  if (card?.type.name !== 'toggle' || isNoteToggleTitle(card.firstChild?.type.name)) return false;
  return commit(editor, state.tr.insert(pos + 1, paragraph(state.doc)), pos + 2);
}

export function enterToggleBody(editor: Editor, card: NonNullable<ReturnType<typeof toggleTitleAt>>) {
  const { state } = editor;
  const bodyStart = card.pos + 1 + card.node.firstChild!.nodeSize;
  const tr = state.tr;
  let paragraphPos: number | undefined;
  card.node.forEach((child, offset, index) => {
    if (index > 0 && paragraphPos === undefined && child.type.name === 'paragraph') paragraphPos = card.pos + 1 + offset;
  });
  if (paragraphPos === undefined) tr.insert(bodyStart, paragraph(state.doc));
  tr.setSelection(TextSelection.create(tr.doc, (paragraphPos ?? bodyStart) + 1)).scrollIntoView();
  editor.view.dispatch(tr.docChanged ? closeHistory(tr) : tr.setMeta('skipTrailingNode', true));
  return true;
}

export function deleteAcrossToggleTitle(tr: Transaction, from: number, to: number) {
  const $from = tr.doc.resolve(from);
  const card = toggleTitleAt($from);
  if (!card || to <= $from.end() || to >= card.pos + card.node.nodeSize) return false;
  tr.deleteRange($from.after(), to);
  tr.delete(from, $from.end());
  tr.setSelection(TextSelection.create(tr.doc, from));
  return true;
}

export function toggleNeedsBoundaryGuard(selection: Selection, backward: boolean) {
  const $pos = selection.$head;
  const card = toggleAt($pos);
  if (!selection.empty || !card) return false;
  const { pos, node, depth } = card;
  const isTitle = Boolean(toggleTitleAt($pos));
  if (isTitle && $pos.parentOffset === (backward ? 0 : $pos.parent.content.size)) return true;
  const bodyIndex = isNoteToggleTitle(node.firstChild?.type.name) ? 1 : 0;
  const index = $pos.index(depth);
  if (backward ? index !== bodyIndex : index !== node.childCount - 1) return false;
  if (
    backward &&
    $pos.depth === depth + 1 &&
    $pos.parent.type.name === 'paragraph' &&
    $pos.parent.content.size === 0 &&
    node.childCount - bodyIndex > 1
  ) {
    return false;
  }
  const boundary = backward ? pos + 1 + (bodyIndex ? node.firstChild!.nodeSize : 0) : pos + node.nodeSize - 1;
  return Selection.findFrom($pos.doc.resolve(boundary), backward ? 1 : -1)?.head === selection.head;
}
