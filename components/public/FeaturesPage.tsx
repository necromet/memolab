import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Code2,
  Database,
  Download,
  FileCode2,
  Globe,
  HardDrive,
  Lock,
  Package,
} from 'lucide-react';
import { formatDocumentTitle } from '@memolab/config';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { PublicShell } from './PublicShell';
import { MEMOLAB_SKILL_ZIP_URL } from '../shared/MemolabSkill';
import { cn } from '../../lib/utils';

interface FeaturesPageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

type FeatureCategoryId = 'all' | 'editor' | 'compute' | 'bi' | 'publishing' | 'skill' | 'data';

interface FeatureGroup {
  id: Exclude<FeatureCategoryId, 'all'>;
  label: string;
  title: string;
  summary: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  highlights: string[];
  details: Array<{ name: string; description: string }>;
}

const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'editor',
    label: 'Editor',
    title: 'Structured Document Editor (TipTap v3)',
    summary:
      'Author technical memos with modular layout primitives, scientific notation, and fast keyboard workflows.',
    icon: BookOpen,
    highlights: [
      'Wide multi-column bento layouts with drag-and-drop handles',
      'Content tabs and collapsible toggle cards',
      'KaTeX math rendering and Mermaid diagrams',
      'Internal [[page links]] and floating section outline',
      'Markdown import/export and typography presets',
    ],
    details: [
      {
        name: 'Rich Block Extensions',
        description: 'Headings, task lists, callouts, tables, and syntax-highlighted code blocks via lowlight.',
      },
      {
        name: 'Custom Appearance',
        description: 'Switch between Memolab Dark, Memolab Light, Memolab Terminal, or built-in daisyUI themes and reading fonts.',
      },
    ],
  },
  {
    id: 'compute',
    label: 'WASM Compute',
    title: 'Browser DuckDB-WASM & Pyodide Sandbox',
    summary:
      'Query local files and run Python notebooks inside an isolated browser iframe with reactive dependency resolution.',
    icon: Code2,
    highlights: [
      'SQL over local CSV, TSV, Parquet, JSON, and XLSX files',
      'Isolated notes-sandbox.html runtime with strict CSP rules',
      'Reactive DAG execution across dependent SQL and Python cells',
      'Named-query linking and bidirectional note.sql(...) / note.export(...)',
      'Automatic Matplotlib chart PNG capture inside Python cells',
    ],
    details: [
      {
        name: 'Zero-Server Compute',
        description: 'Analytical queries execute client-side in WebAssembly without uploading raw datasets to third-party services.',
      },
      {
        name: 'Checkpointed State',
        description: 'Python execution sessions checkpoint cleanly and recover across workspace interactions.',
      },
    ],
  },
  {
    id: 'bi',
    label: 'BI & Charts',
    title: 'Interactive BI Components & Cross-Filters',
    summary:
      'Turn named SQL queries or exported Python DataFrames into interactive dashboards embedded directly inside prose.',
    icon: BarChart3,
    highlights: [
      '13 Recharts visualization types including KPI/BigValue and Waterfall',
      'Searchable, sortable formatted data tables with column presets',
      'Page-level cross-filters bound to $param SQL placeholders',
      'One-click CSV and JSON result exports',
      'Optional Apache Superset and Tableau dashboard embeds',
    ],
    details: [
      {
        name: 'Consistent Formatting',
        description: 'Shared @memolab/ui widgets ensure charts, KPIs, and tables render identically in the editor and public reader.',
      },
      {
        name: 'Live Parameter Binding',
        description: 'Dropdown, search, and range page filters dynamically re-run dependent queries.',
      },
    ],
  },
  {
    id: 'publishing',
    label: 'Publishing',
    title: 'Built-in Public Publishing (/p/:slug)',
    summary:
      'Publish standalone memos or hierarchical multi-page projects as immutable snapshots with live reader execution.',
    icon: Globe,
    highlights: [
      'Immutable publication snapshots separated from private drafts',
      'Multi-page hierarchical project navigation and breadcrumbs',
      'Reader controls for reading font family and font size',
      'Raw Markdown download directly from published articles',
      'Live DuckDB-WASM and Pyodide execution for public readers',
    ],
    details: [
      {
        name: 'Public Index (/p)',
        description: 'Filter published memos by category, technology tags, and search queries.',
      },
      {
        name: 'Linked Subpages',
        description: 'Navigate nested memo trees cleanly via canonical /p/:slug/linked/:linkedId routes.',
      },
    ],
  },
  {
    id: 'skill',
    label: 'Agent Skill',
    title: 'MemoLab Pack Skill (/memolab-pack)',
    summary:
      'Bring your own coding agent (Antigravity, Claude Code, Cursor, or Codex) and package any codebase into a native, interactive MemoLab drop bundle.',
    icon: Package,
    highlights: [
      'Generates canonical TipTap documents with native SQL, Pyodide, KPIs, and 13 BI charts',
      '1-click clipboard HTML bridge (00-COPY-TO-MEMOLAB.html) plus Portfolio Draft JSON export',
      'Stages real repo CSV/Parquet datasets, images, and notebooks in separate drop folders',
      'Built-in schema & read-only SQL validator (validate-memolab-folder.mjs)',
      'Zero API keys or hosted LLM proxies required inside your Memolab server',
    ],
    details: [
      {
        name: 'Works With Any Coding Agent',
        description: 'Download memolab-pack.zip and extract into ~/.gemini/config/skills, ~/.claude/skills, or .agents/skills.',
      },
      {
        name: 'Native Format Fidelity',
        description: 'Emits Memolab’s exact TipTap parseHTML schema for wide layouts, content tabs, toggles, callouts, and WASM cells.',
      },
    ],
  },
  {
    id: 'data',
    label: 'Storage & PG',
    title: 'External PostgreSQL, Storage & Auth',
    summary:
      'Persist memos, files, and external database connections on infrastructure you control.',
    icon: Database,
    highlights: [
      'Read-only external PostgreSQL explorer (AES-256-GCM encrypted credentials)',
      'Optional dedicated analytics PostgreSQL schemas with Saved Views',
      'Local disk, Amazon S3, or Cloudflare R2 object storage',
      'Background storage worker parsing PDF, XLSX, CSV, and .ipynb previews',
      'Standalone crypto.scrypt authentication and PostgreSQL sessions',
    ],
    details: [
      {
        name: 'Artifact Reader',
        description: 'Inspect uploaded spreadsheets, notebooks, PDFs, and media inline or via share tokens (/storage-share/:token).',
      },
      {
        name: 'First-Run Admin Setup',
        description: 'Bootstrap via environment variables or the interactive Create Admin Account screen.',
      },
    ],
  },
];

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
  'KPI / BigValue',
] as const;

export default function FeaturesPage({ themeSettings }: FeaturesPageProps) {
  const { authenticated } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState<FeatureCategoryId>('all');

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['Features'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  const visibleGroups = useMemo(() => {
    if (selectedCategory === 'all') return FEATURE_GROUPS;
    return FEATURE_GROUPS.filter((group) => group.id === selectedCategory);
  }, [selectedCategory]);

  return (
    <PublicShell themeSettings={themeSettings}>
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-6">
          <div className="max-w-3xl space-y-3">
            <span className="badge badge-outline badge-sm border-base-300 font-mono text-base-content/75">
              Capabilities Overview
            </span>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">
              Everything inside the Memolab workspace
            </h1>
            <p className="text-base text-base-content/75 leading-relaxed max-w-[58ch]">
              Built as a single self-hosted application combining rich document authoring, in-browser WebAssembly compute, interactive BI widgets, and public publishing.
            </p>
          </div>

          {/* Filter controls */}
          <div className="flex flex-wrap items-center gap-2 pt-2" role="group" aria-label="Filter feature areas">
            <button
              type="button"
              aria-pressed={selectedCategory === 'all'}
              onClick={() => setSelectedCategory('all')}
              className={cn(
                'btn btn-sm h-8 min-h-8 px-3 gap-1.5',
                selectedCategory === 'all'
                  ? 'bg-primary/15 text-base-content border border-primary font-semibold'
                  : 'btn-outline border-[var(--border-300)]',
              )}
            >
              {selectedCategory === 'all' && <Check size={13} className="text-primary shrink-0" aria-hidden="true" />}
              <span>All ({FEATURE_GROUPS.length})</span>
            </button>
            {FEATURE_GROUPS.map((group) => {
              const active = selectedCategory === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedCategory(group.id)}
                  className={cn(
                    'btn btn-sm h-8 min-h-8 px-3 gap-1.5',
                    active
                      ? 'bg-primary/15 text-base-content border border-primary font-semibold'
                      : 'btn-outline border-[var(--border-300)]',
                  )}
                >
                  {active && <Check size={13} className="text-primary shrink-0" aria-hidden="true" />}
                  <span>{group.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="border-b border-base-300 bg-base-200/35">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-8">
          {visibleGroups.map((group) => {
            const Icon = group.icon;
            return (
              <article
                key={group.id}
                id={group.id}
                className="rounded-box border border-base-300 bg-base-100 p-6 sm:p-8"
              >
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                  <div className="lg:col-span-5 space-y-4">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-box border border-base-300 bg-base-200 flex items-center justify-center text-primary shrink-0">
                        <Icon size={18} aria-hidden="true" />
                      </span>
                      <span className="text-xs font-mono uppercase tracking-wider text-base-content/70">
                        {group.label}
                      </span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-base-content">
                      {group.title}
                    </h2>
                    <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
                      {group.summary}
                    </p>

                    <div className="space-y-3 pt-2">
                      {group.details.map((detail) => (
                        <div key={detail.name} className="border-l-2 border-primary/40 pl-3.5 space-y-0.5">
                          <h3 className="text-sm font-semibold text-base-content">{detail.name}</h3>
                          <p className="text-xs sm:text-sm text-base-content/75 leading-relaxed">
                            {detail.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-7 space-y-4">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-base-content/70">
                      Included capabilities
                    </h3>
                    <ul className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200/35">
                      {group.highlights.map((item) => (
                        <li key={item} className="px-4 py-3 text-sm text-base-content flex items-start gap-2.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-primary mt-2 shrink-0" aria-hidden="true" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    {group.id === 'bi' && (
                      <div className="pt-2 space-y-2">
                        <h3 className="text-xs font-mono uppercase tracking-wider text-base-content/70">
                          13 Built-in Recharts Visualization Types
                        </h3>
                        <div className="flex flex-wrap gap-1.5">
                          {BI_CHART_TYPES.map((chart) => (
                            <span
                              key={chart}
                              className="badge badge-outline badge-sm border-base-300 bg-base-100 font-mono text-xs"
                            >
                              {chart}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {group.id === 'skill' && (
                      <div className="pt-2 flex flex-wrap items-center gap-2.5">
                        <a
                          href={MEMOLAB_SKILL_ZIP_URL}
                          download="memolab-pack.zip"
                          className="btn btn-primary btn-sm gap-1.5"
                        >
                          <Download size={14} aria-hidden="true" />
                          <span>Download memolab-pack.zip</span>
                        </a>
                        <Link
                          to="/docs#skill"
                          className="btn btn-outline btn-sm border-base-300"
                        >
                          Install guide
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Security & Runtime Matrix */}
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="max-w-2xl space-y-2 mb-8">
            <h2 className="text-2xl font-bold tracking-tight">
              Security and file format matrix
            </h2>
            <p className="text-sm text-base-content/75">
              Verified defaults from Memolab&apos;s Express backend, storage worker, and WASM sandbox.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="rounded-box border border-base-300 bg-base-200/40 p-5 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Lock size={15} className="text-primary" aria-hidden="true" />
                <span>Authentication &amp; Crypto</span>
              </div>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Password hashing via <code className="font-mono text-xs">crypto.scrypt</code>, PostgreSQL-backed sessions, Helmet CSP headers, and AES-256-GCM encryption for stored external DB credentials.
              </p>
            </div>

            <div className="rounded-box border border-base-300 bg-base-200/40 p-5 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileCode2 size={15} className="text-primary" aria-hidden="true" />
                <span>Query &amp; Notebook Formats</span>
              </div>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Import Markdown notes and inspect or query CSV, TSV, Parquet, JSON, XLSX, PDF, and Jupyter Notebook (<code className="font-mono text-xs">.ipynb</code>) files.
              </p>
            </div>

            <div className="rounded-box border border-base-300 bg-base-200/40 p-5 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <HardDrive size={15} className="text-primary" aria-hidden="true" />
                <span>Storage Backends</span>
              </div>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Run completely on local disk storage or configure S3 / Cloudflare R2 buckets with background worker spooling and configurable upload limits.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-base-200/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold tracking-tight">Ready to launch your instance?</h2>
            <p className="text-sm text-base-content/75">
              {PUBLIC_SITE_FEATURES.showAuthLinks
                ? 'Follow the Docker Compose or local Node.js guide, or open the workspace directly.'
                : 'Follow the Docker Compose or local Node.js guide to self-host your own instance.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            {PUBLIC_SITE_FEATURES.showAuthLinks ? (
              <>
                <Link to={authenticated ? '/notes' : '/login'} className="ui-arrow-nudge btn btn-primary btn-sm gap-1.5">
                  <span>{authenticated ? 'Open workspace' : 'Sign in'}</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
                <Link to="/docs/guide" className="btn btn-outline btn-sm border-base-300">
                  Docs &amp; slash commands
                </Link>
                <Link to="/docs" className="btn btn-outline btn-sm border-base-300">
                  Quick Start guide
                </Link>
              </>
            ) : (
              <>
                <Link to="/docs" className="ui-arrow-nudge btn btn-primary btn-sm gap-1.5">
                  <span>Quick Start guide</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
                <Link to="/docs/guide" className="btn btn-outline btn-sm border-base-300">
                  Docs &amp; slash commands
                </Link>
              </>
            )}
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
