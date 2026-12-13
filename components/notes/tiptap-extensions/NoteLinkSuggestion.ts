import { Extension } from '@tiptap/core';
import { ReactRenderer } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import type { SuggestionOptions } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import { NotePicker } from '../NotePicker';
import type { NotePickerItem } from '../NotePicker';
import * as db from '../../../services/apiDatabaseAdapter';
import type { NoteSummary } from '../../../types';

/** Unique key so this can coexist with SlashCommand's suggestion plugin. */
export const noteLinkSuggestionPluginKey = new PluginKey('noteLinkSuggestion');

type SuggestionProps = {
  items: NotePickerItem[];
  command: (item: NotePickerItem) => void;
  editor: unknown;
  clientRect?: (() => DOMRect) | null;
  query?: string;
};

function flattenNotes(notes: NoteSummary[], acc: NotePickerItem[] = []): NotePickerItem[] {
  for (const note of notes) {
    acc.push({
      id: note.id,
      title: note.title || 'Untitled',
      icon: note.icon || 'FileText',
      iconColor: note.iconColor,
    });
    if (note.children?.length) flattenNotes(note.children, acc);
  }
  return acc;
}

async function searchNotes(query: string): Promise<NotePickerItem[]> {
  try {
    const tree = await db.getNoteSummaries();
    const flat = flattenNotes(Array.isArray(tree) ? tree : []);
    const q = query.trim().toLowerCase();
    const filtered = q
      ? flat.filter((n) => (n.title || 'Untitled').toLowerCase().includes(q))
      : flat;
    return filtered.slice(0, 20);
  } catch {
    return [];
  }
}

const suggestionConfig: Omit<SuggestionOptions, 'editor'> = {
  char: '[[',
  allowSpaces: true,
  startOfLine: false,
  allow: ({ editor }: any) => {
    // Don't trigger inside code blocks
    return !editor.isActive('codeBlock');
  },

  items: async ({ query }: { query: string }) => {
    return searchNotes(query);
  },

  render: () => {
    let component: ReactRenderer | null = null;
    let unmount: (() => void) | null = null;
    let manualEl: HTMLDivElement | null = null;

    const destroy = () => {
      if (unmount) {
        unmount();
        unmount = null;
      }
      if (manualEl) {
        manualEl.remove();
        manualEl = null;
      }
      component?.destroy();
      component = null;
    };

    const fallbackMount = (el: HTMLElement, clientRect?: (() => DOMRect) | null) => {
      manualEl = document.createElement('div');
      manualEl.className = 'note-link-suggestion-popup';
      manualEl.style.position = 'fixed';
      manualEl.style.zIndex = '1001';
      manualEl.appendChild(el);
      document.body.appendChild(manualEl);
      const place = () => {
        if (!manualEl) return;
        const rect = clientRect?.() || null;
        const width = 300;
        const height = 280;
        let left = rect ? rect.left : 24;
        let top = rect ? rect.bottom + 6 : 120;
        if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
        if (top + height > window.innerHeight - 12) top = Math.max(12, (rect?.top || 80) - height - 6);
        manualEl.style.left = `${Math.max(12, left)}px`;
        manualEl.style.top = `${top}px`;
      };
      place();
      const onScroll = () => place();
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
      return () => {
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onScroll);
        manualEl?.remove();
        manualEl = null;
      };
    };

    return {
      onStart: (props: any) => {
        component = new ReactRenderer(NotePicker as any, {
          props: {
            items: props.items || [],
            onSelect: (item: NotePickerItem) => props.command(item),
            onCancel: () => {},
            showSearch: false,
            emptyMessage: 'No matching pages',
            placeholder: 'Search pages...',
          },
          editor: props.editor as any,
        });

        if (typeof props.mount === 'function') {
          unmount = props.mount(component.element) as () => void;
        } else {
          unmount = fallbackMount(component.element, props.clientRect);
        }
      },

      onUpdate(props: any) {
        component?.updateProps({
          items: props.items || [],
          onSelect: (item: NotePickerItem) => props.command(item),
          showSearch: false,
          emptyMessage: 'No matching pages',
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

  command: ({ editor, range, props }: { editor: any; range: any; props: NotePickerItem }) => {
    const title = props.title || 'Untitled';
    editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([
        {
          type: 'text',
          text: title,
          marks: [
            {
              type: 'noteLink',
              attrs: {
                noteId: props.id,
                noteTitle: title,
                noteIcon: props.icon || 'FileText',
              },
            },
          ],
        },
        { type: 'text', text: ' ' },
      ])
      .run();
  },
};

export const NoteLinkSuggestion = Extension.create({
  name: 'noteLinkSuggestion',

  addOptions() {
    return {
      suggestion: suggestionConfig,
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        ...this.options.suggestion,
        editor: this.editor,
        pluginKey: noteLinkSuggestionPluginKey,
      }),
    ];
  },
});
