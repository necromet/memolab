import type { Editor } from '@tiptap/core';
import { Fragment, type Node, type ResolvedPos } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { PluginKey, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { noteTabTitle } from '../../../lib/notes/noteTabs';

export const NOTE_REMOVE_TAB_REQUEST = 'note-remove-tab-request';

export type NoteRemoveTabRequest = {
  groupId: string;
  panelId: string;
  title: string;
  trigger: HTMLButtonElement | null;
};

export const noteTabsKey = new PluginKey<Map<string, string>>('noteTabs');
export const canCreateNoteTabs = import.meta.env === undefined || import.meta.env.VITE_MEMOLAB_TABS_ENABLED !== 'false';

type Location = { node: Node; pos: number };
type Group = Location & { panels: Location[] };

export function groupsInNote(doc: Node): Group[] {
  const groups: Group[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== 'noteTabs') return;
    const panels: Location[] = [];
    node.forEach((panel, offset) => panels.push({ node: panel, pos: pos + 1 + offset }));
    groups.push({ node, pos, panels });
  });
  return groups;
}

export function tabAt($pos: ResolvedPos) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'noteTabPanel') {
      return { node, pos: $pos.before(depth), depth, groupId: $pos.node(depth - 1).attrs.blockId as string };
    }
  }
}

function findGroup(doc: Node, groupId: string) {
  return groupsInNote(doc).find(group => group.node.attrs.blockId === groupId);
}

function selectPanel(tr: Transaction, groupId: string, panel: Location, targetPos = panel.pos + 1) {
  const id = panel.node.attrs.blockId;
  return tr.setMeta(noteTabsKey, { groupId, id }).setSelection(Selection.near(tr.doc.resolve(targetPos), 1));
}

export function revealEditorTab(editor: Editor, panelId: string, enter = false) {
  const { doc, selection, tr } = editor.state;
  const group = groupsInNote(doc).find(group => group.panels.some(panel => panel.node.attrs.blockId === panelId));
  const panel = group?.panels.find(panel => panel.node.attrs.blockId === panelId);
  if (!group || !panel) return;
  const groupId = group.node.attrs.blockId;
  const current = tabAt(selection.$head);
  const switching = noteTabsKey.getState(editor.state)?.get(groupId) !== panelId;
  if (enter || switching || current?.node.attrs.blockId !== panelId) {
    editor.view.dispatch(selectPanel(tr, groupId, panel).setMeta('addToHistory', false).setMeta('skipTrailingNode', true));
  }
  if (enter) editor.view.focus();
}

const newId = () => `block_${crypto.randomUUID()}`;
function emptyParagraph(doc: Node) {
  return doc.type.schema.nodes.paragraph.create({ blockId: newId() });
}
function createPanel(doc: Node, title: string) {
  return doc.type.schema.nodes.noteTabPanel.create({ blockId: newId(), title }, emptyParagraph(doc));
}
function commit(editor: Editor, tr: Transaction, focus = true) {
  editor.view.dispatch(closeHistory(tr));
  editor.view.dispatch(closeHistory(editor.state.tr));
  if (focus) editor.view.focus();
}

export function addNoteTabs(editor: Editor, range: { from: number; to: number }) {
  const { doc, tr } = editor.state;
  const $from = doc.resolve(range.from);
  if (!canCreateNoteTabs || $from.depth !== 1 || $from.parent.type.name !== 'paragraph') return false;
  const first = createPanel(doc, 'Overview');
  const group = doc.type.schema.nodes.noteTabs.create({ blockId: newId() }, [first, createPanel(doc, 'Details')]);
  tr.delete(range.from, range.to);
  const afterQuery = tr.doc.resolve(range.from);
  const pos = afterQuery.parent.content.size ? afterQuery.after() : afterQuery.before();
  tr.replaceWith(pos, afterQuery.parent.content.size ? pos : afterQuery.after(), group);
  commit(editor, selectPanel(tr, group.attrs.blockId, { node: first, pos: pos + 1 }));
  return true;
}

export function addNoteTab(editor: Editor, groupId: string, range?: { from: number; to: number }) {
  const tr = editor.state.tr;
  if (range) tr.delete(range.from, range.to);
  const group = findGroup(tr.doc, groupId);
  if (!group) return false;
  const titles = new Set(group.panels.map(panel => panel.node.attrs.title));
  let number = group.panels.length + 1;
  while (titles.has(`Tab ${number}`)) number++;
  const node = createPanel(tr.doc, `Tab ${number}`);
  const pos = group.pos + group.node.nodeSize - 1;
  tr.insert(pos, node);
  commit(editor, selectPanel(tr, groupId, { node, pos }));
  return true;
}

export function renameNoteTab(editor: Editor, groupId: string, id: string, value: string) {
  const panel = findGroup(editor.state.doc, groupId)?.panels.find(panel => panel.node.attrs.blockId === id);
  const title = noteTabTitle(value, '');
  if (!panel || !title) return false;
  if (title !== panel.node.attrs.title) {
    commit(editor, editor.state.tr.setNodeMarkup(panel.pos, undefined, { ...panel.node.attrs, title }), false);
  }
  return true;
}

export function reorderNoteTab(editor: Editor, groupId: string, id: string, direction: -1 | 1) {
  const { doc, tr, selection } = editor.state;
  const group = findGroup(doc, groupId);
  if (!group) return false;
  const index = group.panels.findIndex(panel => panel.node.attrs.blockId === id);
  if (index < 0 || !group.panels[index + direction]) return false;
  const panels = group.panels.map(({ node }) => node);
  const [panel] = panels.splice(index, 1);
  panels.splice(index + direction, 0, panel);
  tr.replaceWith(group.pos + 1, group.pos + group.node.nodeSize - 1, panels);
  const previous = tabAt(selection.$head);
  if (previous?.groupId === groupId && previous.pos < selection.from && selection.to < previous.pos + previous.node.nodeSize) {
    const next = findGroup(tr.doc, groupId)!.panels.find(item => item.node.attrs.blockId === previous.node.attrs.blockId)!;
    const offset = next.pos - previous.pos;
    const { anchor, head } = selection;
    if (selection instanceof TextSelection) {
      tr.setSelection(TextSelection.create(tr.doc, anchor + offset, head + offset));
    } else {
      tr.setSelection(Selection.near(tr.doc.resolve(next.pos + 1)));
    }
  }
  commit(editor, tr, false);
  return true;
}

export function takeNoteTabOut(editor: Editor, groupId: string, id?: string, keepContent = true) {
  const { doc, tr } = editor.state;
  const group = findGroup(doc, groupId);
  if (!group) return false;
  const end = group.pos + group.node.nodeSize;
  if (!id || group.panels.length === 1) {
    if (id && group.panels[0].node.attrs.blockId !== id) return false;
    let blocks = Fragment.empty;
    for (const panel of group.panels) blocks = blocks.append(panel.node.content);
    tr.replaceWith(group.pos, end, blocks);
    tr.setSelection(Selection.near(tr.doc.resolve(group.pos)));
    commit(editor, tr);
    return true;
  }
  const index = group.panels.findIndex(panel => panel.node.attrs.blockId === id);
  if (index < 0) return false;
  const panel = group.panels[index];
  const next = group.panels[index + 1] ?? group.panels[index - 1];
  tr.delete(panel.pos, panel.pos + panel.node.nodeSize);
  const afterGroup = tr.mapping.map(end);
  if (keepContent) {
    tr.insert(afterGroup, panel.node.content);
    tr.setSelection(Selection.near(tr.doc.resolve(afterGroup)));
  } else {
    selectPanel(tr, groupId, { node: next.node, pos: tr.mapping.map(next.pos) });
  }
  commit(editor, tr);
  return true;
}

export function moveNoteTabContentOut(editor: Editor, groupId: string, panelId: string) {
  const { doc, tr } = editor.state;
  const group = findGroup(doc, groupId);
  const panel = group?.panels.find(({ node }) => node.attrs.blockId === panelId);
  if (!group || !panel) return false;
  tr.replaceWith(panel.pos + 1, panel.pos + panel.node.nodeSize - 1, emptyParagraph(doc));
  const insertAt = tr.mapping.map(group.pos + group.node.nodeSize);
  tr.insert(insertAt, panel.node.content).setSelection(Selection.near(tr.doc.resolve(insertAt)));
  commit(editor, tr);
  return true;
}

export function moveNoteBlocks(
  editor: Editor,
  destination: { groupId: string; panelId: string } | 'memo',
  selection = editor.state.selection,
): string | undefined {
  const { doc, tr } = editor.state;
  if (selection.$from.doc !== doc) return 'The memo changed. Select the blocks again and retry.';
  const { from, $from, $to } = selection;
  const startPanel = tabAt($from), endPanel = tabAt($to);
  if (startPanel?.pos !== endPanel?.pos) return 'Select contiguous blocks within the memo or a single tab.';
  const sourceGroup = startPanel && findGroup(doc, startPanel.groupId);
  if (destination === 'memo' ? !sourceGroup : destination.panelId === startPanel?.node.attrs.blockId) {
    return 'These blocks are already in that location.';
  }
  const source = startPanel?.node ?? doc;
  const base = startPanel ? startPanel.pos + 1 : 0;
  const endsAtNextBlock = !selection.empty && $to.depth === (endPanel?.depth ?? 0) + 1 && $to.parent.isTextblock && $to.parentOffset === 0;
  const to = endsAtNextBlock ? $to.before() : selection.to;
  const selected: Location[] = [];
  source.forEach((node, offset) => {
    const pos = base + offset;
    if (from < pos + node.nodeSize && (from === to ? from >= pos : to > pos)) selected.push({ node, pos });
  });
  if (!selected.length || selected.some(({ node }) => node.type.name === 'noteTabs')) {
    return 'Select complete blocks within the memo or a single tab.';
  }
  const first = selected[0];
  const last = selected[selected.length - 1];
  tr.replaceWith(first.pos, last.pos + last.node.nodeSize, startPanel && source.childCount === selected.length ? emptyParagraph(doc) : Fragment.empty);
  const moved = selected.map(({ node }) => node);
  if (destination === 'memo') {
    const position = tr.mapping.map(sourceGroup!.pos + sourceGroup!.node.nodeSize);
    tr.insert(position, moved);
    tr.setSelection(Selection.near(tr.doc.resolve(position)));
    commit(editor, tr);
    return;
  }
  const { groupId, panelId } = destination;
  const target = findGroup(tr.doc, groupId)?.panels.find(panel => panel.node.attrs.blockId === panelId);
  if (!target) return 'That tab was removed. Choose another destination.';
  const empty = target.node.childCount === 1 && target.node.firstChild?.type.name === 'paragraph' && !target.node.firstChild.content.size;
  const end = target.pos + target.node.nodeSize - 1;
  const start = empty ? target.pos + 1 : end;
  tr.replaceWith(start, end, moved);
  commit(editor, selectPanel(tr, groupId, target, start));
}
