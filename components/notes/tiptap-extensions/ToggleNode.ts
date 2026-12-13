import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { Plugin, Selection } from '@tiptap/pm/state';
import { isNoteToggleTitle } from '@memolab/ui/note-document-data';
import { ToggleNodeView } from './ToggleNodeView';
import {
  deleteAcrossToggleTitle, enterToggleBody, noteToggleViewKey, toggleNeedsBoundaryGuard, toggleTitleAt,
} from './noteToggleCommands';
import { flattenPastedSlice } from './NoteTabsEditor';

export interface ToggleOptions {
  HTMLAttributes: Record<string, unknown>;
}

export const ToggleNode = Node.create<ToggleOptions>({
  name: 'toggle',

  priority: 110,

  group: 'block',

  content: 'block+',

  defining: true,
  isolating: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element) => element.getAttribute('data-open') !== 'false',
        renderHTML: (attributes) => ({
          'data-open': attributes.open ? 'true' : 'false',
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="toggle"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-type': 'toggle' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleNodeView);
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      key: noteToggleViewKey,
      filterTransaction(tr, state) {
        if (!tr.getMeta('inputRule')) return true;
        const card = toggleTitleAt(state.selection.$from);
        if (!card) return true;
        // Keep block shortcuts literal in the title while allowing headings and inline marks.
        const updated = tr.doc.nodeAt(tr.mapping.map(card.pos, -1));
        return updated?.type.name === 'toggle' && isNoteToggleTitle(updated.firstChild?.type.name);
      },
      state: {
        init: () => new Map<string, boolean>(),
        apply(tr, previous) {
          const change = tr.getMeta(noteToggleViewKey) as { id: string; open: boolean } | 'reset' | undefined;
          if (change === 'reset') return new Map();
          // Keep overrides by identity so undo and redo can restore a card's view.
          return change ? new Map(previous).set(change.id, change.open) : previous;
        },
      },
      props: {
        handleKeyDown(view, event) {
          if (event.isComposing) return false;
          const { selection } = view.state;
          if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const title = toggleTitleAt(selection.$from);
            if (title && selection.$from.sameParent(selection.$to)) return enterToggleBody(editor, title);
          }
          if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
          const tr = view.state.tr;
          if (deleteAcrossToggleTitle(tr, selection.from, selection.to)) {
            view.dispatch(tr.scrollIntoView());
            return true;
          }
          return toggleNeedsBoundaryGuard(selection, event.key === 'Backspace');
        },
        handleTextInput(view, from, to, text) {
          const tr = view.state.tr;
          if (!deleteAcrossToggleTitle(tr, from, to)) return false;
          view.dispatch(tr.insertText(text).scrollIntoView());
          return true;
        },
        handlePaste(view, _event, slice) {
          const { selection } = view.state;
          const $from = selection.$from;
          if (!toggleTitleAt($from)) return false;
          const tr = view.state.tr;
          if (!$from.sameParent(selection.$to) && !deleteAcrossToggleTitle(tr, selection.from, selection.to)) return false;
          const first = slice.content.firstChild;
          if (!first) return false;
          if (slice.content.childCount === 1 && first.isTextblock && slice.openStart === 1 && slice.openEnd === 1) {
            tr.replaceWith(selection.from, tr.selectionSet ? selection.from : selection.to, first.content);
          } else if (first.isInline) {
            tr.replaceWith(selection.from, tr.selectionSet ? selection.from : selection.to, slice.content);
          } else {
            const bodyPos = tr.doc.resolve(selection.from).after();
            const { content } = flattenPastedSlice(slice, false, false);
            tr.insert(bodyPos, content);
            tr.setSelection(Selection.near(tr.doc.resolve(bodyPos)));
          }
          view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
          return true;
        },
      },
    })];
  },
});
