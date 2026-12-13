import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { NoteFilterNodeView } from './NoteFilterNodeView';

export type NoteFilterControlType = 'dropdown';

export interface NoteFilterAttributes {
  filterName: string;
  label: string;
  controlType: NoteFilterControlType;
  sourceQueryName: string;
  column: string;
  multiSelect: boolean;
  defaultValue: unknown;
  cachedOptions?: string[];
  urlSync: boolean;
  layoutWidth?: 'full' | '1/2' | '1/3';
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    noteFilter: {
      insertNoteFilter: (attrs?: Partial<NoteFilterAttributes>) => ReturnType;
    };
  }
}

export const NoteFilterNode = Node.create({
  name: 'noteFilter',

  group: 'block',

  atom: true,

  draggable: true,

  selectable: true,

  addAttributes() {
    return {
      filterName: {
        default: 'filter_1',
        parseHTML: (el) => el.getAttribute('data-filter-name') || 'filter_1',
        renderHTML: (attrs) => ({ 'data-filter-name': attrs.filterName || 'filter_1' }),
      },
      label: {
        default: 'Filter',
        parseHTML: (el) => el.getAttribute('data-filter-label') || 'Filter',
        renderHTML: (attrs) => ({ 'data-filter-label': attrs.label || 'Filter' }),
      },
      controlType: {
        default: 'dropdown',
        parseHTML: () => 'dropdown',
        renderHTML: () => ({ 'data-control-type': 'dropdown' }),
      },
      sourceQueryName: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-source-query-name') || '',
        renderHTML: (attrs) => (attrs.sourceQueryName ? { 'data-source-query-name': attrs.sourceQueryName } : {}),
      },
      column: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-filter-column') || '',
        renderHTML: (attrs) => (attrs.column ? { 'data-filter-column': attrs.column } : {}),
      },
      multiSelect: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-multi-select') === 'true',
        renderHTML: (attrs) => (attrs.multiSelect ? { 'data-multi-select': 'true' } : {}),
      },
      defaultValue: {
        default: null,
        parseHTML: (el) => {
          try {
            return JSON.parse(el.getAttribute('data-default-value') || 'null');
          } catch {
            return null;
          }
        },
        renderHTML: (attrs) => (attrs.defaultValue != null ? { 'data-default-value': JSON.stringify(attrs.defaultValue) } : {}),
      },
      cachedOptions: {
        default: [],
        parseHTML: (el) => {
          try {
            const parsed = JSON.parse(el.getAttribute('data-cached-options') || '[]');
            return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
          } catch {
            return [];
          }
        },
        renderHTML: (attrs) => (Array.isArray(attrs.cachedOptions) && attrs.cachedOptions.length
          ? { 'data-cached-options': JSON.stringify(attrs.cachedOptions) }
          : {}),
      },
      urlSync: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-url-sync') !== 'false',
        renderHTML: (attrs) => ({ 'data-url-sync': attrs.urlSync === false ? 'false' : 'true' }),
      },
      layoutWidth: {
        default: 'full',
        parseHTML: (el) => {
          const val = el.getAttribute('data-layout-width');
          return val === '1/2' || val === '1/3' ? val : 'full';
        },
        renderHTML: (attrs) => (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3'
          ? { 'data-layout-width': attrs.layoutWidth }
          : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="note-filter"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'note-filter' })];
  },

  addNodeView(): any {
    return ReactNodeViewRenderer(NoteFilterNodeView) as any;
  },

  addCommands() {
    return {
      insertNoteFilter:
        (attrs?: Partial<NoteFilterAttributes>) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: attrs || {},
          });
        },
    };
  },
});
