export interface SlashMenuItem {
  title: string;
  description: string;
  icon: string;
  command: string;
  group?: string;
  keywords?: string[];
  attrs?: Record<string, unknown>;
}

/**
 * Full catalog of notes / markdown slash commands.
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

export const WORKSPACE_ONLY_SLASH_COMMANDS = new Set<string>([
  'setPageLink',
  'setImage',
  'connectDatabase',
  'insertSavedView',
  'insertArtifactBlock',
]);

export function filterSlashCommands(query: string, items: SlashMenuItem[] = SLASH_COMMANDS): SlashMenuItem[] {
  if (!query.trim()) return items;
  const lower = query.toLowerCase().trim();
  return items.filter((item) => {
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
