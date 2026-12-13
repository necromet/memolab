import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Download, Globe, Terminal } from 'lucide-react';
import {
  PORTFOLIO_CATEGORIES,
  formatDocumentTitle,
  type PublicPortfolioEntry,
} from '@memolab/config';
import { NoteIcon } from '@memolab/ui/note-icons';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PublicShell } from './PublicShell';
import { MemoWorkbenchPreview } from './MemoWorkbenchPreview';
import { LandingShowcaseCarousel } from './LandingShowcaseCarousel';
import { CodeSnippetBlock } from './CodeSnippetBlock';
import { MEMOLAB_SKILL_ZIP_URL } from '../shared/MemolabSkill';
import { cn } from '../../lib/utils';

interface HomePageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export default function HomePage({ themeSettings }: HomePageProps) {
  const { authenticated, setupRequired } = useAuth();
  const reduceMotion = useReducedMotion();
  const [setupMode, setSetupMode] = useState<'docker' | 'local'>('docker');
  const [publishedNotes, setPublishedNotes] = useState<PublicPortfolioEntry[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(
      ['Open-Source Analytical Notebook & BI Workspace'],
      MEMOLAB_BRAND_NAME,
    );
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/public/notes', { signal: controller.signal, cache: 'no-cache' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data.notes) && !controller.signal.aborted) {
          setPublishedNotes(data.notes.slice(0, 3));
        }
      })
      .catch(() => {
        // Keep section minimal when API is offline or empty
      })
      .finally(() => {
        if (!controller.signal.aborted) setNotesLoading(false);
      });
    return () => controller.abort();
  }, []);

  const primaryHref = authenticated ? '/notes' : '/login';
  const primaryLabel = authenticated
    ? 'Open workspace'
    : setupRequired
      ? 'Create admin account'
      : 'Sign in';

  const revealInitial = reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 };
  const revealAnimate = reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 };

  return (
    <PublicShell themeSettings={themeSettings}>
      {/* 1. Centered Editorial Hero + Wide Interactive Preview */}
      <section className="relative overflow-x-clip border-b border-base-300 bg-base-100">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_50%_at_50%_-10%,color-mix(in_oklab,var(--color-primary)_11%,transparent),transparent_72%)]"
        />

        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-16 sm:pt-20 sm:pb-20 lg:pt-24 lg:pb-24">
          <div className="max-w-2xl mx-auto text-center flex flex-col items-center gap-5">
            <motion.div
              initial={revealInitial}
              animate={revealAnimate}
              transition={{ duration: 0.28, ease: EASE_OUT }}
              className="inline-flex items-center gap-2 text-xs font-mono text-base-content/70"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-success" aria-hidden="true" />
              <span>Open source · MIT License · Self-hosted</span>
            </motion.div>

            <motion.h1
              initial={revealInitial}
              animate={revealAnimate}
              transition={{ duration: 0.34, delay: reduceMotion ? 0 : 0.05, ease: EASE_OUT }}
              className="text-4xl sm:text-5xl lg:text-[3.35rem] font-bold tracking-tight leading-[1.08] text-balance text-base-content"
            >
              Analytical memos that run live.
            </motion.h1>

            <motion.p
              initial={revealInitial}
              animate={revealAnimate}
              transition={{ duration: 0.34, delay: reduceMotion ? 0 : 0.1, ease: EASE_OUT }}
              className="text-base sm:text-lg text-base-content/75 leading-relaxed max-w-[48ch] text-pretty"
            >
              Write structured prose, query local files with DuckDB SQL and Python in the browser, and publish interactive pages from one workspace.
            </motion.p>

            <motion.div
              initial={revealInitial}
              animate={revealAnimate}
              transition={{ duration: 0.34, delay: reduceMotion ? 0 : 0.14, ease: EASE_OUT }}
              className="flex flex-wrap items-center justify-center gap-3 pt-1"
            >
              <Link
                to={primaryHref}
                className="ui-arrow-nudge btn btn-primary btn-md h-11 min-h-11 px-5 gap-2"
              >
                <span>{primaryLabel}</span>
                <ArrowRight size={16} className="ui-arrow-icon" aria-hidden="true" />
              </Link>
              <Link
                to="/docs"
                className="btn btn-outline btn-md h-11 min-h-11 px-4 border-base-300 gap-2"
              >
                <Terminal size={15} aria-hidden="true" />
                <span>Quick Start</span>
              </Link>
              <a
                href={MEMOLAB_SKILL_ZIP_URL}
                download="memolab-pack.zip"
                className="btn btn-outline btn-md h-11 min-h-11 px-4 border-base-300 gap-2"
              >
                <Download size={15} aria-hidden="true" />
                <span>/memolab-pack Skill</span>
              </a>
            </motion.div>
          </div>

          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 18, scale: 0.985 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.42, delay: reduceMotion ? 0 : 0.18, ease: EASE_OUT }}
            className="mt-12 sm:mt-14 max-w-5xl mx-auto"
          >
            <MemoWorkbenchPreview />
          </motion.div>
        </div>
      </section>

      {/* 2. Interactive Capability Carousel */}
      <section className="border-b border-base-300 bg-base-200/40">
        <motion.div
          initial={revealInitial}
          whileInView={revealAnimate}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.36, ease: EASE_OUT }}
          className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20"
        >
          <div className="flex flex-wrap items-end justify-between gap-4 mb-8 sm:mb-10">
            <div className="space-y-2 max-w-xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                One workspace, four integrated layers
              </h2>
              <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
                Move from raw dataset to interactive public memo without juggling separate tools.
              </p>
            </div>
            <Link
              to="/features"
              className="ui-arrow-nudge btn btn-outline btn-sm h-9 min-h-9 px-3.5 border-base-300 gap-1.5 shrink-0"
            >
              <span>All features</span>
              <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
            </Link>
          </div>

          <LandingShowcaseCarousel />
        </motion.div>
      </section>

      {/* 3. Self-Host Quickly + Public Memos */}
      <section className="border-b border-base-300 bg-base-100">
        <motion.div
          initial={revealInitial}
          whileInView={revealAnimate}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.36, ease: EASE_OUT }}
          className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-14"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            <div className="lg:col-span-5 flex flex-col gap-4">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                Self-host on your own stack
              </h2>
              <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
                Run PostgreSQL, Express, and local or S3/R2 storage with Docker Compose or Node 20+.
              </p>

              <div role="tablist" aria-label="Deployment method" className="tabs tabs-box inline-flex w-fit">
                <button
                  type="button"
                  role="tab"
                  aria-selected={setupMode === 'docker'}
                  onClick={() => setSetupMode('docker')}
                  className={cn('tab text-xs font-medium min-h-8', setupMode === 'docker' && 'tab-active')}
                >
                  Docker Compose
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={setupMode === 'local'}
                  onClick={() => setSetupMode('local')}
                  className={cn('tab text-xs font-medium min-h-8', setupMode === 'local' && 'tab-active')}
                >
                  Local Dev
                </button>
              </div>

              <div>
                <Link
                  to="/docs"
                  className="ui-arrow-nudge link link-primary text-sm font-medium inline-flex items-center gap-1.5 min-h-9"
                >
                  <span>Full self-hosting guide</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-7 min-w-0 grid">
              {/* Hidden sizer stack keeps the setup card height fixed across tabs */}
              {(['docker', 'local'] as const).map((mode) => (
                <div
                  key={`setup-sizer-${mode}`}
                  aria-hidden="true"
                  inert
                  className="col-start-1 row-start-1 invisible pointer-events-none select-none min-w-0"
                >
                  {mode === 'docker' ? (
                    <CodeSnippetBlock
                      title="Docker Compose · Port 3101"
                      lines={[
                        { prefix: '$', code: 'cp .env.example .env' },
                        { prefix: '#', code: 'Configure SESSION_SECRET, DB_ENCRYPTION_KEY, MEMOLAB_ADMIN_PASSWORD', tone: 'muted' },
                        { prefix: '$', code: 'docker compose up -d --build', tone: 'primary' },
                        { prefix: '→', code: 'Open http://localhost:3101', tone: 'success' },
                      ]}
                      copyText={'cp .env.example .env\ndocker compose up -d --build'}
                    />
                  ) : (
                    <CodeSnippetBlock
                      title="Local Dev · Node >= 20 + PostgreSQL"
                      lines={[
                        { prefix: '$', code: 'npm install && cp .env.example .env' },
                        { prefix: '$', code: 'npm run db:migrate' },
                        { prefix: '$', code: 'npm run dev', tone: 'primary' },
                        { prefix: '→', code: 'API :3101 · Vite :5173', tone: 'success' },
                      ]}
                      copyText={'npm install && cp .env.example .env\nnpm run db:migrate\nnpm run dev'}
                    />
                  )}
                </div>
              ))}

              <div className="col-start-1 row-start-1 min-w-0">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={setupMode}
                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: reduceMotion ? 0.12 : 0.18, ease: EASE_OUT }}
                  >
                    {setupMode === 'docker' ? (
                      <CodeSnippetBlock
                        title="Docker Compose · Port 3101"
                        lines={[
                          { prefix: '$', code: 'cp .env.example .env' },
                          { prefix: '#', code: 'Configure SESSION_SECRET, DB_ENCRYPTION_KEY, MEMOLAB_ADMIN_PASSWORD', tone: 'muted' },
                          { prefix: '$', code: 'docker compose up -d --build', tone: 'primary' },
                          { prefix: '→', code: 'Open http://localhost:3101', tone: 'success' },
                        ]}
                        copyText={'cp .env.example .env\ndocker compose up -d --build'}
                      />
                    ) : (
                      <CodeSnippetBlock
                        title="Local Dev · Node >= 20 + PostgreSQL"
                        lines={[
                          { prefix: '$', code: 'npm install && cp .env.example .env' },
                          { prefix: '$', code: 'npm run db:migrate' },
                          { prefix: '$', code: 'npm run dev', tone: 'primary' },
                          { prefix: '→', code: 'API :3101 · Vite :5173', tone: 'success' },
                        ]}
                        copyText={'npm install && cp .env.example .env\nnpm run db:migrate\nnpm run dev'}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>

          {/* Public memos from this instance */}
          {!notesLoading && publishedNotes.length > 0 ? (
            <div className="pt-12 border-t border-base-300 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-lg font-semibold tracking-tight text-base-content">
                  Public Memos
                </h3>
                <Link
                  to="/p"
                  className="ui-arrow-nudge link link-primary text-sm font-medium inline-flex items-center gap-1"
                >
                  <span>Browse Public Memos</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {publishedNotes.map((entry) => {
                  const target =
                    entry.canonicalPath || `/p/${encodeURIComponent(entry.slug || entry.id)}`;
                  return (
                    <Link
                      key={entry.id}
                      to={target}
                      className="ui-interactive-card card bg-base-100 border border-base-300"
                    >
                      <div className="card-body p-5 gap-2">
                        <div className="flex items-center gap-2 text-xs font-mono text-base-content/65">
                          <NoteIcon
                            icon={entry.icon || 'FileText'}
                            size={14}
                            style={entry.iconColor ? { color: entry.iconColor } : undefined}
                          />
                          <span>
                            {entry.category ? PORTFOLIO_CATEGORIES[entry.category] : 'Memo'}
                          </span>
                        </div>
                        <h4 className="text-base font-semibold text-base-content line-clamp-2">
                          {entry.title || 'Untitled'}
                        </h4>
                        {entry.summary && (
                          <p className="text-sm text-base-content/75 line-clamp-2">
                            {entry.summary}
                          </p>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="pt-8 border-t border-base-300 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 text-sm text-base-content/75">
                <Globe size={15} className="text-primary shrink-0" aria-hidden="true" />
                <span>
                  Published memos on this instance appear at{' '}
                  <code className="font-mono text-xs text-primary">/p/:slug</code>.
                </span>
              </div>
              <Link
                to="/p"
                className="ui-arrow-nudge btn btn-ghost btn-sm h-8 min-h-8 px-3 gap-1.5 text-base-content/80"
              >
                <span>Browse Public Memos</span>
                <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
              </Link>
            </div>
          )}
        </motion.div>
      </section>

      {/* 4. Minimal Closing CTA */}
      <section className="bg-base-200/50">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 sm:py-20 text-center flex flex-col items-center gap-5">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance">
            Ready to write your first live memo?
          </h2>
          <p className="text-sm sm:text-base text-base-content/75 max-w-[46ch] leading-relaxed">
            Every query runs in your browser sandbox and every note stays in your own PostgreSQL database.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Link
              to={primaryHref}
              className="ui-arrow-nudge btn btn-primary btn-md h-11 min-h-11 px-5 gap-2"
            >
              <span>{primaryLabel}</span>
              <ArrowRight size={16} className="ui-arrow-icon" aria-hidden="true" />
            </Link>
            <Link
              to="/about"
              className="btn btn-outline btn-md h-11 min-h-11 px-4 border-base-300"
            >
              About Memolab
            </Link>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
