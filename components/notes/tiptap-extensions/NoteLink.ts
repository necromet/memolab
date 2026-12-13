import { Mark, mergeAttributes } from '@tiptap/core';

export interface NoteLinkOptions {
  HTMLAttributes: Record<string, unknown>;
  onNavigate?: (noteId: string) => void;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    noteLink: {
      /** Insert or update an internal link to another note/page. */
      setNoteLink: (options: { noteId: string; noteTitle?: string; noteIcon?: string }) => ReturnType;
      /** Remove an internal note link under the selection. */
      unsetNoteLink: () => ReturnType;
    };
  }
}

export function isNoteLinkHref(href: string | null | undefined): boolean {
  if (!href) return false;
  return (
    href.startsWith('note://') ||
    href.startsWith('/notes/') ||
    href.startsWith('#/notes/') ||
    /^\/notes\/[\w-]+$/.test(href)
  );
}

export function noteIdFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  if (href.startsWith('note://')) return href.slice('note://'.length) || null;
  const match = href.match(/\/notes\/([\w-]+)/);
  return match ? match[1] : null;
}

export const NoteLink = Mark.create<NoteLinkOptions>({
  name: 'noteLink',

  priority: 1000,

  keepOnSplit: false,

  addOptions() {
    return {
      HTMLAttributes: {},
      onNavigate: undefined,
    };
  },

  addAttributes() {
    return {
      noteId: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute('data-note-id') ||
          noteIdFromHref(element.getAttribute('href')),
        renderHTML: (attributes) => ({
          'data-note-id': attributes.noteId,
        }),
      },
      noteTitle: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-note-title') || element.textContent || '',
        renderHTML: (attributes) => ({
          'data-note-title': attributes.noteTitle,
        }),
      },
      noteIcon: {
        default: 'FileText',
        parseHTML: (element) => element.getAttribute('data-note-icon') || 'FileText',
        renderHTML: (attributes) => ({
          'data-note-icon': attributes.noteIcon,
        }),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-note-link]',
        getAttrs: (element) => {
          const el = element as HTMLElement;
          const noteId = el.getAttribute('data-note-id') || noteIdFromHref(el.getAttribute('href'));
          return noteId ? { noteId } : false;
        },
      },
    ];
  },

  renderHTML({ mark, HTMLAttributes }) {
    const noteId = mark.attrs.noteId as string;
    const noteTitle = (mark.attrs.noteTitle as string) || 'Untitled';
    return [
      'a',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        href: `/notes/${noteId}`,
        'data-note-link': '',
        'data-note-id': noteId,
        'data-note-title': noteTitle,
        class: 'note-link',
        title: `Open page: ${noteTitle}`,
      }),
      noteTitle,
    ];
  },

  addCommands() {
    return {
      setNoteLink:
        (options) =>
        ({ commands, chain, state }) => {
          const attrs = {
            noteId: options.noteId,
            noteTitle: options.noteTitle || 'Untitled',
            noteIcon: options.noteIcon || 'FileText',
          };
          const { empty } = state.selection;
          if (empty) {
            return chain()
              .insertContent([
                {
                  type: 'text',
                  text: attrs.noteTitle,
                  marks: [{ type: this.name, attrs }],
                },
              ])
              .run();
          }
          return chain().setMark(this.name, attrs).run();
        },
      unsetNoteLink:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name);
        },
    };
  },
});
