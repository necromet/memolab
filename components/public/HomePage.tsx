import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, BookOpen, CodeXml, Download, Link2, Play } from 'lucide-react';
import { formatDocumentTitle } from '@memolab/config';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { PublicShell } from './PublicShell';
import { LiveMemoArt } from './LiveMemoArt';
import styles from './PublicSite.module.css';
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
  const { authenticated, setupRequired, demoEditorEnabled, allowRegistration, oauthSignupAllowed } = useAuth();
  const reduceMotion = useReducedMotion();
  const [setupMode, setSetupMode] = useState<'docker' | 'local'>('docker');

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

  const canRegister = allowRegistration || oauthSignupAllowed;
  const [primaryHref, primaryLabel] = PUBLIC_SITE_FEATURES.showAuthLinks && authenticated ? ['/notes', 'Open workspace']
    : demoEditorEnabled ? ['/demo', 'Try the editor']
    : PUBLIC_SITE_FEATURES.showAuthLinks && setupRequired ? ['/register', 'Set up admin']
    : PUBLIC_SITE_FEATURES.showAuthLinks && canRegister ? ['/register', 'Get started']
    : ['/docs', 'Quick start'];

  const revealInitial = reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 };
  const revealAnimate = reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 };

  return (
    <PublicShell themeSettings={themeSettings}>
      <section className="overflow-x-clip border-b border-base-300">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-16 sm:pb-24">
          <div className="grid min-[56rem]:grid-cols-[1.04fr_1fr] items-center gap-7 min-[56rem]:gap-0 pt-12 sm:pt-16 min-[56rem]:py-14 xl:py-[4.5rem]">
            <div className="flex flex-col items-center min-[56rem]:items-start text-center min-[56rem]:text-left">
              <div className="inline-flex items-center gap-1.5 min-[375px]:gap-2.5 text-[11px] min-[375px]:text-xs sm:text-[13px] font-mono text-base-content/75">
                <CodeXml size={17} className="text-primary" aria-hidden="true" />
                Open source <span aria-hidden="true" className="text-primary">/</span> MIT License
                <span aria-hidden="true" className="text-primary">/</span> Self-hosted
              </div>
              <h1 className={cn(styles.headline, 'mt-5')}>
                Analytical memos<br />
                that <em>
                  run live.
                  <svg aria-hidden="true" className="absolute w-full -bottom-[.1em] left-0" viewBox="0 0 240 15">
                    <path fill="currentColor" d="M3 11C62-2 163-4 236 8Q241 10 236 11C167 5 79 5 5 15Q-1 15 3 11Z" />
                  </svg>
                </em>
              </h1>
              <p className="mt-7 max-w-[28rem] text-base lg:text-lg text-base-content/75 leading-relaxed text-balance">
                Run SQL and Python in your browser, write notes alongside your charts, and share the whole notebook as an interactive page.
              </p>
              <div className="mt-8 flex flex-wrap justify-center items-center gap-2.5 sm:gap-3.5">
                <Link to={primaryHref} className="ui-arrow-nudge btn btn-primary h-12 px-4 sm:px-6 gap-2 sm:text-[15px]">
                  {primaryLabel}
                  <ArrowRight size={17} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
                {demoEditorEnabled ? (
                  <Link to="/docs" className="btn btn-outline border-base-300 h-12 px-4 sm:px-5 gap-2 sm:text-[15px]">
                    <BookOpen size={17} aria-hidden="true" /> Quick start
                  </Link>
                ) : (
                  <a href="#preview" className="btn btn-outline border-base-300 h-12 px-4 sm:px-5 gap-2 sm:text-[15px]">
                    <Play size={15} aria-hidden="true" /> Live preview
                  </a>
                )}
              </div>
            </div>
            <LiveMemoArt />
          </div>

          <div id="preview" tabIndex={-1} className="scroll-mt-24 mt-5 min-[56rem]:mt-0 outline-none">
            <MemoWorkbenchPreview />
          </div>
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
                Inside the notebook
              </h2>
              <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
                Explore how the editor, queries, charts, and publishing work together.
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
                Host your own workspace
              </h2>
              <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
                Run PostgreSQL, Express, and local or S3/R2 storage with Docker Compose or Node 26+.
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
              <a href={MEMOLAB_SKILL_ZIP_URL} download="memolab-pack.zip" className="inline-flex items-center gap-2 text-sm link link-hover w-fit">
                <Download size={15} aria-hidden="true" /> Download /memolab-pack skill
              </a>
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
                        { prefix: '#', code: 'Set the origin, database password, secrets, and initial admin in .env', tone: 'muted' },
                        { prefix: '$', code: 'docker compose up -d --build', tone: 'primary' },
                        { prefix: '→', code: 'Open http://localhost:3101', tone: 'success' },
                      ]}
                      copyText={'cp .env.example .env\ndocker compose up -d --build'}
                    />
                  ) : (
                    <CodeSnippetBlock
                      title="Local Dev · Node >= 26 + PostgreSQL"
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
                          { prefix: '#', code: 'Set the origin, database password, secrets, and initial admin in .env', tone: 'muted' },
                          { prefix: '$', code: 'docker compose up -d --build', tone: 'primary' },
                          { prefix: '→', code: 'Open http://localhost:3101', tone: 'success' },
                        ]}
                        copyText={'cp .env.example .env\ndocker compose up -d --build'}
                      />
                    ) : (
                      <CodeSnippetBlock
                        title="Local Dev · Node >= 26 + PostgreSQL"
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

          {/* Direct-link sharing callout */}
          <div className="pt-8 border-t border-base-300 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-sm text-base-content/75">
              <Link2 size={15} className="text-primary shrink-0" aria-hidden="true" />
              <span>
                Share individual memos by direct link at{' '}
                <code className="font-mono text-xs text-primary">/p/:username/:slug</code> — unlisted by default.
              </span>
            </div>
            <Link
              to={primaryHref}
              className="ui-arrow-nudge btn btn-ghost btn-sm h-8 min-h-8 px-3 gap-1.5 text-base-content/80"
            >
              <span>{primaryLabel}</span>
              <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
            </Link>
          </div>
        </motion.div>
      </section>

      {/* 4. Minimal Closing CTA */}
      <section className="bg-base-200/50">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 sm:py-20 text-center flex flex-col items-center gap-5">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-balance">
            Ready to write your first live memo?
          </h2>
          <p className="text-sm sm:text-base text-base-content/75 max-w-[46ch] leading-relaxed">
            Start with a local dataset, add a query, and share your findings with a link.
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
