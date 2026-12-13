import { Extension } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import type { Mark } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import {
  insertRowAt,
  insertRowRelativeToBlock,
  removeEmptyRowBackward,
} from './noteRowCommands';

const proseSpaceNormalizerKey = new PluginKey('noteProseSpaceNormalizer');

/**
 * Memolab row ergonomics:
 * - Backspace removes empty paragraph rows (at container starts, after atom/layout/tab/collapsed
 *   blocks, at trailing document positions without TrailingNode re-insertion) and empty table rows.
 * - Enter / Shift-Enter on a GapCursor or selected non-image block card opens a new writing row.
 * - Mod-Shift-Enter inserts a row above the current block; Alt-Enter inserts a row below.
 * - Replaces stray non-breaking spaces (\u00A0) in prose with regular spaces so inline code/links
 *   never glue neighboring words into unbreakable runs.
 */
export const NoteRowFlow = Extension.create({
  name: 'noteRowFlow',

  priority: 120,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: proseSpaceNormalizerKey,
        appendTransaction(transactions, _oldState, newState) {
          if (transactions.some(tr => tr.getMeta('composition'))) return null;
          if (!transactions.some(tr => tr.docChanged)) return null;

          const replacements: Array<{ pos: number; marks: readonly Mark[] }> = [];
          newState.doc.descendants((node, pos, parent) => {
            if (node.type.name === 'codeBlock' || parent?.type.name === 'codeBlock') return false;
            if (!node.isText || !node.text || !node.text.includes('\u00A0')) return true;
            if (node.marks.some(mark => mark.type.name === 'code')) return true;

            for (let i = 0; i < node.text.length; i++) {
              if (node.text.charCodeAt(i) === 0x00a0) {
                replacements.push({ pos: pos + i, marks: node.marks });
              }
            }
            return true;
          });

          if (replacements.length === 0) return null;

          const tr = newState.tr.setMeta('addToHistory', false).setMeta('skipTrailingNode', true);
          for (let i = replacements.length - 1; i >= 0; i--) {
            const { pos, marks } = replacements[i];
            tr.replaceWith(pos, pos + 1, newState.schema.text(' ', marks));
          }
          if (newState.selection instanceof TextSelection) {
            const { anchor, head } = newState.selection;
            tr.setSelection(TextSelection.create(tr.doc, anchor, head));
          }
          return tr;
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const handleBackwardRemove = () => {
      const { state, view } = this.editor;
      return removeEmptyRowBackward(state, tr => view.dispatch(tr));
    };

    return {
      Backspace: handleBackwardRemove,
      'Shift-Backspace': handleBackwardRemove,
      Enter: () => {
        const { selection } = this.editor.state;
        if (selection instanceof GapCursor) {
          return insertRowAt(this.editor, selection.head);
        }
        if (selection instanceof NodeSelection && selection.node.type.name !== 'image') {
          return insertRowAt(this.editor, selection.to);
        }
        return false;
      },
      'Shift-Enter': () => {
        const { selection } = this.editor.state;
        if (selection instanceof GapCursor) {
          return insertRowAt(this.editor, selection.head);
        }
        if (selection instanceof NodeSelection && selection.node.type.name !== 'image') {
          return insertRowAt(this.editor, selection.from);
        }
        return false;
      },
      'Mod-Shift-Enter': () => insertRowRelativeToBlock(this.editor, 'before'),
      'Alt-Enter': () => insertRowRelativeToBlock(this.editor, 'after'),
    };
  },
});
