import { mergeAttributes, Node } from '@tiptap/core';
import { isNoteLayoutPreset } from '../../../lib/notes/noteLayouts';

export const NoteLayoutNode = Node.create({
  name: 'noteLayout',
  content: 'noteLayoutSlot+',
  defining: true,
  isolating: true,
  selectable: false,
  addAttributes() {
    return {
      preset: {
        default: 'columns-2',
        parseHTML: element => {
          const preset = element.getAttribute('data-layout-preset');
          return isNoteLayoutPreset(preset) ? preset : 'columns-2';
        },
        renderHTML: attrs => ({
          'data-layout-preset': isNoteLayoutPreset(attrs.preset) ? attrs.preset : 'columns-2',
        }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-note-layout]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-note-layout': '' }), 0],
});

export const NoteLayoutSlotNode = Node.create({
  name: 'noteLayoutSlot',
  content: 'block+',
  defining: true,
  isolating: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-note-layout-slot]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-note-layout-slot': '' }), 0],
});
