import type { Editor } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { findNoteBlock } from '../../../lib/native-agent/noteAssistant';
import { groupsInNote, tabAt } from './noteTabCommands';
import { layoutSlotAt } from './noteLayoutCommands';
import { toggleAt } from './noteToggleCommands';

type Range = { from: number; to: number };

export function captureNoteInsert(editor: Editor, range: Range = editor.state.selection) {
  const doc = editor.state.doc;
  const $rangeFrom = doc.resolve(Math.max(0, Math.min(range.from, doc.content.size)));
  const panelId = tabAt($rangeFrom)?.node.attrs.blockId;
  const slotId = layoutSlotAt($rangeFrom)?.node.attrs.blockId;
  const capture = (pos: number) => {
    const $pos = doc.resolve(pos);
    return { pos, id: $pos.parent.attrs.blockId, offset: $pos.parentOffset, toggleId: toggleAt($pos)?.node.attrs.blockId };
  };
  const start = capture(range.from);
  const end = capture(range.to);
  const map = ({ transaction, appendedTransactions = [] }: { transaction: Transaction; appendedTransactions?: Transaction[] }) => {
    for (const next of [transaction, ...appendedTransactions]) {
      if (!next.docChanged) continue;
      start.pos = next.mapping.map(start.pos, 1);
      end.pos = next.mapping.map(end.pos, range.from === range.to ? 1 : -1);
    }
  };
  editor.on('transaction', map);

  function resolvePoint(point: typeof start, document: Node) {
    const mapped = Math.min(point.pos, document.content.size);
    const $mapped = document.resolve(mapped);
    const original = point.id && findNoteBlock(document, point.id);
    if (point.toggleId) {
      const originalCard = findNoteBlock(document, point.toggleId);
      if (originalCard?.node.type.name !== 'toggle') return undefined;
      if (toggleAt($mapped)?.node.attrs.blockId === point.toggleId && (!point.id || point.id === $mapped.parent.attrs.blockId)) return mapped;
      if (original && toggleAt(document.resolve(original.pos + 1))?.node.attrs.blockId === point.toggleId) {
        return original.pos + 1 + Math.min(point.offset, original.node.content.size);
      }
      return originalCard.pos + originalCard.node.nodeSize - 1;
    }
    const mappedPanel = tabAt($mapped)?.node.attrs.blockId;
    const mappedSlot = layoutSlotAt($mapped)?.node.attrs.blockId;
    if (mappedPanel === panelId && mappedSlot === slotId && (!point.id || point.id === $mapped.parent.attrs.blockId)) return mapped;
    if (
      original &&
      tabAt(document.resolve(original.pos + 1))?.node.attrs.blockId === panelId &&
      layoutSlotAt(document.resolve(original.pos + 1))?.node.attrs.blockId === slotId
    ) {
      return original.pos + 1 + Math.min(point.offset, original.node.content.size);
    }
    if (mappedPanel === panelId && mappedSlot === slotId) return mapped;
    if (slotId) {
      const panelExists = !panelId || groupsInNote(document).some(group => group.panels.some(item => item.node.attrs.blockId === panelId));
      if (!panelExists) return undefined;
      const slot = findNoteBlock(document, slotId);
      if (slot && slot.node.type.name === 'noteLayoutSlot') {
        return slot.pos + slot.node.nodeSize - 1;
      }
      return undefined;
    }
    if (panelId) {
      const panel = groupsInNote(document).flatMap(group => group.panels).find(item => item.node.attrs.blockId === panelId);
      return panel && panel.pos + panel.node.nodeSize - 1;
    }
    const containerDepth = Array.from({ length: $mapped.depth }, (_, index) => index + 1)
      .find(depth => $mapped.node(depth).type.name === 'noteTabs' || $mapped.node(depth).type.name === 'noteLayout');
    return containerDepth ? $mapped.after(containerDepth) : mapped;
  }

  return {
    editor,
    release: () => editor.off('transaction', map),
    resolve(): Range | undefined {
      if (editor.isDestroyed) return;
      const current = editor.state.doc;
      const from = resolvePoint(start, current);
      const to = resolvePoint(end, current);
      if (from !== undefined && to !== undefined) return { from, to: Math.max(from, to) };
    },
  };
}

export type NoteInsertAnchor = ReturnType<typeof captureNoteInsert>;
