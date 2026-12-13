import { mergeAttributes, Node } from '@tiptap/core';
import { noteTabTitle } from '../../../lib/notes/noteTabs';

export const NoteDocumentNode = Node.create({
  name: 'doc',
  topNode: true,
  content: '(block | noteTabs | noteLayout)+',
});

export const NoteTabsNode = Node.create({
  name: 'noteTabs',
  content: 'noteTabPanel+',
  defining: true,
  isolating: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-note-tabs]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-note-tabs': '' }), 0],
});

export const NoteTabPanelNode = Node.create({
  name: 'noteTabPanel',
  content: '(block | noteLayout)+',
  defining: true,
  isolating: true,
  selectable: false,
  addAttributes() {
    return {
      title: {
        default: 'Tab',
        parseHTML: element => noteTabTitle(element.getAttribute('data-tab-title')),
        renderHTML: attrs => ({ 'data-tab-title': attrs.title }),
      },
    };
  },
  parseHTML: () => [{ tag: 'div[data-note-tab-panel]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-note-tab-panel': '' }), 0],
});
