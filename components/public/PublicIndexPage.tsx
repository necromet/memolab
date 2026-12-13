import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  FileText,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  PORTFOLIO_CATEGORIES,
  formatDocumentTitle,
  type PublicPortfolioEntry,
} from '@memolab/config';
import { NoteIcon } from '@memolab/ui/note-icons';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PublicShell } from './PublicShell';
import './Pages.css';

interface PublicIndexPageProps {
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

export default function PublicIndexPage({ themeSettings }: PublicIndexPageProps) {
  const [entries, setEntries] = useState<PublicPortfolioEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['Public Memos'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch('/api/public/notes', { signal: controller.signal, cache: 'no-cache' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data.notes)) throw new Error('Invalid response');
        if (!controller.signal.aborted) setEntries(data.notes);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('Could not load public memos.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      if (entry.category) {
        counts.set(entry.category, (counts.get(entry.category) || 0) + 1);
      }
    }
    return Object.entries(PORTFOLIO_CATEGORIES)
      .filter(([key]) => counts.has(key))
      .map(([key, label]) => ({ key, label, count: counts.get(key) || 0 }));
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (selectedCategory !== 'all' && entry.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        entry.title,
        entry.summary,
        entry.projectName,
        ...(entry.tags || []),
        ...(entry.technologies || []),
        ...(entry.languages || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [entries, search, selectedCategory]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  return (
    <PublicShell themeSettings={themeSettings}>
      <div className="pages-section !pt-10">
        <div className="pages-header">
          <h1 className="text-3xl font-bold tracking-tight text-base-content mb-2">
            Public Memos
          </h1>
          <p className="pages-subtitle">
            Interactive memos, SQL/DuckDB datasets, Python notebooks, and analytical reports published with {MEMOLAB_BRAND_NAME}.
          </p>
        </div>

        <div className="pages-controls flex flex-wrap items-center gap-3 mb-6">
          <label className="input input-md w-full sm:flex-1 sm:min-w-[220px] bg-base-200/70">
            <Search size={15} aria-hidden="true" className="opacity-55 shrink-0" />
            <input
              type="search"
              aria-label="Search public memos"
              placeholder="Search titles, summaries, tags…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="grow text-sm"
            />
          </label>

          {categories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by category">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                aria-pressed={selectedCategory === 'all'}
                className={`btn btn-xs ${
                  selectedCategory === 'all' ? 'btn-primary' : 'btn-outline border-base-300'
                }`}
              >
                All ({entries.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setSelectedCategory(cat.key)}
                  aria-pressed={selectedCategory === cat.key}
                  className={`btn btn-xs ${
                    selectedCategory === cat.key ? 'btn-primary' : 'btn-outline border-base-300'
                  }`}
                >
                  {cat.label} ({cat.count})
                </button>
              ))}
            </div>
          )}
        </div>

        {loading ? (
          <div className="pages-loading" role="status" aria-label="Loading public memos">
            <span className="pages-loading-label">
              <FileText size={15} aria-hidden="true" /> Loading public memos…
            </span>
            <div className="pages-grid" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="pages-skeleton">
                  <span />
                  <span />
                  <span />
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="alert alert-error alert-soft justify-between gap-4" role="alert">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertCircle size={16} aria-hidden="true" className="shrink-0" />
              <span className="text-sm break-words">{error}</span>
            </div>
            <button type="button" onClick={retry} className="btn btn-outline btn-sm gap-1.5 shrink-0">
              <RefreshCw size={14} aria-hidden="true" />
              <span>Try again</span>
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card border border-base-300 bg-base-100 p-10 text-center items-center">
            <Sparkles size={24} className="mx-auto mb-3 text-base-content/70" aria-hidden="true" />
            <h2 className="text-base font-medium text-base-content mb-1">
              {entries.length === 0 ? 'No public memos yet' : 'No memos match your search'}
            </h2>
            <p className="text-xs text-base-content/70 mb-4">
              {entries.length === 0
                ? 'Open a memo in the workspace and use Portfolio/Publish settings to publish it here.'
                : 'Try clearing the search query or selecting All categories.'}
            </p>
            {entries.length === 0 && (
              <Link
                to="/notes"
                className="btn btn-primary btn-sm gap-1.5"
              >
                <span>Open workspace</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
        ) : (
          <div className="pages-grid">
            {filtered.map((entry, idx) => {
              const target = entry.canonicalPath || `/p/${encodeURIComponent(entry.slug || entry.id)}`;
              const chips = [...new Set([...(entry.technologies || []), ...(entry.languages || []), ...(entry.tags || [])])].slice(0, 4);
              const date = entry.publishedAt ? new Date(entry.publishedAt) : null;
              const dateText = date && Number.isFinite(date.getTime())
                ? date.toLocaleDateString(undefined, { dateStyle: 'medium' })
                : null;
              return (
                <Link
                  key={entry.id}
                  to={target}
                  className="page-card"
                  style={{ '--page-enter-delay': `${Math.min(idx * 30, 180)}ms` } as React.CSSProperties}
                >
                  {entry.coverUrl && (
                    <div className="h-36 -mx-6 -mt-6 mb-4 overflow-hidden rounded-t-[11px] bg-base-200">
                      <img src={entry.coverUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
                    </div>
                  )}
                  <div className="page-meta">
                    <span className="inline-flex items-center gap-1">
                      <NoteIcon icon={entry.icon || 'FileText'} size={13} style={entry.iconColor ? { color: entry.iconColor } : undefined} />
                      <span>{entry.category ? PORTFOLIO_CATEGORIES[entry.category] : 'Memo'}</span>
                    </span>
                    {dateText && (
                      <span className="ml-auto inline-flex items-center gap-1">
                        <Calendar size={11} aria-hidden="true" />
                        {dateText}
                      </span>
                    )}
                  </div>
                  <h2 className="page-card-title">{entry.title || 'Untitled'}</h2>
                  {entry.summary && <p className="page-card-summary">{entry.summary}</p>}
                  {chips.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {chips.map((tag) => (
                        <span
                          key={tag}
                          className="badge badge-outline badge-xs border-base-300 bg-base-200 gap-1 text-[11px] text-base-content/75"
                        >
                          <TechnologyIcon name={tag} size={12} />
                          <span>{tag}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <span className="page-card-footer">
                    <span>Read memo</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </PublicShell>
  );
}
