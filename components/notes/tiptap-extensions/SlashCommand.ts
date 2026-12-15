import { isNoteLayoutPreset } from '../../../lib/notes/noteLayouts';
import { addNoteTab, addNoteTabs, canCreateNoteTabs, tabAt } from './noteTabCommands';
import { canInsertNoteLayout, insertNoteLayout } from './noteLayoutCommands';
import { canInsertToggle, insertToggle, toggleTitleAt } from './noteToggleCommands';
import type { InsertKind } from './ArtifactNodes';
import { Extension } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import type { SuggestionOptions } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { SlashMenuView } from './SlashMenuView';
import type { SlashMenuItem } from './SlashMenuView';
import {
  SLASH_COMMANDS,
  WORKSPACE_ONLY_SLASH_COMMANDS,
  filterSlashCommands,
} from '../../../lib/notes/slashCommandsCatalog';

export { SLASH_COMMANDS };

/** Unique key so this can coexist with NoteLinkSuggestion's suggestion plugin. */
export const slashCommandPluginKey = new PluginKey('slashCommandSuggestion');

/**
 * Match `/query` at the cursor using the whole text block, not just `nodeBefore`.
 * Table cells / empty paragraphs often make `nodeBefore` unreliable.
 */
function findSlashMatch({
  $position,
}: {
  $position: any;
}): { range: { from: number; to: number }; query: string; text: string } | null {
  try {
    const parent = $position.parent;
    const parentOffset = $position.parentOffset;
    const textBefore = parent.textBetween(0, parentOffset, '\0', '\0');
    // Require `/` at end of a word boundary (start or after whitespace)
    const match = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
    if (!match) return null;
    const query = match[1] ?? '';
    const slashStartInText = textBefore.lastIndexOf('/');
    const from = $position.start() + slashStartInText;
    const to = $position.pos;
    if (from >= to) return null;
    return {
      range: { from, to },
      query,
      text: `/${query}`,
    };
  } catch {
    return null;
  }
}

const suggestionConfig: Omit<SuggestionOptions, 'editor'> = {
  char: '/',
  allowSpaces: false,
  startOfLine: false,
  allowedPrefixes: [' ', '('],
  allow: ({ state, range }) => !toggleTitleAt(state.doc.resolve(range.from)),
  findSuggestionMatch: findSlashMatch,

  items: ({ query, editor }) => {
    const $pos = editor.state.selection.$from;
    return filterSlashCommands(query).filter(item => {
      if (item.command === 'insertNoteTabs') return canCreateNoteTabs && $pos.depth === 1 && $pos.parent.type.name === 'paragraph';
      if (item.command === 'addNoteTab') return !!tabAt($pos);
      if (item.command === 'insertNoteLayout') return canInsertNoteLayout(editor, $pos.pos, true);
      if (item.command === 'insertToggle') return canInsertToggle(editor, { from: $pos.pos - query.length - 1, to: $pos.pos });
      return true;
    });
  },

  render: () => {
    let component: ReactRenderer | null = null;
    let unmount: (() => void) | null = null;

    const destroy = () => {
      if (unmount) {
        unmount();
        unmount = null;
      }
      component?.destroy();
      component = null;
    };

    const fallbackMount = (el: HTMLElement, clientRect?: (() => DOMRect) | null) => {
      el.style.position = 'fixed';
      document.body.appendChild(el);

      const place = () => {
        const rect = clientRect?.() || null;
        const width = 320;
        const height = 380;
        let left = rect ? rect.left : 24;
        let top = rect ? rect.bottom + 6 : 120;
        if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
        if (top + height > window.innerHeight - 12) top = Math.max(12, (rect?.top || 80) - height - 6);
        el.style.left = `${Math.max(12, left)}px`;
        el.style.top = `${top}px`;
      };
      place();
      const onScroll = () => place();
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
      return () => {
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onScroll);
        el.remove();
      };
    };

    return {
      onStart: (props: any) => {
        component = new ReactRenderer(SlashMenuView, {
          className: 'slash-menu-popup',
          props: {
            items: props.items || [],
            command: (item: SlashMenuItem) => props.command(item),
          },
          editor: props.editor,
        });

        // TipTap v3 provides mount() which handles positioning (incl. table cells)
        if (typeof props.mount === 'function') {
          unmount = props.mount(component.element) as () => void;
        } else {
          unmount = fallbackMount(component.element, props.clientRect);
        }
      },

      onUpdate(props: any) {
        component?.updateProps({
          items: props.items || [],
          command: (item: SlashMenuItem) => props.command(item),
        });
      },

      onKeyDown(props: { event: KeyboardEvent }) {
        return (component?.ref as any)?.onKeyDown?.(props) ?? false;
      },

      onExit() {
        destroy();
      },
    };
  },

  command: ({ editor, range, props }: { editor: any; range: any; props: SlashMenuItem }) => {
    const { command, attrs } = props;

    editor.chain().focus().deleteRange(range).run();

    switch (command) {
      case 'setParagraph':
        editor.chain().focus().setParagraph().run();
        break;
      case 'toggleHeading':
        editor.chain().focus().toggleHeading(attrs as { level: 1 | 2 | 3 }).run();
        break;
      case 'toggleBulletList':
        editor.chain().focus().toggleBulletList().run();
        break;
      case 'toggleOrderedList':
        editor.chain().focus().toggleOrderedList().run();
        break;
      case 'toggleTaskList':
        editor.chain().focus().toggleTaskList().run();
        break;
      case 'toggleCodeBlock':
        editor.chain().focus().toggleCodeBlock().run();
        break;
      case 'setCallout':
        editor.chain().focus().setCallout().run();
        break;
      case 'toggleBlockquote':
        editor.chain().focus().toggleBlockquote().run();
        break;
      case 'setHorizontalRule':
        editor.chain().focus().setHorizontalRule().run();
        break;
      case 'toggleBold':
        editor.chain().focus().toggleBold().run();
        break;
      case 'toggleItalic':
        editor.chain().focus().toggleItalic().run();
        break;
      case 'toggleStrike':
        editor.chain().focus().toggleStrike().run();
        break;
      case 'toggleCode':
        editor.chain().focus().toggleCode().run();
        break;
      case 'toggleHighlight':
        editor.chain().focus().toggleHighlight().run();
        break;
      case 'toggleUnderline':
        editor.chain().focus().toggleUnderline().run();
        break;
      case 'setFont':
        // Signal toolbar to open font menu via custom event
        window.dispatchEvent(new CustomEvent('memolab:notes_open_font_menu'));
        break;
      case 'setTextAlign':
        editor.chain().focus().setTextAlign((attrs as { align: string }).align).run();
        break;
      case 'clearFormatting':
        editor.chain().focus().clearNodes().unsetAllMarks().run();
        break;
      case 'undo':
        editor.chain().focus().undo().run();
        break;
      case 'redo':
        editor.chain().focus().redo().run();
        break;
      case 'setImage': {
        window.dispatchEvent(new CustomEvent('memolab:notes_insert_image'));
        break;
      }
      case 'setVideo': {
        window.dispatchEvent(new CustomEvent('memolab:notes_insert_video'));
        break;
      }
      case 'setTable': {
        editor
          .chain()
          .focus()
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run();
        break;
      }
      case 'setPageLink': {
        editor.chain().focus().insertContent('[[').run();
        break;
      }
      case 'setWebLink': {
        window.dispatchEvent(new CustomEvent('memolab:notes_open_link_dialog'));
        break;
      }
      case 'insertPythonCell': {
        editor.chain().focus().insertPythonCell().run();
        break;
      }
      case 'insertSqlCell':
      case 'insertEvidenceCell': {
        if (typeof (editor.chain().focus() as any).insertSqlCell === 'function') {
          (editor.chain().focus() as any).insertSqlCell().run();
        } else if (typeof (editor.chain().focus() as any).insertEvidenceCell === 'function') {
          (editor.chain().focus() as any).insertEvidenceCell().run();
        }
        break;
      }
      case 'insertKpiCell': {
        if (typeof (editor.chain().focus() as any).insertKpiCell === 'function') {
          (editor.chain().focus() as any).insertKpiCell().run();
        }
        break;
      }
      case 'insertNoteFilter': {
        if (typeof (editor.chain().focus() as any).insertNoteFilter === 'function') {
          (editor.chain().focus() as any).insertNoteFilter().run();
        }
        break;
      }
      case 'insertLinkedViz': {
        if (typeof (editor.chain().focus() as any).insertSqlCell === 'function') {
          (editor.chain().focus() as any).insertSqlCell({
            sourceKind: 'note-query',
            viewMode: 'chart',
            sql: '',
            connectionId: '',
            connectionName: '',
          }).run();
        }
        break;
      }
    }
  },
};

export const SlashCommand = Extension.create({
  name: 'slashCommand',

  addOptions() {
    return {
      suggestion: suggestionConfig,
      localOnly: false,
      onArtifactInsert: undefined as ((kind: InsertKind) => void) | undefined,
      onDatabaseConnect: undefined as (() => void) | undefined,
      onSavedViewInsert: undefined as (() => void) | undefined,
      onCsvImport: undefined as (() => void) | undefined,
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        ...this.options.suggestion,
        editor: this.editor,
        items: props => {
          const items = this.options.suggestion.items(props);
          return this.options.localOnly
            ? items.filter(item => !WORKSPACE_ONLY_SLASH_COMMANDS.has(item.command))
            : items;
        },
        pluginKey: slashCommandPluginKey,
        command: (props) => {
          if (props.props.command === 'insertToggle') {
            insertToggle(props.editor, props.range);
            return;
          }
          if (props.props.command === 'insertNoteTabs') {
            addNoteTabs(props.editor, props.range);
            return;
          }
          if (props.props.command === 'addNoteTab') {
            const panel = tabAt(props.editor.state.doc.resolve(props.range.from));
            if (panel) addNoteTab(props.editor, panel.groupId, props.range);
            return;
          }
          if (props.props.command === 'insertNoteLayout') {
            const preset = props.props.attrs?.preset;
            if (isNoteLayoutPreset(preset)) insertNoteLayout(props.editor, preset, props.range);
            return;
          }
          if (props.props.command === 'insertArtifactBlock') {
            props.editor.chain().focus().deleteRange(props.range).run();
            this.options.onArtifactInsert?.(props.props.attrs.kind);
            return;
          }
          if (props.props.command === 'connectDatabase') {
            props.editor.chain().focus().deleteRange(props.range).run();
            this.options.onDatabaseConnect?.();
            return;
          }
          if (props.props.command === 'insertSavedView') {
            props.editor.chain().focus().deleteRange(props.range).run();
            this.options.onSavedViewInsert?.();
            return;
          }
          if (props.props.command === 'importCsvDataset') {
            props.editor.chain().focus().deleteRange(props.range).run();
            this.options.onCsvImport?.();
            return;
          }
          this.options.suggestion.command?.(props);
        },
      }),
    ];
  },
});
