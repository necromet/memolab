import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { CalloutNodeView } from './CalloutNodeView';
import { DEFAULT_CALLOUT_ICON, resolveNoteIconName } from '../noteIcons';

export interface CalloutOptions {
  HTMLAttributes: Record<string, unknown>;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (icon?: string) => ReturnType;
    };
  }
}

export const CalloutNode = Node.create<CalloutOptions>({
  name: 'callout',

  group: 'block',

  content: 'block+',

  defining: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    };
  },

  addAttributes() {
    return {
      icon: {
        default: DEFAULT_CALLOUT_ICON,
        parseHTML: (element) =>
          resolveNoteIconName(
            element.getAttribute('data-icon') ||
              element.getAttribute('data-emoji') ||
              DEFAULT_CALLOUT_ICON
          ),
        renderHTML: (attributes) => ({
          'data-icon': attributes.icon,
        }),
      },
      // Kept for backward compatibility with older stored documents
      emoji: {
        default: DEFAULT_CALLOUT_ICON,
        parseHTML: (element) =>
          resolveNoteIconName(
            element.getAttribute('data-icon') ||
              element.getAttribute('data-emoji') ||
              DEFAULT_CALLOUT_ICON
          ),
        renderHTML: (attributes) => ({
          'data-emoji': attributes.icon || attributes.emoji,
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="callout"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { 'data-type': 'callout' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },

  addCommands() {
    return {
      setCallout:
        (icon?: string) =>
        ({ commands }) => {
          const resolved = resolveNoteIconName(icon || DEFAULT_CALLOUT_ICON);
          return commands.wrapIn(this.name, { icon: resolved, emoji: resolved });
        },
    };
  },
});
