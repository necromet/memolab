import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Boxes, Code2, Cpu, GitBranch, Layers, Scale, Server } from 'lucide-react';
import { formatDocumentTitle } from '@memolab/config';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { PublicShell } from './PublicShell';

interface AboutPageProps {
  themeSettings: ReturnType<typeof useThemeSettings>;
}

const ARCHITECTURE_LAYERS = [
  {
    path: 'packages/config',
    pkg: '@memolab/config',
    role: 'Shared metadata validation, reading fonts, video URL parsing, safe return path validation, and route capability constants.',
    icon: Layers,
  },
  {
    path: 'packages/ui',
    pkg: '@memolab/ui',
    role: 'Shared document renderer, 13 BI chart/table/KPI widgets, Pyodide & DuckDB runtime bridge, artifact reader, and CSS design tokens used identically by the editor and /p/:slug reader.',
    icon: Boxes,
  },
  {
    path: 'components/ · lib/ · hooks/',
    pkg: 'React 19 Frontend',
    role: 'TipTap v3 extensions, WASM sandbox host & iframe compiler, interactive BI widgets, and Tailwind v4 + daisyUI 5 chrome.',
    icon: Code2,
  },
  {
    path: 'server/ · server/storageWorker.ts',
    pkg: 'Express 5 & Worker',
    role: 'Express 5 API backend, PostgreSQL adapters, scrypt auth, local/S3/R2 object storage, background artifact preview worker, external PG explorer, and /memolab-pack skill distribution.',
    icon: Server,
  },
] as const;

const TECH_STACK = [
  { area: 'Frontend UI', value: 'React 19, React Router 7, Tailwind CSS v4, daisyUI 5, Lucide icons' },
  { area: 'Document Editor', value: 'TipTap v3, CodeMirror 6, lowlight, KaTeX, Mermaid' },
  { area: 'Browser Compute', value: 'DuckDB-WASM (1.32), Pyodide (0.29), Apache Arrow' },
  { area: 'Data Visualization', value: 'Recharts 3 (13 chart & KPI types), SheetJS (xlsx)' },
  { area: 'Backend & DB', value: 'Node.js >= 26, Express 5, PostgreSQL 14+, express-session' },
  { area: 'Storage & Packaging', value: 'AWS S3 SDK, JSZip (/memolab-pack skill bundle), pdf-parse, mammoth' },
] as const;

export default function AboutPage({ themeSettings }: AboutPageProps) {
  const { authenticated } = useAuth();

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['About'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <PublicShell themeSettings={themeSettings}>
      {/* Intro */}
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="max-w-3xl space-y-4">
            <span className="badge badge-outline badge-sm border-base-300 font-mono text-base-content/75">
              Open Source · MIT Licensed
            </span>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">
              Why {MEMOLAB_BRAND_NAME} exists
            </h1>
            <p className="text-base text-base-content/75 leading-relaxed max-w-[60ch]">
              Technical teams often split their work across three separate tools: a note app for narrative context, a notebook or BI dashboard for queries and charts, and a static site generator to publish findings. {MEMOLAB_BRAND_NAME} unites all three in one self-hosted open-source workspace.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-10 pt-8 border-t border-base-300">
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-base-content">Browser-first compute</h2>
              <p className="text-sm text-base-content/75 leading-relaxed">
                DuckDB-WASM and Pyodide run inside your browser&apos;s isolated sandbox so exploratory analysis over local CSV, Parquet, and XLSX files stays responsive without external compute clusters.
              </p>
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-base-content">Identical editor &amp; reader parity</h2>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Both the private workspace and public <code className="font-mono text-xs text-primary">/p/:slug</code> reader render blocks and BI widgets from <code className="font-mono text-xs">@memolab/ui</code> so published memos look and execute faithfully.
              </p>
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-base-content">Owned data &amp; credentials</h2>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Everything persists to your own PostgreSQL database and local or S3/R2 storage, with the downloadable <code className="font-mono text-xs text-primary">/memolab-pack</code> skill for your own local coding agents.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Architecture */}
      <section id="architecture" className="border-b border-base-300 bg-base-200/45 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-8">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Architecture overview
            </h2>
            <p className="text-sm sm:text-base text-base-content/75 leading-relaxed">
              The repository is structured into shared workspace packages, a React 19 frontend, an Express 5 API server, and a background storage worker.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {ARCHITECTURE_LAYERS.map((layer) => {
              const Icon = layer.icon;
              return (
                <div key={layer.path} className="card bg-base-100 border border-base-300">
                  <div className="card-body p-5 gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-primary">{layer.pkg}</span>
                      <Icon size={16} className="text-base-content/70" aria-hidden="true" />
                    </div>
                    <div className="font-mono text-xs text-base-content/70 bg-base-200 px-2.5 py-1 rounded-field w-fit">
                      {layer.path}
                    </div>
                    <p className="text-sm text-base-content/75 leading-relaxed">
                      {layer.role}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Stack */}
      <section className="border-b border-base-300 bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-6">
          <div className="flex items-center gap-2.5">
            <Cpu size={18} className="text-primary" aria-hidden="true" />
            <h2 className="text-2xl font-bold tracking-tight">Technology stack</h2>
          </div>

          <div className="rounded-box border border-base-300 overflow-x-auto">
            <table className="table w-full">
              <thead>
                <tr className="bg-base-200/70 text-xs font-mono uppercase tracking-wider text-base-content/75">
                  <th>Layer</th>
                  <th>Technologies</th>
                </tr>
              </thead>
              <tbody>
                {TECH_STACK.map((row) => (
                  <tr key={row.area}>
                    <td className="font-semibold text-sm text-base-content whitespace-nowrap">{row.area}</td>
                    <td className="text-sm text-base-content/80">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Contributing & License */}
      <section id="contributing" className="border-b border-base-300 bg-base-200/45 scroll-mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6 space-y-4">
              <div className="flex items-center gap-2">
                <GitBranch size={18} className="text-primary" aria-hidden="true" />
                <h2 className="text-2xl font-bold tracking-tight">Contributing</h2>
              </div>
              <p className="text-sm text-base-content/75 leading-relaxed">
                Contributions require Node.js &gt;= 26 and PostgreSQL 14+. Before submitting a pull request, verify typechecking, the production + WASM sandbox build, and the test suites:
              </p>
              <div className="rounded-box border border-base-300 bg-base-100 p-4 font-mono text-xs space-y-1.5 text-base-content">
                <div><span className="text-base-content/55 mr-2">$</span>npm run typecheck</div>
                <div><span className="text-base-content/55 mr-2">$</span>npm run build</div>
                <div><span className="text-base-content/55 mr-2">$</span>npm test</div>
              </div>
              <ul className="text-sm text-base-content/75 space-y-1.5 list-disc list-inside">
                <li>Keep <code className="font-mono text-xs">@memolab/ui</code> free of Tailwind resets so editor and public reader stay aligned.</li>
                <li>Prefix browser <code className="font-mono text-xs">localStorage</code> keys with <code className="font-mono text-xs">memolab_</code>.</li>
              </ul>
            </div>

            <div id="license" className="lg:col-span-6 space-y-4 scroll-mt-16">
              <div className="flex items-center gap-2">
                <Scale size={18} className="text-primary" aria-hidden="true" />
                <h2 className="text-2xl font-bold tracking-tight">MIT License</h2>
              </div>
              <div className="rounded-box border border-base-300 bg-base-100 p-5 text-xs font-mono leading-relaxed text-base-content/80 space-y-3">
                <p className="font-semibold text-base-content">Copyright (c) 2026 Memolab Contributors</p>
                <p>
                  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the &ldquo;Software&rdquo;), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to the standard MIT License conditions.
                </p>
                <p className="text-base-content/65">
                  THE SOFTWARE IS PROVIDED &ldquo;AS IS&rdquo;, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-base-100">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-bold tracking-tight">
              {PUBLIC_SITE_FEATURES.showAuthLinks
                ? 'Explore the docs or jump into your workspace'
                : 'Explore the docs and features'}
            </h2>
            <p className="text-sm text-base-content/75">
              {PUBLIC_SITE_FEATURES.showPublicMemos
                ? 'See environment configuration, Docker Compose details, or published examples.'
                : 'See environment configuration, Docker Compose details, and full feature documentation.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Link to="/docs" className="ui-arrow-nudge btn btn-primary btn-sm gap-1.5">
              <span>Quick Start guide</span>
              <ArrowRight size={14} className="ui-arrow-icon" aria-hidden="true" />
            </Link>
            {PUBLIC_SITE_FEATURES.showAuthLinks && authenticated ? (
              <Link to="/notes" className="btn btn-outline btn-sm border-base-300">
                Open workspace
              </Link>
            ) : PUBLIC_SITE_FEATURES.showPublicMemos ? (
              <Link to="/p" className="btn btn-outline btn-sm border-base-300">
                Browse Public Memos
              </Link>
            ) : (
              <Link to="/docs/guide" className="btn btn-outline btn-sm border-base-300">
                Documentation
              </Link>
            )}
          </div>
        </div>
      </section>
    </PublicShell>
  );
}
