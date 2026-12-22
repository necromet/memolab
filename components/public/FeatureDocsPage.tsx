import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowRight,
  BarChart3,
  Bold,
  BookOpen,
  Check,
  CheckSquare,
  ChevronRight,
  Code,
  Code2,
  Columns2,
  Columns3,
  Database,
  FileSpreadsheet,
  FileText,
  Filter,
  Gauge,
  Globe,
  HardDrive,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Keyboard,
  LayoutGrid,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  Minus,
  Play,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  Slash,
  Strikethrough,
  Table as TableIcon,
  Type,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import { formatDocumentTitle } from '@memolab/config';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import {
  SLASH_COMMANDS,
  WORKSPACE_ONLY_SLASH_COMMANDS,
  filterSlashCommands,
  type SlashMenuItem,
} from '../../lib/notes/slashCommandsCatalog';
import { cn } from '../../lib/utils';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { CodeSnippetBlock } from './CodeSnippetBlock';
import { PublicShell } from './PublicShell';

interface FeatureDocsPageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

const DOC_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'editor', label: 'Editor & Layouts' },
  { id: 'compute', label: 'SQL & Python Compute' },
  { id: 'bi', label: 'BI Charts & Filters' },
  { id: 'publishing', label: 'Publishing & Storage' },
  { id: 'slash-commands', label: 'All Slash Commands' },
  { id: 'shortcuts', label: 'Shortcuts & Markdown' },
] as const;

const BI_CHART_TYPES = [
  'Bar',
  'Grouped Bar',
  'Stacked Bar',
  'Line',
  'Area',
  'Pie',
  'Donut',
  'Scatter',
  'Funnel',
  'Treemap',
  'Radar',
  'Waterfall',
  'KPI / Big Value',
] as const;

const KEYBOARD_SHORTCUTS = [
  { action: 'Open slash command menu', keys: ['/'] },
  { action: 'Link to another memo', keys: ['[['] },
  { action: 'Add or edit a web link', keys: ['Ctrl / ⌘', 'K'] },
  { action: 'Save memo immediately', keys: ['Ctrl / ⌘', 'S'] },
  { action: 'Run focused SQL or Python cell', keys: ['Ctrl / ⌘', '↵'] },
  { action: 'Insert block row above', keys: ['Ctrl / ⌘', '⇧', '↵'] },
  { action: 'Insert block row below', keys: ['Alt', '↵'] },
] as const;

const MARKDOWN_RULES = [
  { syntax: '# / ## / ###', result: 'Heading 1, Heading 2, or Heading 3' },
  { syntax: '- or *', result: 'Bullet list item' },
  { syntax: '1.', result: 'Numbered list item' },
  { syntax: '[]', result: 'Interactive to-do checkbox item' },
  { syntax: '>', result: 'Blockquote' },
  { syntax: '```', result: 'Syntax-highlighted fenced code block' },
  { syntax: '---', result: 'Horizontal rule divider' },
  { syntax: '**text**', result: 'Bold inline text' },
  { syntax: '*text*', result: 'Italic inline text' },
  { syntax: '~~text~~', result: 'Strikethrough inline text' },
  { syntax: '`code`', result: 'Inline monospace code span' },
  { syntax: '==text==', result: 'Highlighted inline text' },
  { syntax: '__text__', result: 'Underlined inline text' },
] as const;

const GROUP_DESCRIPTIONS: Record<string, string> = {
  Blocks: 'Multi-column layouts, content tabs, and collapsible cards for structuring long-form memos.',
  Data: 'Managed Data Project views backed by your workspace PostgreSQL analytics schema.',
  Basic: 'Core document structure: paragraphs, headings, blockquotes, and dividers.',
  Lists: 'Unordered, ordered, and interactive checkbox task lists.',
  Inline: 'Text emphasis, font selection, external URLs, and internal [[wiki-style]] memo links.',
  Align: 'Paragraph and heading horizontal alignment controls.',
  Media: 'Interactive DuckDB SQL & Pyodide Python cells, datasets, BI charts, KPIs, page filters, tables, callouts, media, and saved workspace artifacts.',
  Tools: 'Quick formatting reset and editor history actions.',
};

const ICON_MAP: Record<string, React.ReactNode> = {
  LayoutGrid: <LayoutGrid size={15} aria-hidden="true" />,
  Columns2: <Columns2 size={15} aria-hidden="true" />,
  Columns3: <Columns3 size={15} aria-hidden="true" />,
  Plus: <Plus size={15} aria-hidden="true" />,
  Play: <Play size={15} aria-hidden="true" />,
  Type: <Type size={15} aria-hidden="true" />,
  Heading1: <Heading1 size={15} aria-hidden="true" />,
  Heading2: <Heading2 size={15} aria-hidden="true" />,
  Heading3: <Heading3 size={15} aria-hidden="true" />,
  List: <List size={15} aria-hidden="true" />,
  ListOrdered: <ListOrdered size={15} aria-hidden="true" />,
  CheckSquare: <CheckSquare size={15} aria-hidden="true" />,
  ChevronRight: <ChevronRight size={15} aria-hidden="true" />,
  Code2: <Code2 size={15} aria-hidden="true" />,
  Code: <Code size={15} aria-hidden="true" />,
  Lightbulb: <Lightbulb size={15} aria-hidden="true" />,
  Quote: <Quote size={15} aria-hidden="true" />,
  Minus: <Minus size={15} aria-hidden="true" />,
  Image: <ImageIcon size={15} aria-hidden="true" />,
  FileText: <FileText size={15} aria-hidden="true" />,
  Link2: <Link2 size={15} aria-hidden="true" />,
  Table: <TableIcon size={15} aria-hidden="true" />,
  Bold: <Bold size={15} aria-hidden="true" />,
  Italic: <Italic size={15} aria-hidden="true" />,
  Strikethrough: <Strikethrough size={15} aria-hidden="true" />,
  Highlighter: <Highlighter size={15} aria-hidden="true" />,
  Underline: <Underline size={15} aria-hidden="true" />,
  AlignLeft: <AlignLeft size={15} aria-hidden="true" />,
  AlignCenter: <AlignCenter size={15} aria-hidden="true" />,
  AlignRight: <AlignRight size={15} aria-hidden="true" />,
  AlignJustify: <AlignJustify size={15} aria-hidden="true" />,
  RemoveFormatting: <RemoveFormatting size={15} aria-hidden="true" />,
  Undo2: <Undo2 size={15} aria-hidden="true" />,
  Redo2: <Redo2 size={15} aria-hidden="true" />,
  Database: <Database size={15} aria-hidden="true" />,
  Gauge: <Gauge size={15} aria-hidden="true" />,
  Filter: <Filter size={15} aria-hidden="true" />,
  FileSpreadsheet: <FileSpreadsheet size={15} aria-hidden="true" />,
  BarChart3: <BarChart3 size={15} aria-hidden="true" />,
  Python: <TechnologyIcon name="python" size={15} />,
};

function getPrimaryTrigger(item: SlashMenuItem): string {
  if (item.command === 'insertNoteLayout') {
    if (item.attrs?.preset === 'columns-2') return '/two';
    if (item.attrs?.preset === 'columns-3') return '/three';
    if (item.attrs?.preset === 'bento') return '/bento';
  }
  if (item.command === 'setTextAlign' && typeof item.attrs?.align === 'string') {
    return `/${item.attrs.align}`;
  }
  if (item.command === 'insertArtifactBlock' && typeof item.attrs?.kind === 'string') {
    return `/${item.attrs.kind}`;
  }
  const keyword = item.keywords?.find((kw) => /^[a-z0-9-]+$/i.test(kw));
  if (keyword) return `/${keyword}`;
  return `/${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
}

function getCommandScopeBadge(item: SlashMenuItem): { label: string; title: string } | null {
  if (item.command === 'insertNoteTabs') {
    return { label: 'Top-level', title: 'Available on a top-level paragraph' };
  }
  if (item.command === 'addNoteTab') {
    return { label: 'Inside tabs', title: 'Available while your cursor is inside a tab group' };
  }
  if (WORKSPACE_ONLY_SLASH_COMMANDS.has(item.command)) {
    return { label: 'Workspace', title: 'Requires a signed-in workspace (not shown in browser-only demo mode)' };
  }
  return null;
}

export default function FeatureDocsPage({ themeSettings }: FeatureDocsPageProps) {
  const { authenticated, demoEditorEnabled } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('All');

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['Documentation'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  const groupCounts = useMemo(() => {
    const order: string[] = [];
    const counts = new Map<string, number>();
    for (const item of SLASH_COMMANDS) {
      const group = item.group || 'Blocks';
      if (!counts.has(group)) order.push(group);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return order.map((group) => ({ group, count: counts.get(group) ?? 0 }));
  }, []);

  const filteredCommands = useMemo(() => {
    const searched = filterSlashCommands(searchQuery, SLASH_COMMANDS);
    if (selectedGroup === 'All') return searched;
    return searched.filter((item) => (item.group || 'Blocks') === selectedGroup);
  }, [searchQuery, selectedGroup]);

  const groupedCommands = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, SlashMenuItem[]>();
    for (const item of filteredCommands) {
      const group = item.group || 'Blocks';
      if (!map.has(group)) {
        map.set(group, []);
        order.push(group);
      }
      map.get(group)!.push(item);
    }
    return order.map((group) => ({ group, items: map.get(group)! }));
  }, [filteredCommands]);

  const editorHref = PUBLIC_SITE_FEATURES.showAuthLinks && authenticated
    ? '/notes'
    : demoEditorEnabled
      ? '/demo'
      : PUBLIC_SITE_FEATURES.showAuthLinks
        ? '/login'
        : null;
  const editorLabel = PUBLIC_SITE_FEATURES.showAuthLinks && authenticated
    ? 'Open workspace'
    : demoEditorEnabled
      ? 'Try the editor'
      : 'Sign in';

  return (
    <PublicShell themeSettings={themeSettings}>
      {/* Hero Header */}
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="max-w-3xl space-y-4">
            <span className="badge badge-outline badge-sm border-base-300 font-mono text-base-content/75">
              Documentation · Features &amp; Slash Commands
            </span>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">
              {MEMOLAB_BRAND_NAME} Documentation
            </h1>
            <p className="text-base text-base-content/75 leading-relaxed max-w-[60ch]">
              Learn how {MEMOLAB_BRAND_NAME}&apos;s editor, in-browser DuckDB-WASM &amp; Pyodide compute cells, BI charts, publishing, and all {SLASH_COMMANDS.length} slash commands work together.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <a href="#slash-commands" className="btn btn-primary btn-sm h-10 px-4 gap-1.5">
                <Slash size={14} aria-hidden="true" />
                <span>Slash commands ({SLASH_COMMANDS.length})</span>
              </a>
              {editorHref && (
                <Link to={editorHref} className="ui-arrow-nudge btn btn-outline border-base-300 btn-sm h-10 px-4 gap-1.5">
                  <span>{editorLabel}</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
              )}
              <Link to="/docs" className="btn btn-ghost btn-sm h-10 px-3 text-base-content/80">
                Self-hosting Quick Start
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Main Docs Body with Sticky Sidebar TOC */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        {/* Mobile section jump bar */}
        <nav aria-label="Documentation sections" className="lg:hidden mb-8 overflow-x-auto pb-1">
          <div className="inline-flex items-center gap-1.5">
            {DOC_SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="btn btn-outline border-base-300 btn-xs h-8 px-3 whitespace-nowrap"
              >
                {section.label}
              </a>
            ))}
          </div>
        </nav>

        <div className="flex flex-col lg:flex-row gap-10 xl:gap-12 items-start">
          {/* Sticky Desktop TOC */}
          <aside className="hidden lg:block w-56 shrink-0 sticky top-24 space-y-4">
            <nav aria-label="On this page">
              <ul className="menu menu-sm w-full p-0 gap-0.5">
                <li className="menu-title px-2 text-[11px] uppercase tracking-wider text-base-content/60">
                  On this page
                </li>
                {DOC_SECTIONS.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`} className="justify-between text-base-content/80 hover:text-base-content">
                      <span>{section.label}</span>
                      {section.id === 'slash-commands' && (
                        <span className="badge badge-soft badge-primary badge-xs font-mono">
                          {SLASH_COMMANDS.length}
                        </span>
                      )}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="border-t border-base-300 pt-4 px-2 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-base-content/60">
                Related guides
              </p>
              <ul className="space-y-1.5 text-xs">
                <li>
                  <Link to="/docs" className="link link-hover text-base-content/80">
                    Self-hosting &amp; Docker Compose
                  </Link>
                </li>
                <li>
                  <Link to="/docs#skill" className="link link-hover text-base-content/80">
                    /memolab-pack Agent Skill
                  </Link>
                </li>
                <li>
                  <Link to="/features" className="link link-hover text-base-content/80">
                    Capabilities Overview
                  </Link>
                </li>
              </ul>
            </div>
          </aside>

          {/* Documentation Content */}
          <div className="min-w-0 flex-1 space-y-16">
            {/* 1. Overview */}
            <section id="overview" className="scroll-mt-24 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">01 · Overview</span>
                <h2 className="text-2xl font-bold tracking-tight">What is {MEMOLAB_BRAND_NAME}?</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  {MEMOLAB_BRAND_NAME} is a self-hosted analytical notebook and publishing workspace. Every memo is a single document where prose, layout blocks, browser-executed DuckDB SQL and Pyodide Python cells, interactive BI charts, and page filters live side by side — and can be published as a live interactive page at a direct link.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="card card-border border-base-300 bg-base-200/40">
                  <div className="card-body p-5 gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <BookOpen size={16} className="text-primary shrink-0" aria-hidden="true" />
                      <span>Rich Block Editor</span>
                    </div>
                    <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
                      Built on TipTap v3 with multi-column &amp; bento grids, content tabs, expandable cards, KaTeX math, Mermaid diagrams, and {SLASH_COMMANDS.length} slash commands.
                    </p>
                  </div>
                </div>

                <div className="card card-border border-base-300 bg-base-200/40">
                  <div className="card-body p-5 gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Code2 size={16} className="text-primary shrink-0" aria-hidden="true" />
                      <span>In-Browser WASM Compute</span>
                    </div>
                    <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
                      Query local CSV, Parquet, JSON, and Excel files with DuckDB-WASM and run pandas/matplotlib in Pyodide inside a strict CSP sandbox iframe.
                    </p>
                  </div>
                </div>

                <div className="card card-border border-base-300 bg-base-200/40">
                  <div className="card-body p-5 gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <BarChart3 size={16} className="text-primary shrink-0" aria-hidden="true" />
                      <span>Interactive BI &amp; Filters</span>
                    </div>
                    <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
                      Turn any named SQL query or exported Python DataFrame into 13 chart types, KPI cards, or formatted tables linked to live <code className="font-mono text-xs">$param</code> page filters.
                    </p>
                  </div>
                </div>

                <div className="card card-border border-base-300 bg-base-200/40">
                  <div className="card-body p-5 gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Globe size={16} className="text-primary shrink-0" aria-hidden="true" />
                      <span>Direct-Link Publishing</span>
                    </div>
                    <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
                      Publish immutable snapshots at <code className="font-mono text-xs">/p/:username/:slug</code> with nested subpages, reader typography controls, and live reader compute.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Editor & Layouts */}
            <section id="editor" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">02 · Authoring</span>
                <h2 className="text-2xl font-bold tracking-tight">Structured Editor &amp; Layouts</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Write naturally with Markdown auto-formatting or press <kbd className="kbd kbd-xs font-mono">/</kbd> anywhere in a paragraph to open the slash command palette. Blocks support drag-and-drop reordering and rich layout containers.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-box border border-base-300 bg-base-100 p-5 space-y-2.5">
                  <h3 className="text-sm font-semibold text-base-content">Layouts, Tabs &amp; Expandable Cards</h3>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-base-content/75 list-disc pl-4">
                    <li>
                      <strong className="text-base-content">Multi-column grids:</strong> Insert <code className="font-mono text-xs">/two</code>, <code className="font-mono text-xs">/three</code>, or <code className="font-mono text-xs">/bento</code> to place charts, KPIs, and commentary side by side.
                    </li>
                    <li>
                      <strong className="text-base-content">Content tabs:</strong> Use <code className="font-mono text-xs">/tabs</code> on a top-level paragraph to group alternative views, and <code className="font-mono text-xs">/add-tab</code> inside a tab group to append panels.
                    </li>
                    <li>
                      <strong className="text-base-content">Expandable cards:</strong> Wrap methodology notes, appendices, or long SQL details inside collapsible <code className="font-mono text-xs">/toggle</code> cards.
                    </li>
                  </ul>
                </div>

                <div className="rounded-box border border-base-300 bg-base-100 p-5 space-y-2.5">
                  <h3 className="text-sm font-semibold text-base-content">Technical Writing, Links &amp; Markdown</h3>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-base-content/75 list-disc pl-4">
                    <li>
                      <strong className="text-base-content">Internal wiki links:</strong> Type <kbd className="kbd kbd-xs font-mono">[[</kbd> or <code className="font-mono text-xs">/page</code> to link to another memo; linked memos automatically form navigable subpages when published.
                    </li>
                    <li>
                      <strong className="text-base-content">Code, math &amp; diagrams:</strong> Syntax-highlighted fenced code blocks, KaTeX math notation, Mermaid diagrams, callouts, and editable tables.
                    </li>
                    <li>
                      <strong className="text-base-content">Markdown &amp; drag-and-drop:</strong> Drop <code className="font-mono text-xs">.md</code> files, images, or tabular datasets directly onto the editor, or import/export Markdown from the page menu.
                    </li>
                  </ul>
                </div>
              </div>
            </section>

            {/* 3. Browser Compute */}
            <section id="compute" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">03 · Browser Compute</span>
                <h2 className="text-2xl font-bold tracking-tight">DuckDB-WASM SQL &amp; Pyodide Python</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Analytical compute runs locally inside your browser via an isolated <code className="font-mono text-xs">notes-sandbox.html</code> iframe with strict CSP rules. Cells track named dependencies and re-execute reactively in topological order.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-box border border-base-300 bg-base-200/40 p-4 space-y-1.5">
                  <span className="font-mono text-xs font-semibold text-primary">1. Load datasets</span>
                  <h3 className="text-sm font-semibold">Import Dataset (<code className="font-mono text-xs">/csv</code>)</h3>
                  <p className="text-xs text-base-content/75 leading-relaxed">
                    Drop or import CSV, TSV, Parquet, JSON, or Excel (<code className="font-mono text-xs">.xlsx</code>) files directly into browser DuckDB tables without uploading raw data to third parties.
                  </p>
                </div>

                <div className="rounded-box border border-base-300 bg-base-200/40 p-4 space-y-1.5">
                  <span className="font-mono text-xs font-semibold text-primary">2. Query with SQL</span>
                  <h3 className="text-sm font-semibold">SQL Cell (<code className="font-mono text-xs">/sql</code>)</h3>
                  <p className="text-xs text-base-content/75 leading-relaxed">
                    Query local DuckDB tables, saved database views, or external read-only PostgreSQL connections. Give any SQL cell a query name to reuse its result in charts, KPIs, or Python.
                  </p>
                </div>

                <div className="rounded-box border border-base-300 bg-base-200/40 p-4 space-y-1.5">
                  <span className="font-mono text-xs font-semibold text-primary">3. Analyze in Python</span>
                  <h3 className="text-sm font-semibold">Python Cell (<code className="font-mono text-xs">/python</code>)</h3>
                  <p className="text-xs text-base-content/75 leading-relaxed">
                    Execute Python with pandas and matplotlib in Pyodide. Figures capture automatically as crisp PNG outputs, and DataFrames flow back into DuckDB via <code className="font-mono text-xs">note.export()</code>.
                  </p>
                </div>
              </div>

              <CodeSnippetBlock
                title="Python ↔ DuckDB Bridge inside a /python Cell"
                lines={[
                  { prefix: '#', code: 'Pull any local DuckDB table or named SQL query into a pandas DataFrame', tone: 'muted' },
                  { prefix: '>>>', code: 'df = note.sql("SELECT month, region, queries FROM bench_data")', tone: 'primary' },
                  { prefix: '>>>', code: 'summary = df.groupby("region", as_index=False)["queries"].sum()' },
                  { prefix: '#', code: 'Register the DataFrame back into DuckDB for downstream SQL cells & BI charts', tone: 'muted' },
                  { prefix: '>>>', code: 'note.export("region_summary", summary)', tone: 'success' },
                ]}
                copyText={'df = note.sql("SELECT month, region, queries FROM bench_data")\nsummary = df.groupby("region", as_index=False)["queries"].sum()\nnote.export("region_summary", summary)'}
              />
            </section>

            {/* 4. BI Charts & Filters */}
            <section id="bi" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">04 · Business Intelligence</span>
                <h2 className="text-2xl font-bold tracking-tight">Interactive BI Charts, KPIs &amp; Page Filters</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Every SQL cell can render as a searchable, sortable formatted table or as a Recharts visualization. Use <code className="font-mono text-xs">/viz</code> (<strong className="text-base-content">Linked visualization</strong>) to power multiple charts and <code className="font-mono text-xs">/kpi</code> cards from a single named query, and bind <code className="font-mono text-xs">/filter</code> controls to SQL parameters.
                </p>
              </div>

              <div className="rounded-box border border-base-300 bg-base-100 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">13 Built-in Visualization Types</h3>
                  <span className="badge badge-soft badge-primary badge-xs font-mono">Shared editor + reader widgets</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BI_CHART_TYPES.map((chart) => (
                    <span key={chart} className="badge badge-outline border-base-300 badge-sm text-xs">
                      {chart}
                    </span>
                  ))}
                </div>
              </div>

              <CodeSnippetBlock
                title="Page Filter ($region) Parameter Binding inside a /sql Cell"
                lines={[
                  { prefix: '#', code: 'Insert a Page Filter (/filter) named "region", then reference $region in SQL:', tone: 'muted' },
                  { prefix: 'SQL', code: "SELECT month, SUM(queries) AS total_queries", tone: 'primary' },
                  { prefix: 'SQL', code: "FROM bench_data" },
                  { prefix: 'SQL', code: "WHERE ($region = 'All' OR region = $region)", tone: 'success' },
                  { prefix: 'SQL', code: "GROUP BY month ORDER BY month;" },
                ]}
                copyText={"SELECT month, SUM(queries) AS total_queries\nFROM bench_data\nWHERE ($region = 'All' OR region = $region)\nGROUP BY month ORDER BY month;"}
              />
            </section>

            {/* 5. Publishing & Storage */}
            <section id="publishing" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">05 · Sharing &amp; Infrastructure</span>
                <h2 className="text-2xl font-bold tracking-tight">Publishing, Storage &amp; External Data</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Keep drafts private until ready, then publish immutable snapshots or attach workspace files, external databases, and coding-agent bundles.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-box border border-base-300 bg-base-100 p-5 space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Globe size={16} className="text-primary shrink-0" aria-hidden="true" />
                    <span>Direct-Link Public Publishing</span>
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-base-content/75 list-disc pl-4">
                    <li>Unlisted by default at <code className="font-mono text-xs">/p/:username/:slug</code>.</li>
                    <li>Immutable publication snapshots keep work-in-progress edits separate from published memos.</li>
                    <li>Hierarchical subpages navigate cleanly via <code className="font-mono text-xs">/p/:username/:slug/linked/:linkedId</code>.</li>
                    <li>Public readers can interact with filters, re-run WASM cells, adjust typography, or download raw Markdown.</li>
                  </ul>
                </div>

                <div className="rounded-box border border-base-300 bg-base-100 p-5 space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <HardDrive size={16} className="text-primary shrink-0" aria-hidden="true" />
                    <span>Storage, External PG &amp; /memolab-pack</span>
                  </div>
                  <ul className="space-y-1.5 text-xs sm:text-sm text-base-content/75 list-disc pl-4">
                    <li>Local disk, Amazon S3, or Cloudflare R2 storage with background preview parsing for PDF, XLSX, CSV, and <code className="font-mono text-xs">.ipynb</code>.</li>
                    <li>Read-only external PostgreSQL connections (AES-256-GCM encrypted credentials) plus optional Data Projects &amp; Saved Views.</li>
                    <li>Optional Apache Superset and Tableau dashboard embeds via <code className="font-mono text-xs">/dashboard</code>.</li>
                    <li>
                      Use the <Link to="/docs#skill" className="link link-primary font-mono text-xs">/memolab-pack</Link> skill with your local coding agent to turn any codebase into a native MemoLab memo.
                    </li>
                  </ul>
                </div>
              </div>
            </section>

            {/* 6. Complete Slash Commands Reference */}
            <section id="slash-commands" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-6">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-primary">06 · Reference</span>
                  <span className="badge badge-soft badge-primary badge-xs font-mono">
                    {SLASH_COMMANDS.length} commands · {groupCounts.length} groups
                  </span>
                </div>
                <h2 className="text-2xl font-bold tracking-tight">All Slash Commands</h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Type <kbd className="kbd kbd-xs font-mono">/</kbd> at the beginning of a line or after a space, then keep typing any command name, keyword, or Markdown symbol. Navigate with <kbd className="kbd kbd-xs font-mono">↑</kbd> <kbd className="kbd kbd-xs font-mono">↓</kbd>, press <kbd className="kbd kbd-xs font-mono">↵</kbd> to insert, or <kbd className="kbd kbd-xs font-mono">Esc</kbd> to dismiss.
                </p>
              </div>

              {/* Live Search & Category Filter Controls */}
              <div className="space-y-3 rounded-box border border-base-300 bg-base-200/40 p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="input input-sm w-full sm:max-w-sm bg-base-100 flex items-center gap-2">
                    <Search size={14} className="text-base-content/60 shrink-0" aria-hidden="true" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter slash commands (e.g. sql, kpi, bento, h1)..."
                      aria-label="Filter slash commands"
                      className="grow text-xs sm:text-sm"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear slash command search"
                        className="btn btn-ghost btn-xs btn-square h-6 w-6 min-h-6"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    )}
                  </label>

                  <span className="text-xs font-mono text-base-content/70">
                    Showing {filteredCommands.length} of {SLASH_COMMANDS.length} commands
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter slash commands by category">
                  <button
                    type="button"
                    aria-pressed={selectedGroup === 'All'}
                    onClick={() => setSelectedGroup('All')}
                    className={cn(
                      'btn btn-xs h-7 min-h-7 px-2.5 gap-1 text-xs',
                      selectedGroup === 'All'
                        ? 'bg-primary/15 text-base-content border border-primary font-semibold'
                        : 'btn-outline border-[var(--border-300)]',
                    )}
                  >
                    {selectedGroup === 'All' && <Check size={11} className="text-primary shrink-0" aria-hidden="true" />}
                    <span>All ({SLASH_COMMANDS.length})</span>
                  </button>
                  {groupCounts.map(({ group, count }) => {
                    const active = selectedGroup === group;
                    return (
                      <button
                        key={group}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedGroup(group)}
                        className={cn(
                          'btn btn-xs h-7 min-h-7 px-2.5 gap-1 text-xs',
                          active
                            ? 'bg-primary/15 text-base-content border border-primary font-semibold'
                            : 'btn-outline border-[var(--border-300)]',
                        )}
                      >
                        {active && <Check size={11} className="text-primary shrink-0" aria-hidden="true" />}
                        <span>{group} ({count})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Grouped Slash Command Tables */}
              {groupedCommands.length === 0 ? (
                <div className="rounded-box border border-base-300 bg-base-100 p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-base-content">No slash commands match &ldquo;{searchQuery}&rdquo;.</p>
                  <p className="text-xs text-base-content/70">
                    Try searching for <code className="font-mono">sql</code>, <code className="font-mono">python</code>, <code className="font-mono">layout</code>, <code className="font-mono">kpi</code>, or <code className="font-mono">table</code>.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedGroup('All');
                    }}
                    className="btn btn-outline btn-xs border-base-300 mt-1"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <div className="space-y-8">
                  {groupedCommands.map(({ group, items }) => (
                    <div key={group} className="space-y-2.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="space-y-0.5">
                          <h3 className="text-base font-bold tracking-tight flex items-center gap-2">
                            <span>{group}</span>
                            <span className="badge badge-outline border-base-300 badge-xs font-mono text-base-content/70">
                              {items.length}
                            </span>
                          </h3>
                          {GROUP_DESCRIPTIONS[group] && (
                            <p className="text-xs text-base-content/70">{GROUP_DESCRIPTIONS[group]}</p>
                          )}
                        </div>
                      </div>

                      <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
                        <table className="table table-sm w-full">
                          <thead>
                            <tr className="bg-base-200/70 font-mono text-[11px] uppercase tracking-wider text-base-content/70">
                              <th className="w-[26%]">Command</th>
                              <th className="w-[15%]">Trigger</th>
                              <th>What it does</th>
                              <th className="w-[24%] hidden md:table-cell">Search keywords</th>
                            </tr>
                          </thead>
                          <tbody>
                            {items.map((item) => {
                              const scopeBadge = getCommandScopeBadge(item);
                              const trigger = getPrimaryTrigger(item);
                              return (
                                <tr key={`${item.command}-${item.title}`} className="align-top">
                                  <td>
                                    <div className="flex items-start gap-2.5">
                                      <span className="w-7 h-7 rounded-field bg-base-200 text-primary flex items-center justify-center shrink-0 mt-0.5">
                                        {ICON_MAP[item.icon] || <Type size={15} aria-hidden="true" />}
                                      </span>
                                      <div className="min-w-0 space-y-1">
                                        <div className="font-medium text-xs sm:text-sm text-base-content leading-snug">
                                          {item.title}
                                        </div>
                                        {scopeBadge && (
                                          <span
                                            title={scopeBadge.title}
                                            className="badge badge-soft badge-xs text-[10px] font-mono text-base-content/75"
                                          >
                                            {scopeBadge.label}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="whitespace-nowrap">
                                    <kbd className="kbd kbd-xs font-mono text-primary">{trigger}</kbd>
                                  </td>
                                  <td className="text-xs sm:text-sm text-base-content/80 leading-relaxed">
                                    {item.description}
                                  </td>
                                  <td className="hidden md:table-cell">
                                    <div className="flex flex-wrap gap-1">
                                      {(item.keywords || []).slice(0, 5).map((kw) => (
                                        <code
                                          key={kw}
                                          className="rounded-field bg-base-200/80 px-1.5 py-0.5 font-mono text-[11px] text-base-content/75"
                                        >
                                          {kw}
                                        </code>
                                      ))}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <p className="text-xs text-base-content/70 leading-relaxed">
                <strong className="text-base-content">Note on context &amp; demo mode:</strong> Commands marked <span className="font-mono">Workspace</span> require a signed-in server workspace and are hidden in browser-only <code className="font-mono">/demo</code> mode. <span className="font-mono">Top-level</span> commands appear on top-level paragraphs, and <span className="font-mono">Inside tabs</span> commands appear while your cursor is inside an existing tab group.
              </p>
            </section>

            {/* 7. Keyboard & Markdown Shortcuts */}
            <section id="shortcuts" className="scroll-mt-24 pt-10 border-t border-base-300 space-y-5">
              <div className="space-y-2">
                <span className="font-mono text-xs font-semibold text-primary">07 · Productivity</span>
                <h2 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
                  <Keyboard size={20} className="text-primary" aria-hidden="true" />
                  <span>Keyboard &amp; Markdown Shortcuts</span>
                </h2>
                <p className="text-sm sm:text-base text-base-content/80 leading-relaxed max-w-[68ch]">
                  Format text and control cells without lifting your hands from the keyboard.
                </p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
                {/* Editor Keyboard Shortcuts */}
                <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
                  <div className="px-4 py-3 border-b border-base-300 bg-base-200/60 text-xs font-mono font-semibold uppercase tracking-wider text-base-content/75">
                    Editor Shortcuts
                  </div>
                  <table className="table table-sm w-full">
                    <tbody>
                      {KEYBOARD_SHORTCUTS.map((shortcut) => (
                        <tr key={shortcut.action}>
                          <td className="text-xs sm:text-sm text-base-content/85">{shortcut.action}</td>
                          <td className="text-right whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              {shortcut.keys.map((key) => (
                                <kbd key={key} className="kbd kbd-xs font-mono">
                                  {key}
                                </kbd>
                              ))}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Markdown Auto-Formatting Rules */}
                <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
                  <div className="px-4 py-3 border-b border-base-300 bg-base-200/60 text-xs font-mono font-semibold uppercase tracking-wider text-base-content/75">
                    Markdown Auto-Formatting
                  </div>
                  <table className="table table-sm w-full">
                    <tbody>
                      {MARKDOWN_RULES.map((rule) => (
                        <tr key={rule.syntax}>
                          <td className="whitespace-nowrap">
                            <kbd className="kbd kbd-xs font-mono text-primary">{rule.syntax}</kbd>
                          </td>
                          <td className="text-xs sm:text-sm text-base-content/85">{rule.result}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
