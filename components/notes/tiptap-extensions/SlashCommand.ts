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

/** Unique key so this can coexist with NoteLinkSuggestion's suggestion plugin. */
export const slashCommandPluginKey = new PluginKey('slashCommandSuggestion');

/**
 * Full catalog of notes / markdown commands.
 * `keywords` powers filter (title, description, markdown shortcut, aliases).
 */
export const SLASH_COMMANDS: SlashMenuItem[] = [
  { title: 'Tabs', description: 'Organize memo blocks into named tabs', icon: 'LayoutGrid', command: 'insertNoteTabs', group: 'Blocks', keywords: ['tabs'] },
  { title: 'Add tab', description: 'Add a panel to the current tab group', icon: 'Plus', command: 'addNoteTab', group: 'Blocks', keywords: ['add-tab'] },
  { title: '2 columns', description: 'Arrange two blocks side by side', icon: 'Columns2', command: 'insertNoteLayout', group: 'Blocks', keywords: ['layout', 'columns', 'two'], attrs: { preset: 'columns-2' } },
  { title: '3 columns', description: 'Arrange three blocks in equal columns', icon: 'Columns3', command: 'insertNoteLayout', group: 'Blocks', keywords: ['layout', 'columns', 'three'], attrs: { preset: 'columns-3' } },
  { title: 'Bento layout', description: 'Lead tile beside two stacked cards', icon: 'LayoutGrid', command: 'insertNoteLayout', group: 'Blocks', keywords: ['layout', 'bento', 'grid'], attrs: { preset: 'bento' } },
  { title: 'Saved database view', description: 'Insert a curated view from a Data Project', icon: 'Database', command: 'insertSavedView', group: 'Data', keywords: ['saved', 'view'] },
  // —— Basic blocks ——
  {
    title: 'Text',
    description: 'Plain paragraph',
    icon: 'Type',
    command: 'setParagraph',
    group: 'Basic',
    keywords: ['paragraph', 'p', 'plain', 'body'],
  },
  {
    title: 'Heading 1',
    description: 'Large section title',
    icon: 'Heading1',
    command: 'toggleHeading',
    attrs: { level: 1 },
    group: 'Basic',
    keywords: ['h1', '#', 'title', 'large'],
  },
  {
    title: 'Heading 2',
    description: 'Medium section title',
    icon: 'Heading2',
    command: 'toggleHeading',
    attrs: { level: 2 },
    group: 'Basic',
    keywords: ['h2', '##', 'subtitle', 'medium'],
  },
  {
    title: 'Heading 3',
    description: 'Small section title',
    icon: 'Heading3',
    command: 'toggleHeading',
    attrs: { level: 3 },
    group: 'Basic',
    keywords: ['h3', '###', 'small'],
  },
  {
    title: 'Quote',
    description: 'Blockquote',
    icon: 'Quote',
    command: 'toggleBlockquote',
    group: 'Basic',
    keywords: ['blockquote', 'citation', '>', 'quote'],
  },
  {
    title: 'Divider',
    description: 'Horizontal rule',
    icon: 'Minus',
    command: 'setHorizontalRule',
    group: 'Basic',
    keywords: ['hr', 'rule', 'line', '---', 'separator', 'divider'],
  },

  // —— Lists ——
  {
    title: 'Bullet List',
    description: 'Unordered list',
    icon: 'List',
    command: 'toggleBulletList',
    group: 'Lists',
    keywords: ['ul', 'unordered', '-', '*', 'bullets'],
  },
  {
    title: 'Numbered List',
    description: 'Ordered list',
    icon: 'ListOrdered',
    command: 'toggleOrderedList',
    group: 'Lists',
    keywords: ['ol', 'ordered', 'numbered', '1.', 'numbers'],
  },
  {
    title: 'To-do',
    description: 'Checkbox task list',
    icon: 'CheckSquare',
    command: 'toggleTaskList',
    group: 'Lists',
    keywords: ['todo', 'task', 'checkbox', '[]', 'check'],
  },
  {
    title: 'Expandable card',
    description: 'Group memo blocks under a title',
    icon: 'ChevronRight',
    command: 'insertToggle',
    group: 'Blocks',
    keywords: ['card', 'expand', 'collapse', 'details', 'toggle'],
  },

  // —— Inline / marks ——
  {
    title: 'Bold',
    description: 'Bold text',
    icon: 'Bold',
    command: 'toggleBold',
    group: 'Inline',
    keywords: ['strong', '**', 'b', 'bold'],
  },
  {
    title: 'Italic',
    description: 'Italic text',
    icon: 'Italic',
    command: 'toggleItalic',
    group: 'Inline',
    keywords: ['em', '*', 'i', 'italic'],
  },
  {
    title: 'Strikethrough',
    description: 'Cross out text',
    icon: 'Strikethrough',
    command: 'toggleStrike',
    group: 'Inline',
    keywords: ['strike', 'strikethrough', '~~', 'line-through', 'delete'],
  },
  {
    title: 'Inline Code',
    description: 'Monospace code span',
    icon: 'Code',
    command: 'toggleCode',
    group: 'Inline',
    keywords: ['code', 'monospace', '`', 'inline-code'],
  },
  {
    title: 'Highlight',
    description: 'Highlight text',
    icon: 'Highlighter',
    command: 'toggleHighlight',
    group: 'Inline',
    keywords: ['mark', 'highlight', '==', 'background'],
  },
  {
    title: 'Underline',
    description: 'Underline text',
    icon: 'Underline',
    command: 'toggleUnderline',
    group: 'Inline',
    keywords: ['underline', 'u'],
  },
  {
    title: 'Font',
    description: 'Change font family',
    icon: 'Type',
    command: 'setFont',
    group: 'Inline',
    keywords: ['font', 'typeface', 'family', 'style', 'serif', 'mono'],
  },
  {
    title: 'Web link',
    description: 'Hyperlink to a URL',
    icon: 'Link2',
    command: 'setWebLink',
    group: 'Inline',
    keywords: ['link', 'url', 'href', 'a', 'hyperlink', 'web'],
  },
  {
    title: 'Page link',
    description: 'Link to another memo',
    icon: 'FileText',
    command: 'setPageLink',
    group: 'Inline',
    keywords: ['page', 'note', 'wiki', '[[', 'internal', 'reference'],
  },

  // —— Alignment ——
  {
    title: 'Align left',
    description: 'Left-align text',
    icon: 'AlignLeft',
    command: 'setTextAlign',
    attrs: { align: 'left' },
    group: 'Align',
    keywords: ['align', 'left', 'text-align'],
  },
  {
    title: 'Align center',
    description: 'Center text',
    icon: 'AlignCenter',
    command: 'setTextAlign',
    attrs: { align: 'center' },
    group: 'Align',
    keywords: ['align', 'center', 'middle', 'text-align'],
  },
  {
    title: 'Align right',
    description: 'Right-align text',
    icon: 'AlignRight',
    command: 'setTextAlign',
    attrs: { align: 'right' },
    group: 'Align',
    keywords: ['align', 'right', 'text-align'],
  },
  {
    title: 'Justify',
    description: 'Justify text',
    icon: 'AlignJustify',
    command: 'setTextAlign',
    attrs: { align: 'justify' },
    group: 'Align',
    keywords: ['align', 'justify', 'full', 'text-align'],
  },

  // —— Media & advanced ——
  {
    title: 'Image',
    description: 'Upload or embed image',
    icon: 'Image',
    command: 'setImage',
    group: 'Media',
    keywords: ['img', 'picture', 'photo', 'upload', 'media', '!['],
  },
  {
    title: 'Table',
    description: '3×3 table with header row',
    icon: 'Table',
    command: 'setTable',
    group: 'Media',
    keywords: ['grid', 'spreadsheet', 'rows', 'columns', 'table'],
  },
  {
    title: 'Code Block',
    description: 'Fenced code with syntax highlight',
    icon: 'Code2',
    command: 'toggleCodeBlock',
    group: 'Media',
    keywords: ['codeblock', 'pre', '```', 'fence', 'snippet', 'code'],
  },
  {
    title: 'Callout',
    description: 'Highlighted callout',
    icon: 'Lightbulb',
    command: 'setCallout',
    group: 'Media',
    keywords: ['callout', 'info', 'tip', 'note', 'warning', 'aside', 'admonition'],
  },
  {
    title: 'Python Cell',
    description: 'Interactive in-browser Pyodide Python with pandas & matplotlib',
    icon: 'Python',
    command: 'insertPythonCell',
    group: 'Media',
    keywords: ['python', 'py', 'pyodide', 'code', 'run', 'execute', 'script', 'notebook', 'cell'],
  },
  {
    title: 'Import Dataset (CSV / Parquet / Excel)',
    description: 'Load CSV, TSV, Parquet, JSON, or Excel directly into local DuckDB',
    icon: 'FileSpreadsheet',
    command: 'importCsvDataset',
    group: 'Media',
    keywords: ['csv', 'parquet', 'json', 'excel', 'xlsx', 'upload', 'import', 'spreadsheet', 'dataset', 'table', 'duckdb'],
  },
  {
    title: 'Linked visualization',
    description: 'Chart, KPI, or table powered by a named query in this memo',
    icon: 'BarChart3',
    command: 'insertLinkedViz',
    group: 'Media',
    keywords: ['viz', 'visualization', 'chart', 'linked', 'graph', 'line', 'bar', 'pie', 'dashboard'],
  },
  {
    title: 'SQL Cell (DuckDB)',
    description: 'Run analytical SQL locally in-browser with DuckDB-WASM',
    icon: 'Database',
    command: 'insertSqlCell',
    group: 'Media',
    keywords: ['sql', 'duckdb', 'query', 'database', 'db', 'chart', 'table', 'analytics'],
  },
  {
    title: 'KPI / Big Value',
    description: 'Single-number metric card with delta & sparkline',
    icon: 'Gauge',
    command: 'insertKpiCell',
    group: 'Media',
    keywords: ['kpi', 'bigvalue', 'big value', 'metric', 'sparkline', 'delta', 'evidence', 'summary'],
  },
  {
    title: 'Page Filter',
    description: 'Interactive dropdown filter populated from your datasets or queries',
    icon: 'Filter',
    command: 'insertNoteFilter',
    group: 'Media',
    keywords: ['filter', 'dropdown', 'select', 'interactive', 'evidence'],
  },

  { title: 'Video', description: 'YouTube, Vimeo or MP4/WebM URL', icon: 'Play', command: 'setVideo', group: 'Media', keywords: ['video', 'youtube', 'vimeo', 'mp4', 'demo'] },

  ...([['notebook', 'Notebook results'], ['artifact', 'Attach file'], ['result', 'Saved result'], ['dashboard', 'Dashboard'], ['template', 'Page & project templates']] as const).map(([kind, title]) => ({
    title, description: kind === 'template' ? 'Editable case-study or data project outline' : 'Insert saved material', icon: 'FileText', command: 'insertArtifactBlock',
    attrs: { kind }, group: 'Media', keywords: ['import', kind, ...(kind === 'template' ? ['case', 'study', 'project', 'outline', 'data'] : [])],
  })),

  // —— Formatting tools ——
  {
    title: 'Clear formatting',
    description: 'Remove marks and block styles',
    icon: 'RemoveFormatting',
    command: 'clearFormatting',
    group: 'Tools',
    keywords: ['clear', 'reset', 'plain', 'remove', 'formatting', 'unwrap'],
  },
  {
    title: 'Undo',
    description: 'Undo last change',
    icon: 'Undo2',
    command: 'undo',
    group: 'Tools',
    keywords: ['undo', 'back', 'revert'],
  },
  {
    title: 'Redo',
    description: 'Redo last change',
    icon: 'Redo2',
    command: 'redo',
    group: 'Tools',
    keywords: ['redo', 'forward', 'again'],
  },
];

function filterSlashItems(query: string): SlashMenuItem[] {
  if (!query) return SLASH_COMMANDS;
  const lower = query.toLowerCase().trim();
  return SLASH_COMMANDS.filter((item) => {
    const haystack = [
      item.title,
      item.description,
      item.command,
      item.group,
      ...(item.keywords || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(lower);
  });
}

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
    return filterSlashItems(query).filter(item => {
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
