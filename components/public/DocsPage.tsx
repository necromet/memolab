import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  RefreshCw,
  Server,
  Terminal,
} from 'lucide-react';
import { formatDocumentTitle } from '@memolab/config';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { PublicShell } from './PublicShell';
import { CodeSnippetBlock } from './CodeSnippetBlock';
import { MemolabSkillCard } from '../shared/MemolabSkill';
import { cn } from '../../lib/utils';

interface DocsPageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

interface HealthState {
  status: 'loading' | 'ok' | 'error';
  db?: string;
  error?: string;
}

type EnvCategory = 'All' | 'Server' | 'PostgreSQL' | 'Security & Auth' | 'Storage' | 'Analytics & Embeds';

interface EnvVarSpec {
  name: string;
  category: Exclude<EnvCategory, 'All'>;
  defaultValue: string;
  purpose: string;
}

const ENV_VARS: EnvVarSpec[] = [
  { name: 'NODE_ENV', category: 'Server', defaultValue: 'development', purpose: 'Runtime mode (development or production).' },
  { name: 'SERVER_PORT / VITE_PORT', category: 'Server', defaultValue: '3101 / 5173', purpose: 'Express API port and Vite development client port.' },
  { name: 'PUBLIC_ORIGIN', category: 'Server', defaultValue: 'http://localhost:5173', purpose: 'Canonical HTTPS/HTTP origin for CORS, trusted origin checks, and links.' },
  { name: 'PG_HOST / PG_PORT / PG_DATABASE', category: 'PostgreSQL', defaultValue: '127.0.0.1 : 5432 / memolab', purpose: 'Primary PostgreSQL application database connection.' },
  { name: 'AUTO_MIGRATE', category: 'PostgreSQL', defaultValue: 'true', purpose: 'Automatically create and update core & storage tables on server boot.' },
  { name: 'SESSION_SECRET', category: 'Security & Auth', defaultValue: '32+ random chars', purpose: 'Signs PostgreSQL-backed session cookies (required in production).' },
  { name: 'DB_ENCRYPTION_KEY', category: 'Security & Auth', defaultValue: '32+ random chars', purpose: 'AES-256-GCM key encrypting external DB credentials and settings.' },
  { name: 'MEMOLAB_ADMIN_USERNAME / PASSWORD', category: 'Security & Auth', defaultValue: 'unset', purpose: 'Create the initial admin on an empty database. Required on first production startup.' },
  { name: 'MEMOLAB_ALLOW_REGISTRATION', category: 'Security & Auth', defaultValue: 'false', purpose: 'Allow visitors to create a password account on /register.' },
  { name: 'MEMOLAB_DEMO_MODE', category: 'Security & Auth', defaultValue: 'false', purpose: 'Enable the browser-local demo editor and restrict the server workspace to admins.' },
  { name: 'STORAGE_ENABLED / STORAGE_BACKEND', category: 'Storage', defaultValue: 'true / local', purpose: 'Enable file artifacts via local disk, Amazon S3, or Cloudflare R2.' },
  { name: 'DATA_PROJECTS_ENABLED', category: 'Analytics & Embeds', defaultValue: 'false', purpose: 'Enable managed PostgreSQL Data Projects & Saved Views for CSV imports.' },
  { name: 'NOTE_DASHBOARDS_ENABLED', category: 'Analytics & Embeds', defaultValue: 'false', purpose: 'Allow Apache Superset & Tableau dashboard embeds inside memos.' },
];

const ENV_CATEGORIES: EnvCategory[] = [
  'All',
  'Server',
  'PostgreSQL',
  'Security & Auth',
  'Storage',
  'Analytics & Embeds',
];

const NPM_SCRIPTS = [
  { command: 'npm run dev', description: 'Start Express API (:3101), Vite dev client (:5173), and storage preview worker.' },
  { command: 'npm run build', description: 'Build production frontend and isolated WASM sandbox bundle into dist/.' },
  { command: 'npm run start', description: 'Run production Express server serving both /api/* and dist/.' },
  { command: 'npm run db:migrate', description: 'Apply core, storage/artifact, and optional Data Projects PostgreSQL schemas.' },
  { command: 'npm run worker:storage', description: 'Run the standalone storage & artifact preview worker.' },
  { command: 'npm run typecheck', description: 'Run TypeScript typechecking (tsc --noEmit).' },
  { command: 'npm test', description: 'Run UI, WASM, notes, artifacts, and auth automated test suites.' },
] as const;

export default function DocsPage({ themeSettings }: DocsPageProps) {
  const { authenticated, setupRequired } = useAuth();
  const [envFilter, setEnvFilter] = useState<EnvCategory>('All');
  const [health, setHealth] = useState<HealthState>({ status: 'loading' });

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['Quick Start'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    setHealth({ status: 'loading' });
    try {
      const res = await fetch('/api/health', { cache: 'no-store', signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (!signal?.aborted) {
        setHealth({ status: 'ok', db: data.db || 'connected' });
      }
    } catch (err: any) {
      if (!signal?.aborted) {
        setHealth({ status: 'error', error: err?.message || 'API health endpoint unreachable' });
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal);
    return () => controller.abort();
  }, [checkHealth]);

  const filteredEnv = useMemo(() => {
    if (envFilter === 'All') return ENV_VARS;
    return ENV_VARS.filter((item) => item.category === envFilter);
  }, [envFilter]);

  return (
    <PublicShell themeSettings={themeSettings}>
      {/* Header + Live Instance Status */}
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 space-y-4">
              <span className="badge badge-outline badge-sm border-base-300 font-mono text-base-content/75">
                Self-Hosting &amp; Development
              </span>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">
                Quick Start Guide
              </h1>
              <p className="text-base text-base-content/75 leading-relaxed max-w-[56ch]">
                Run Memolab with Docker Compose for production self-hosting or launch the Vite + Express development stack locally against PostgreSQL 14+.
              </p>
              <div>
                <Link
                  to="/docs/guide"
                  className="ui-arrow-nudge link link-primary text-sm font-medium inline-flex items-center gap-1.5"
                >
                  <span>Read feature documentation &amp; all slash commands</span>
                  <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-box border border-base-300 bg-base-200/50 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-base-content">
                    <Server size={15} className="text-primary" aria-hidden="true" />
                    <span>Current Instance Status</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void checkHealth()}
                    className="btn btn-ghost btn-xs gap-1 text-base-content/75"
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    <span>Recheck</span>
                  </button>
                </div>

                {health.status === 'loading' ? (
                  <div className="flex items-center gap-2 text-xs text-base-content/75" role="status">
                    <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                    <span>Checking /api/health…</span>
                  </div>
                ) : health.status === 'ok' ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-medium text-success">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>API healthy · PostgreSQL {health.db}</span>
                    </div>
                    <p className="text-xs text-base-content/75">
                      {authenticated
                        ? 'Your session is active. Open the workspace to manage memos and storage.'
                        : setupRequired
                          ? 'No admin user exists yet. Visit Sign in to complete first-run setup.'
                          : 'Admin account configured. Sign in to access your private workspace.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center gap-2 font-medium text-warning">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>Backend check failed: {health.error}</span>
                    </div>
                    <p className="text-base-content/75">
                      Ensure PostgreSQL and the Express server (<code className="font-mono">npm run dev:server</code>) are running.
                    </p>
                  </div>
                )}

                {PUBLIC_SITE_FEATURES.showAuthLinks && (
                  <div className="pt-1">
                    <Link
                      to={authenticated ? '/notes' : '/login'}
                      className="btn btn-primary btn-xs gap-1.5"
                    >
                      <span>
                        {authenticated
                          ? 'Open workspace'
                          : setupRequired
                            ? 'Create admin account'
                            : 'Sign in'}
                      </span>
                      <ArrowRight size={12} aria-hidden="true" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Option 1 & Option 2 */}
      <section id="docker" className="border-b border-base-300 bg-base-200/45 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              <span className="font-mono text-xs font-semibold text-primary">Option 1 · Recommended</span>
              <h2 className="text-2xl font-bold tracking-tight">Docker Compose</h2>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Starts three coordinated containers from <code className="font-mono text-xs">docker-compose.yml</code>: <code className="font-mono text-xs">postgres:16-alpine</code>, <code className="font-mono text-xs">memolab</code> on port <code className="font-mono text-xs">3101</code>, and <code className="font-mono text-xs">memolab-worker</code> for background file preview parsing.
              </p>
              <p className="text-xs text-base-content/75 leading-relaxed">
                Use <code className="font-mono">openssl rand -hex 32</code> separately for the database password, session secret, encryption key, and initial admin password. The app listens on host loopback by default. See the README for public HTTPS hosting and the demo editor.
              </p>
            </div>
            <div className="lg:col-span-7 min-w-0">
              <CodeSnippetBlock
                title="Docker Compose Setup"
                lines={[
                  { prefix: '$', code: 'cp .env.example .env' },
                  { prefix: '#', code: 'Set PUBLIC_ORIGIN=http://localhost:3101, PG_PASSWORD, SESSION_SECRET, DB_ENCRYPTION_KEY', tone: 'muted' },
                  { prefix: '#', code: 'Set MEMOLAB_ADMIN_USERNAME and MEMOLAB_ADMIN_PASSWORD', tone: 'muted' },
                  { prefix: '$', code: 'docker compose up -d --build', tone: 'primary' },
                  { prefix: '→', code: 'Open http://localhost:3101', tone: 'success' },
                ]}
                copyText={'cp .env.example .env\ndocker compose up -d --build'}
              />
            </div>
          </div>

          <div className="border-t border-base-300 pt-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-3">
              <span className="font-mono text-xs font-semibold text-primary">Option 2 · Development</span>
              <h2 className="text-2xl font-bold tracking-tight">Local Node.js &amp; PostgreSQL</h2>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Requires Node.js &gt;= 20 and PostgreSQL 14+. Point <code className="font-mono text-xs">PG_*</code> variables in <code className="font-mono text-xs">.env</code> to an existing database (for example <code className="font-mono text-xs">createdb memolab</code>).
              </p>
              <p className="text-xs text-base-content/75 leading-relaxed">
                If <code className="font-mono">MEMOLAB_ADMIN_USERNAME</code> and <code className="font-mono">MEMOLAB_ADMIN_PASSWORD</code> are left unset, opening <code className="font-mono">/login</code> presents the one-time Create Admin Account flow.
              </p>
            </div>
            <div className="lg:col-span-7 min-w-0">
              <CodeSnippetBlock
                title="Local Development Setup"
                lines={[
                  { prefix: '$', code: 'npm install' },
                  { prefix: '$', code: 'cp .env.example .env' },
                  { prefix: '$', code: 'npm run db:migrate' },
                  { prefix: '$', code: 'npm run dev', tone: 'primary' },
                  { prefix: '→', code: 'Open http://localhost:5173', tone: 'success' },
                ]}
                copyText={'npm install\ncp .env.example .env\nnpm run db:migrate\nnpm run dev'}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Agent Skill Download */}
      <section id="skill" className="border-b border-base-300 bg-base-100 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="space-y-2 max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight">Download the /memolab-pack agent skill</h2>
            <p className="text-sm text-base-content/75">
              Package any repository or analysis into native MemoLab memos directly from your local coding agent — no server-side LLM keys required.
            </p>
          </div>
          <MemolabSkillCard />
        </div>
      </section>

      {/* Environment Variables */}
      <section id="env" className="border-b border-base-300 bg-base-100 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="space-y-2 max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight">Environment variables</h2>
            <p className="text-sm text-base-content/75">
              Key configuration options documented in <code className="font-mono text-xs">.env.example</code>.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter environment variables">
            {ENV_CATEGORIES.map((category) => {
              const active = envFilter === category;
              return (
                <button
                  key={category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setEnvFilter(category)}
                  className={cn(
                    'btn btn-sm h-8 min-h-8 px-3 gap-1.5 text-xs',
                    active
                      ? 'bg-primary/15 text-base-content border border-primary font-semibold'
                      : 'btn-outline border-[var(--border-300)]',
                  )}
                >
                  {active && <Check size={11} className="text-primary shrink-0" aria-hidden="true" />}
                  <span>{category}</span>
                </button>
              );
            })}
          </div>

          <div className="rounded-box border border-base-300 overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr className="bg-base-200/70 font-mono text-xs text-base-content/75">
                  <th>Variable</th>
                  <th>Category</th>
                  <th>Default</th>
                  <th>Purpose</th>
                </tr>
              </thead>
              <tbody>
                {filteredEnv.map((env) => (
                  <tr key={env.name}>
                    <td className="font-mono text-xs font-semibold text-primary whitespace-nowrap">{env.name}</td>
                    <td className="text-xs text-base-content/75 whitespace-nowrap">{env.category}</td>
                    <td className="font-mono text-xs text-base-content/80 whitespace-nowrap">{env.defaultValue}</td>
                    <td className="text-xs sm:text-sm text-base-content/80">{env.purpose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Scripts */}
      <section id="scripts" className="bg-base-200/45 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="flex items-center gap-2.5">
            <Terminal size={18} className="text-primary" aria-hidden="true" />
            <h2 className="text-2xl font-bold tracking-tight">NPM Scripts</h2>
          </div>

          <div className="rounded-box border border-base-300 bg-base-100 overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr className="bg-base-200/70 font-mono text-xs text-base-content/75">
                  <th>Command</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {NPM_SCRIPTS.map((script) => (
                  <tr key={script.command}>
                    <td className="font-mono text-xs font-semibold text-primary whitespace-nowrap">
                      {script.command}
                    </td>
                    <td className="text-sm text-base-content/80">{script.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
