import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  BarChart3,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Globe,
  Package,
  Pause,
  Play,
} from 'lucide-react';
import { MEMOLAB_SKILL_ZIP_URL } from '../shared/MemolabSkill';
import { cn } from '../../lib/utils';

interface ShowcaseSlide {
  id: string;
  step: string;
  tabLabel: string;
  title: string;
  description: string;
  highlights: string[];
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const SLIDES: ShowcaseSlide[] = [
  {
    id: 'editor',
    step: '01',
    tabLabel: 'Editor',
    title: 'Structured prose, not plain markdown',
    description:
      'Build readable technical memos with wide bento columns, collapsible toggle cards, KaTeX math, Mermaid diagrams, and internal page links.',
    highlights: ['TipTap v3 wide layouts', 'KaTeX & Mermaid blocks', 'Markdown import & export'],
    icon: BookOpen,
  },
  {
    id: 'compute',
    step: '02',
    tabLabel: 'SQL & Python',
    title: 'Local-first DuckDB and Pyodide',
    description:
      'Query local CSV, Parquet, JSON, and XLSX files in DuckDB-WASM and chain Python DataFrames in a CSP-isolated browser sandbox.',
    highlights: ['Reactive DAG execution', 'note.sql() & note.export()', 'Zero-server browser compute'],
    icon: Code2,
  },
  {
    id: 'bi-skill',
    step: '03',
    tabLabel: 'BI & /memolab-pack',
    title: 'Linked charts & /memolab-pack skill',
    description:
      'Connect named queries to 13 Recharts visualizations and page filters, or package any codebase from your coding agent with the downloadable /memolab-pack skill.',
    highlights: ['13 Recharts BI widgets', 'Cross-filtered $params', '1-click /memolab-pack export'],
    icon: Package,
  },
  {
    id: 'publish',
    step: '04',
    tabLabel: 'Publish',
    title: 'Share live, immutable snapshots',
    description:
      'Publish single memos or multi-page outlines to /p/:slug with reading typography controls, Markdown downloads, and live reader WASM execution.',
    highlights: ['Multi-page outlines', 'Reader font controls', 'Interactive reader queries'],
    icon: Globe,
  },
];

const AUTO_ADVANCE_MS = 6500;
const SLIDE_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

function EditorVisual() {
  const [toggleOpen, setToggleOpen] = useState(true);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-box border border-base-300 bg-base-100 p-3.5 space-y-1.5">
          <div className="text-[11px] font-mono text-primary">Column 1 · Prose</div>
          <div className="text-sm font-semibold text-base-content">Cohort assumptions</div>
          <p className="text-xs text-base-content/70 leading-relaxed">
            Retention modeled via <span className="font-mono text-base-content">R(t) = e⁻ᵏᵗ</span> linked to{' '}
            <span className="font-mono text-primary">[[Q4 Baseline]]</span>.
          </p>
        </div>
        <div className="rounded-box border border-base-300 bg-base-100 p-3.5 space-y-1.5">
          <div className="text-[11px] font-mono text-secondary">Column 2 · Mermaid</div>
          <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono text-base-content/80">
            <span className="px-2 py-1 rounded-field border border-base-300 bg-base-200/70">Parquet</span>
            <span className="text-base-content/45" aria-hidden="true">→</span>
            <span className="px-2 py-1 rounded-field border border-primary/40 bg-primary/10 text-primary">DuckDB</span>
            <span className="text-base-content/45" aria-hidden="true">→</span>
            <span className="px-2 py-1 rounded-field border border-base-300 bg-base-200/70">Chart</span>
          </div>
          <p className="text-[11px] text-base-content/65 pt-0.5">
            Drag handles snap columns into 1–3 slot wide rows.
          </p>
        </div>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 overflow-hidden">
        <button
          type="button"
          onClick={() => setToggleOpen((open) => !open)}
          aria-expanded={toggleOpen}
          className="w-full min-h-10 flex items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-semibold text-base-content cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={cn(
                'text-primary transition-transform duration-200',
                toggleOpen ? 'rotate-0' : '-rotate-90',
              )}
            />
            <span>Collapsible toggle card · Sandbox policy</span>
          </span>
          <span className="text-[11px] font-mono text-base-content/55">Try clicking</span>
        </button>
        <div
          className="sidebar-tree-collapse"
          data-open={toggleOpen ? 'true' : 'false'}
          aria-hidden={!toggleOpen || undefined}
          inert={!toggleOpen || undefined}
        >
          <div className="sidebar-tree-collapse-inner">
            <div className="px-3.5 pb-3 pt-2 text-xs text-base-content/75 leading-relaxed border-t border-base-300/70">
              Local datasets remain inside your browser WASM runtime unless explicitly uploaded to workspace storage or imported into PostgreSQL.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ComputeVisual() {
  const rows = [
    { month: 'Sep', queries: 885, ratio: '6.46' },
    { month: 'Oct', queries: 1040, ratio: '6.46' },
    { month: 'Nov', queries: 1220, ratio: '6.42' },
    { month: 'Dec', queries: 1425, ratio: '6.51' },
  ];

  return (
    <div className="space-y-3">
      <div className="rounded-box border border-base-300 bg-base-100 overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-base-300 bg-base-200/70 text-[11px] font-mono text-base-content/70">
          <span>pyodide · python cell</span>
          <span className="text-primary">notes-sandbox.html</span>
        </div>
        <pre className="p-3.5 text-xs font-mono overflow-x-auto text-base-content leading-relaxed">
          <code>{`df = note.sql("monthly_runs")
df["q_per_memo"] = (df["queries"] / df["memos"]).round(2)
note.export("memo_efficiency", df)`}</code>
        </pre>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
        <table className="table table-xs w-full">
          <thead>
            <tr className="bg-base-200/60 font-mono text-[11px] text-base-content/70">
              <th>month</th>
              <th className="text-right">queries</th>
              <th className="text-right">q_per_memo</th>
            </tr>
          </thead>
          <tbody className="font-mono text-xs tabular-nums">
            {rows.map((row) => (
              <tr key={row.month}>
                <td>{row.month}</td>
                <td className="text-right">{row.queries.toLocaleString()}</td>
                <td className="text-right font-semibold text-primary">{row.ratio}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function BiSkillVisual() {
  return (
    <div className="space-y-3">
      <div className="rounded-box border border-base-300 bg-base-100 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-base-content">
            <Package size={13} className="text-primary" aria-hidden="true" />
            <span>/memolab-pack · Agent Skill Bundle</span>
          </span>
          <a
            href={MEMOLAB_SKILL_ZIP_URL}
            download="memolab-pack.zip"
            className="btn btn-primary btn-xs h-7 min-h-7 px-2.5 gap-1 font-mono"
          >
            <Download size={11} aria-hidden="true" />
            <span>Download .zip</span>
          </a>
        </div>

        <div className="rounded-field border border-base-300 bg-base-200/45 p-2.5 font-mono text-xs space-y-1 text-base-content/85">
          <div className="text-primary">$ /memolab-pack</div>
          <div className="text-base-content/70">→ 00-COPY-TO-MEMOLAB.html (1-click paste)</div>
          <div className="text-base-content/70">→ 03-portfolio-draft.noteslab.json + datasets/</div>
        </div>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-3.5 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-base-content/80">
          <BarChart3 size={14} className="text-primary" aria-hidden="true" />
          <span>13 Recharts BI widgets</span>
        </span>
        <div className="flex flex-wrap gap-1.5">
          {['Bar', 'Line', 'Area', 'Waterfall', 'Funnel', 'KPI'].map((chart) => (
            <span
              key={chart}
              className="badge badge-outline badge-xs border-base-300 font-mono text-base-content/75"
            >
              {chart}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PublishVisual() {
  return (
    <div className="rounded-box border border-base-300 bg-base-100 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-base-300">
        <div className="inline-flex items-center gap-2 font-mono text-xs text-primary">
          <Globe size={13} aria-hidden="true" />
          <span>/p/q4-cohort-review</span>
        </div>
        <span className="badge badge-success badge-soft badge-xs">Immutable snapshot</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-start">
        <div className="sm:col-span-4 rounded-field border border-base-300 bg-base-200/45 p-3 space-y-1.5 text-xs">
          <div className="font-mono text-[10px] uppercase tracking-wider text-base-content/60">
            Outline
          </div>
          <div className="font-semibold text-primary">1. Summary</div>
          <div className="text-base-content/70">2. DuckDB Query</div>
          <div className="text-base-content/70">3. Regional Chart</div>
        </div>

        <div className="sm:col-span-8 space-y-2.5">
          <div className="text-sm font-semibold text-base-content">
            Q4 Cohort &amp; Latency Review
          </div>
          <p className="text-xs text-base-content/75 leading-relaxed">
            Readers adjust font family and size, inspect linked subpages, download raw Markdown, and re-run embedded SQL cells directly in their browser.
          </p>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {['Live WASM', 'Reading fonts', 'Markdown .md', 'Linked pages'].map((tag) => (
              <span
                key={tag}
                className="badge badge-outline badge-xs border-base-300 text-base-content/75"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SlideVisual({ id }: { id: string }) {
  if (id === 'editor') return <EditorVisual />;
  if (id === 'compute') return <ComputeVisual />;
  if (id === 'bi-skill') return <BiSkillVisual />;
  return <PublishVisual />;
}

function SlideContent({ slide }: { slide: ShowcaseSlide }) {
  const Icon = slide.icon;

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
      {/* Slide narrative (concise, focused) */}
      <div className="lg:col-span-5 space-y-4">
        <div className="inline-flex items-center gap-2 text-xs font-mono text-primary">
          <Icon size={14} aria-hidden="true" />
          <span>{slide.step}</span>
        </div>

        <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-base-content leading-snug text-balance">
          {slide.title}
        </h3>

        <p className="text-sm sm:text-[15px] text-base-content/75 leading-relaxed">
          {slide.description}
        </p>

        <ul className="space-y-1.5 pt-1">
          {slide.highlights.map((item) => (
            <li
              key={item}
              className="flex items-center gap-2 text-xs sm:text-[13px] text-base-content/80"
            >
              <Check size={13} className="text-primary shrink-0" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Slide visual stage */}
      <div className="lg:col-span-7 rounded-box border border-base-300/80 bg-base-200/45 p-4 sm:p-5">
        <SlideVisual id={slide.id} />
      </div>
    </div>
  );
}

export function LandingShowcaseCarousel() {
  const reduceMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [paused, setPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  const goTo = useCallback(
    (nextIndex: number) => {
      const normalized = (nextIndex + SLIDES.length) % SLIDES.length;
      if (normalized === activeIndex) return;
      setDirection(normalized > activeIndex ? 1 : -1);
      setActiveIndex(normalized);
    },
    [activeIndex],
  );

  const stepBy = useCallback((delta: number) => {
    setDirection(delta > 0 ? 1 : -1);
    setActiveIndex((prev) => (prev + delta + SLIDES.length) % SLIDES.length);
  }, []);

  useEffect(() => {
    if (reduceMotion || paused || isHovered) return;
    const timer = window.setInterval(() => {
      setDirection(1);
      setActiveIndex((prev) => (prev + 1) % SLIDES.length);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [reduceMotion, paused, isHovered, activeIndex]);

  const activeSlide = SLIDES[activeIndex];

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Memolab workflow showcase"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          stepBy(1);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          stepBy(-1);
        }
      }}
      className="space-y-5"
    >
      {/* Top interactive tab selector + playback controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Showcase capabilities"
          className="flex flex-wrap items-center gap-1.5"
        >
          {SLIDES.map((slide, index) => {
            const selected = index === activeIndex;
            const Icon = slide.icon;
            return (
              <button
                key={slide.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => goTo(index)}
                className={cn(
                  'relative inline-flex items-center gap-2 rounded-field px-3.5 py-2 text-xs sm:text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer',
                  selected
                    ? 'text-primary font-semibold'
                    : 'text-base-content/70 hover:text-base-content hover:bg-base-200/70',
                )}
              >
                {selected && (
                  <motion.span
                    layoutId={reduceMotion ? undefined : 'showcase-active-tab'}
                    transition={{ duration: 0.24, ease: SLIDE_EASE }}
                    className="absolute inset-0 rounded-field bg-base-100 border border-base-300 shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <Icon size={14} className="relative z-10 shrink-0" aria-hidden="true" />
                <span className="relative z-10">{slide.tabLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs font-mono tabular-nums text-base-content/60 mr-1.5">
            {activeIndex + 1} / {SLIDES.length}
          </span>
          {!reduceMotion && (
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? 'Resume slide rotation' : 'Pause slide rotation'}
              title={paused ? 'Resume' : 'Pause'}
              className="btn btn-ghost btn-square btn-sm h-8 w-8 min-h-8 min-w-8 border border-base-300"
            >
              {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => stepBy(-1)}
            aria-label="Previous slide"
            className="btn btn-ghost btn-square btn-sm h-8 w-8 min-h-8 min-w-8 border border-base-300"
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => stepBy(1)}
            aria-label="Next slide"
            className="btn btn-ghost btn-square btn-sm h-8 w-8 min-h-8 min-w-8 border border-base-300"
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Main animated carousel frame */}
      <div className="rounded-[calc(var(--radius-box)+4px)] border border-base-300 bg-base-100 shadow-sm overflow-hidden">
        {/* Progress bar along top edge */}
        <div className="h-0.5 w-full bg-base-200 overflow-hidden" aria-hidden="true">
          {!reduceMotion && !paused && !isHovered ? (
            <motion.div
              key={`progress-${activeIndex}`}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: AUTO_ADVANCE_MS / 1000, ease: 'linear' }}
              style={{ transformOrigin: 'left center' }}
              className="h-full w-full bg-primary/75"
            />
          ) : (
            <div
              className="h-full bg-primary/60 transition-[width] duration-200"
              style={{ width: `${((activeIndex + 1) / SLIDES.length) * 100}%` }}
            />
          )}
        </div>

        <div className="p-5 sm:p-7 lg:p-8 grid">
          {/* Hidden sizer stack locks outer card height to the tallest slide at every breakpoint */}
          {SLIDES.map((slide) => (
            <div
              key={`sizer-${slide.id}`}
              aria-hidden="true"
              inert
              className="col-start-1 row-start-1 invisible pointer-events-none select-none flex items-center"
            >
              <SlideContent slide={slide} />
            </div>
          ))}

          <div className="col-start-1 row-start-1 flex items-center min-w-0">
            <AnimatePresence mode="wait" initial={false} custom={direction}>
              <motion.div
                key={activeSlide.id}
                custom={direction}
                initial={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: direction * 24, filter: 'blur(2px)' }
                }
                animate={
                  reduceMotion
                    ? { opacity: 1 }
                    : { opacity: 1, x: 0, filter: 'blur(0px)' }
                }
                exit={
                  reduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: direction * -24, filter: 'blur(2px)' }
                }
                transition={{ duration: reduceMotion ? 0.14 : 0.24, ease: SLIDE_EASE }}
                className="w-full"
              >
                <SlideContent slide={activeSlide} />
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
