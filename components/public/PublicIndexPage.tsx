import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  Flame,
  FolderKanban,
  Hash,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  TrendingUp,
  User,
  X,
} from 'lucide-react';
import {
  PORTFOLIO_CATEGORIES,
  formatDocumentTitle,
  type PublicPortfolioEntry,
} from '@memolab/config';
import { NoteIcon } from '@memolab/ui/note-icons';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { cn } from '../../lib/utils';
import { memoCoverTransitionName, navigateWithViewTransition } from '../../lib/viewTransition';
import { PublicShell } from './PublicShell';
import { MemoLoadingArt, MemoSearchEmptyArt, PublicMemosHeroArt } from './PublicMemoArtwork';
import { RollingCounter } from './RollingCounter';
import { StarButton, requestPublicMemoStar } from './StarButton';
import styles from './PublicSite.module.css';
import './Pages.css';

interface PublicIndexPageProps {
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

type SortOrder = 'hot-week' | 'hot-month' | 'popular' | 'newest' | 'oldest' | 'title';
type PopularWindow = 'week' | 'month' | 'all';

const VALID_SORTS = new Set<SortOrder>(['hot-week', 'hot-month', 'popular', 'newest', 'oldest', 'title']);
const VALID_WINDOWS = new Set<PopularWindow>(['week', 'month', 'all']);

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const CATEGORY_PILL_SPRING = { type: 'spring' as const, visualDuration: 0.28, bounce: 0.14 };
const CARD_LAYOUT_SPRING = { type: 'spring' as const, visualDuration: 0.28, bounce: 0.08 };
const POPULAR_WINDOWS: Array<{ key: PopularWindow; label: string; sortKey: SortOrder; badgeSuffix: string }> = [
  { key: 'week', label: 'This week', sortKey: 'hot-week', badgeSuffix: 'this week' },
  { key: 'month', label: 'This month', sortKey: 'hot-month', badgeSuffix: 'this month' },
  { key: 'all', label: 'All time', sortKey: 'popular', badgeSuffix: 'stars' },
];
const MAX_VISIBLE_TAGS = 10;

function formatShortDate(iso?: string): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function getEntryTags(entry: PublicPortfolioEntry): string[] {
  return [
    ...new Set(
      [...(entry.tags || []), ...(entry.technologies || []), ...(entry.languages || [])]
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

function getAuthorLabel(entry: PublicPortfolioEntry): string | null {
  const display = entry.author?.displayName?.trim();
  const handle = entry.author?.username?.trim();
  return display || (handle ? `@${handle}` : null);
}

function getCategoryLabel(category?: string): string | null {
  if (!category || !Object.hasOwn(PORTFOLIO_CATEGORIES, category)) return null;
  return PORTFOLIO_CATEGORIES[category as keyof typeof PORTFOLIO_CATEGORIES];
}

function sortEntries(list: PublicPortfolioEntry[], sortOrder: SortOrder): PublicPortfolioEntry[] {
  const sorted = [...list];
  if (sortOrder === 'hot-week') {
    sorted.sort(
      (a, b) =>
        (b.starsWeek ?? 0) - (a.starsWeek ?? 0) ||
        (b.starsMonth ?? 0) - (a.starsMonth ?? 0) ||
        (b.starCount ?? 0) - (a.starCount ?? 0) ||
        (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0),
    );
  } else if (sortOrder === 'hot-month') {
    sorted.sort(
      (a, b) =>
        (b.starsMonth ?? 0) - (a.starsMonth ?? 0) ||
        (b.starsWeek ?? 0) - (a.starsWeek ?? 0) ||
        (b.starCount ?? 0) - (a.starCount ?? 0) ||
        (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0),
    );
  } else if (sortOrder === 'popular') {
    sorted.sort(
      (a, b) =>
        (b.starCount ?? 0) - (a.starCount ?? 0) ||
        (b.starsMonth ?? 0) - (a.starsMonth ?? 0) ||
        (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0),
    );
  } else if (sortOrder === 'oldest') {
    sorted.sort((a, b) => (Date.parse(a.publishedAt || '') || 0) - (Date.parse(b.publishedAt || '') || 0));
  } else if (sortOrder === 'title') {
    sorted.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));
  } else {
    sorted.sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0));
  }
  return sorted;
}

export default function PublicIndexPage({ themeSettings }: PublicIndexPageProps) {
  const { authenticated, demoEditorEnabled } = useAuth();
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnSlug = (location.state as { fromSlug?: string } | null)?.fromSlug;

  const [entries, setEntries] = useState<PublicPortfolioEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const [selectedCategory, setSelectedCategory] = useState<string>(() => searchParams.get('category') || 'all');
  const [selectedTag, setSelectedTag] = useState<string>(() => searchParams.get('tag') || '');
  const [sortOrder, setSortOrder] = useState<SortOrder>(() => {
    const param = searchParams.get('sort') as SortOrder | null;
    return param && VALID_SORTS.has(param) ? param : 'newest';
  });
  const [popularWindow, setPopularWindow] = useState<PopularWindow>(() => {
    const param = searchParams.get('window') as PopularWindow | null;
    return param && VALID_WINDOWS.has(param) ? param : 'week';
  });
  const [showAllTags, setShowAllTags] = useState(false);
  const [pendingStarIds, setPendingStarIds] = useState<Set<string>>(() => new Set());
  const starOpRef = useRef<Map<string, number>>(new Map());
  const [attempt, setAttempt] = useState(0);
  const [activeTransitionSlug, setActiveTransitionSlug] = useState<string | null>(returnSlug ?? null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previous = document.title;
    document.title = formatDocumentTitle(['Public Memos'], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, []);

  useEffect(() => {
    const qParam = searchParams.get('q') || '';
    const catParam = searchParams.get('category') || 'all';
    const tagParam = searchParams.get('tag') || '';
    const sortParam = searchParams.get('sort') as SortOrder | null;
    const winParam = searchParams.get('window') as PopularWindow | null;
    setSearch((prev) => (prev === qParam ? prev : qParam));
    setSelectedCategory((prev) => (prev === catParam ? prev : catParam));
    setSelectedTag((prev) => (prev === tagParam ? prev : tagParam));
    if (sortParam && VALID_SORTS.has(sortParam)) {
      setSortOrder((prev) => (prev === sortParam ? prev : sortParam));
    }
    if (winParam && VALID_WINDOWS.has(winParam)) {
      setPopularWindow((prev) => (prev === winParam ? prev : winParam));
    }
  }, [searchParams]);

  const syncParams = useCallback(
    (patch: { q?: string; category?: string; tag?: string; sort?: SortOrder; window?: PopularWindow }) => {
      const next = new URLSearchParams(searchParams);
      const update = (key: string, val: string | undefined, defaultVal: string) => {
        if (val === undefined) return;
        const clean = val.trim();
        if (!clean || clean === defaultVal) next.delete(key);
        else next.set(key, clean);
      };
      update('q', patch.q, '');
      update('category', patch.category, 'all');
      update('tag', patch.tag, '');
      update('sort', patch.sort, 'newest');
      update('window', patch.window, 'week');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  useEffect(() => {
    if (!returnSlug) return;
    const timer = window.setTimeout(() => setActiveTransitionSlug(null), 450);
    return () => window.clearTimeout(timer);
  }, [returnSlug]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch('/api/public/notes', { signal: controller.signal, cache: 'no-cache', credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data.notes)) throw new Error('Invalid response');
        if (!controller.signal.aborted) setEntries(data.notes);
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setError('Could not load public memos right now.');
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

  const allTags = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>();
    for (const entry of entries) {
      for (const tag of getEntryTags(entry)) {
        const key = tag.toLowerCase();
        const existing = map.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(key, { label: tag, count: 1 });
        }
      }
    }
    return [...map.values()].sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
    );
  }, [entries]);

  const visibleTags = useMemo(() => {
    if (showAllTags) return allTags;
    const base = allTags.slice(0, MAX_VISIBLE_TAGS);
    const activeLower = selectedTag.trim().toLowerCase();
    if (!activeLower || base.some((t) => t.label.toLowerCase() === activeLower)) {
      return base;
    }
    const activeItem = allTags.find((t) => t.label.toLowerCase() === activeLower);
    return activeItem ? [...base, activeItem] : base;
  }, [allTags, showAllTags, selectedTag]);

  const totalStars = useMemo(
    () => entries.reduce((sum, entry) => sum + (entry.starCount ?? 0), 0),
    [entries],
  );

  const popularEntries = useMemo(() => {
    const windowConfig = POPULAR_WINDOWS.find((w) => w.key === popularWindow) ?? POPULAR_WINDOWS[0];
    return sortEntries(entries, windowConfig.sortKey).slice(0, 3);
  }, [entries, popularWindow]);

  const popularWindowHasStars = useMemo(() => {
    return popularEntries.some((entry) => {
      if (popularWindow === 'week') return (entry.starsWeek ?? 0) > 0;
      if (popularWindow === 'month') return (entry.starsMonth ?? 0) > 0;
      return (entry.starCount ?? 0) > 0;
    });
  }, [popularEntries, popularWindow]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeTagLower = selectedTag.trim().toLowerCase();
    const list = entries.filter((entry) => {
      if (selectedCategory !== 'all' && entry.category !== selectedCategory) {
        return false;
      }
      const entryTags = getEntryTags(entry);
      if (activeTagLower && !entryTags.some((tag) => tag.toLowerCase() === activeTagLower)) {
        return false;
      }
      if (!q) return true;
      const normalizedQ = q.startsWith('#') ? q.slice(1).trim() : q;
      if (!normalizedQ) return true;
      const categoryLabel = getCategoryLabel(entry.category);
      const haystack = [
        entry.title,
        entry.summary,
        entry.projectName,
        entry.category,
        categoryLabel,
        entry.author?.displayName,
        entry.author?.username,
        ...entryTags,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQ);
    });

    return sortEntries(list, sortOrder);
  }, [entries, search, selectedCategory, selectedTag, sortOrder]);

  const hasActiveFilter = search.trim().length > 0 || selectedCategory !== 'all' || selectedTag.trim().length > 0;
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearch(value);
      syncParams({ q: value });
    },
    [syncParams],
  );

  const handleCategoryChange = useCallback(
    (category: string) => {
      setSelectedCategory(category);
      syncParams({ category });
    },
    [syncParams],
  );

  const handleTagToggle = useCallback(
    (tag: string) => {
      const nextTag = selectedTag.toLowerCase() === tag.toLowerCase() ? '' : tag;
      setSelectedTag(nextTag);
      syncParams({ tag: nextTag });
    },
    [selectedTag, syncParams],
  );

  const handleSortChange = useCallback(
    (sort: SortOrder) => {
      setSortOrder(sort);
      syncParams({ sort });
    },
    [syncParams],
  );

  const handleWindowChange = useCallback(
    (win: PopularWindow) => {
      setPopularWindow(win);
      syncParams({ window: win });
    },
    [syncParams],
  );

  const clearFilters = useCallback(() => {
    setSearch('');
    setSelectedCategory('all');
    setSelectedTag('');
    syncParams({ q: '', category: 'all', tag: '' });
    searchInputRef.current?.focus();
  }, [syncParams]);

  const handleToggleStar = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>, entry: PublicPortfolioEntry) => {
      event.preventDefault();
      event.stopPropagation();

      const opId = (starOpRef.current.get(entry.id) ?? 0) + 1;
      starOpRef.current.set(entry.id, opId);

      const prevStarred = Boolean(entry.starred);
      const nextStarred = !prevStarred;
      const delta = nextStarred ? 1 : -1;
      const prevStats = {
        starred: prevStarred,
        starCount: entry.starCount ?? 0,
        starsWeek: entry.starsWeek ?? 0,
        starsMonth: entry.starsMonth ?? 0,
      };

      setPendingStarIds((prev) => new Set(prev).add(entry.id));
      setEntries((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                starred: nextStarred,
                starCount: Math.max(0, (item.starCount ?? 0) + delta),
                starsWeek: Math.max(0, (item.starsWeek ?? 0) + delta),
                starsMonth: Math.max(0, (item.starsMonth ?? 0) + delta),
              }
            : item,
        ),
      );

      try {
        const updated = await requestPublicMemoStar(entry.id, nextStarred);
        if (starOpRef.current.get(entry.id) !== opId) return;
        setEntries((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? {
                  ...item,
                  starred: updated.starred,
                  starCount: updated.starCount,
                  starsWeek: updated.starsWeek,
                  starsMonth: updated.starsMonth,
                }
              : item,
          ),
        );
      } catch {
        if (starOpRef.current.get(entry.id) !== opId) return;
        setEntries((prev) =>
          prev.map((item) => (item.id === entry.id ? { ...item, ...prevStats } : item)),
        );
        toast.error('Could not update star. Please try again.');
      } finally {
        if (starOpRef.current.get(entry.id) === opId) {
          setPendingStarIds((prev) => {
            const next = new Set(prev);
            next.delete(entry.id);
            return next;
          });
        }
      }
    },
    [],
  );

  const handleCardClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>, entry: PublicPortfolioEntry) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const targetPath = entry.canonicalPath;
      if (!targetPath) return;
      event.preventDefault();

      const vtName = memoCoverTransitionName(entry.slug);
      const cardEl = event.currentTarget.closest<HTMLElement>('[data-memo-card]');
      const coverFrame = cardEl?.querySelector<HTMLElement>('[data-vt-cover]');
      if (!reduceMotion && vtName && coverFrame) {
        coverFrame.style.viewTransitionName = vtName;
        setActiveTransitionSlug(entry.slug ?? null);
      } else {
        setActiveTransitionSlug(null);
      }
      navigateWithViewTransition(navigate, targetPath, {
        state: { previewEntry: entry, fromDirectory: true },
      });
    },
    [navigate, reduceMotion],
  );

  const hiddenTagsCount = Math.max(0, allTags.length - visibleTags.length);
  const activeWindowMeta = POPULAR_WINDOWS.find((w) => w.key === popularWindow) ?? POPULAR_WINDOWS[0];
  const primaryHref = authenticated ? '/notes' : demoEditorEnabled ? '/demo' : '/docs';
  const primaryLabel = authenticated ? 'Open workspace' : demoEditorEnabled ? 'Try the editor' : 'Quick start';

  return (
    <PublicShell themeSettings={themeSettings}>
      <MotionConfig reducedMotion="user">
        {/* Editorial Hero Band */}
        <section className="overflow-x-clip border-b border-base-300 bg-base-100">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="grid min-[56rem]:grid-cols-[1.08fr_0.92fr] items-center gap-8 min-[56rem]:gap-4 py-10 sm:py-14 min-[56rem]:py-12">
              <div className="flex flex-col items-center min-[56rem]:items-start text-center min-[56rem]:text-left">
                <div className="inline-flex items-center gap-2 text-xs font-mono text-base-content/75">
                  <BookOpen size={15} className="text-primary shrink-0" aria-hidden="true" />
                  <span>Public Memos</span>
                  <span aria-hidden="true" className="text-primary">/</span>
                  <span>Live DuckDB &amp; Python</span>
                </div>

                <h1 className={cn(styles.headline, 'mt-4 text-balance')}>
                  Interactive memos<br />
                  built to{' '}
                  <em>
                    explore.
                    <svg aria-hidden="true" className="absolute w-full -bottom-[.1em] left-0" viewBox="0 0 240 15">
                      <path fill="currentColor" d="M3 11C62-2 163-4 236 8Q241 10 236 11C167 5 79 5 5 15Q-1 15 3 11Z" />
                    </svg>
                  </em>
                </h1>

                <p className="mt-5 max-w-[46ch] text-base text-base-content/75 leading-relaxed text-pretty">
                  Browse published notebooks, reproducible SQL queries, and visual reports shared from {MEMOLAB_BRAND_NAME} workspaces.
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center min-[56rem]:justify-start gap-3">
                  <Link
                    to={primaryHref}
                    className="ui-arrow-nudge btn btn-primary min-h-11 px-5 gap-2"
                  >
                    <span>{primaryLabel}</span>
                    <ArrowRight size={16} className="ui-arrow-icon" aria-hidden="true" />
                  </Link>
                  {!loading && !error && entries.length > 0 && (
                    <div className="inline-flex flex-wrap items-center gap-3 px-3.5 min-h-11 rounded-field border border-base-300 bg-base-200/60 text-xs font-mono text-base-content/75">
                      <span className="inline-flex items-center gap-1.5">
                        <strong className="text-sm font-semibold text-base-content">
                          <RollingCounter value={entries.length} />
                        </strong>
                        <span>{entries.length === 1 ? 'memo' : 'memos'}</span>
                      </span>
                      {categories.length > 0 && (
                        <>
                          <span aria-hidden="true" className="text-base-content/35">·</span>
                          <span className="inline-flex items-center gap-1.5">
                            <strong className="text-sm font-semibold text-base-content tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                              {categories.length}
                            </strong>
                            <span>{categories.length === 1 ? 'category' : 'categories'}</span>
                          </span>
                        </>
                      )}
                      {totalStars > 0 && (
                        <>
                          <span aria-hidden="true" className="text-base-content/35">·</span>
                          <span className="inline-flex items-center gap-1.5">
                            <Star size={12} aria-hidden="true" className="text-warning fill-warning shrink-0" />
                            <strong className="text-sm font-semibold text-base-content">
                              <RollingCounter value={totalStars} />
                            </strong>
                            <span>{totalStars === 1 ? 'star' : 'stars'}</span>
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <PublicMemosHeroArt />
            </div>
          </div>
        </section>

        {/* Directory Controls, Popular Spotlight & Cards */}
        <section className="bg-base-200/35 flex-1">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10">
            {/* Anchored Search, Sort, Category & Tag Controls (stays stable during load and filtering) */}
            <div className="flex flex-col gap-4 mb-7">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <label className="input input-md flex-1 min-w-0 min-h-11 bg-base-100 border-base-300 gap-2.5">
                  <Search size={16} aria-hidden="true" className="text-base-content/55 shrink-0" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    aria-label="Search public memos, categories, or tags"
                    placeholder="Search memos, categories, tags, or authors…"
                    value={search}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    className="memo-dir-search-input grow text-sm min-w-0"
                  />
                  <AnimatePresence initial={false}>
                    {search.length > 0 && (
                      <motion.button
                        key="clear-search"
                        type="button"
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                        transition={{ duration: 0.14, ease: EASE_OUT }}
                        onClick={() => {
                          handleSearchChange('');
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear search query"
                        className="btn btn-ghost btn-square btn-xs min-h-8 min-w-8 -mr-1 text-base-content/65 hover:text-base-content"
                      >
                        <X size={14} aria-hidden="true" />
                      </motion.button>
                    )}
                  </AnimatePresence>
                </label>

                <label className="flex items-center gap-2 shrink-0">
                  <span className="sr-only">Sort public memos</span>
                  <div className="relative flex items-center w-full sm:w-auto">
                    <ArrowUpDown
                      size={14}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3 text-base-content/55 z-10"
                    />
                    <select
                      aria-label="Sort public memos"
                      value={sortOrder}
                      onChange={(e) => handleSortChange(e.target.value as SortOrder)}
                      className="select select-md min-h-11 pl-9 pr-8 bg-base-100 border-base-300 text-sm w-full sm:w-52"
                    >
                      <option value="newest">Newest first</option>
                      <option value="hot-week">Hot this week</option>
                      <option value="hot-month">Popular this month</option>
                      <option value="popular">Most starred</option>
                      <option value="oldest">Oldest first</option>
                      <option value="title">Title A–Z</option>
                    </select>
                  </div>
                </label>
              </div>

              {/* Sliding Spring Category Pills + Live Rolling Result Count */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {categories.length > 0 ? (
                  <LayoutGroup id="public-memos-categories">
                    <div
                      className="flex flex-wrap items-center gap-2 sm:gap-1.5"
                      role="group"
                      aria-label="Filter memos by category"
                    >
                      {[
                        { key: 'all', label: 'All', count: entries.length },
                        ...categories,
                      ].map((cat) => {
                        const active = selectedCategory === cat.key;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => handleCategoryChange(cat.key)}
                            aria-pressed={active}
                            className={cn(
                              'relative inline-flex items-center gap-1.5 min-h-10 sm:min-h-9 py-1.5 px-3.5 rounded-field text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer',
                              active
                                ? 'text-base-content font-semibold'
                                : 'text-base-content/75 hover:text-base-content bg-base-100/80 border border-base-300 hover:border-base-content/25',
                            )}
                          >
                            {active && (
                              <motion.span
                                layoutId="public-memos-cat-pill"
                                transition={reduceMotion ? { duration: 0.12 } : CATEGORY_PILL_SPRING}
                                className="absolute inset-0 rounded-field bg-primary/14 border border-primary/55"
                                aria-hidden="true"
                              />
                            )}
                            {active && (
                              <Check size={12} aria-hidden="true" className="relative z-10 text-primary shrink-0" />
                            )}
                            <span className="relative z-10">{cat.label}</span>
                            <span
                              className={cn(
                                'relative z-10 font-mono text-[11px] tabular-nums [font-variant-numeric:lining-nums_tabular-nums]',
                                active ? 'text-primary' : 'text-base-content/55',
                              )}
                            >
                              {cat.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </LayoutGroup>
                ) : (
                  <div />
                )}

                {!loading && !error && (
                  <div
                    className="flex items-center gap-2.5 text-xs font-mono text-base-content/70 ml-auto"
                    role="status"
                    aria-live="polite"
                  >
                    <span className="inline-flex items-baseline gap-1.5">
                      <strong className="font-semibold text-base-content">
                        <RollingCounter value={filtered.length} />
                      </strong>
                      <span>
                        {filtered.length === 1 ? 'memo' : 'memos'}
                        {hasActiveFilter && entries.length > 0 ? ` of ${entries.length}` : ''}
                      </span>
                    </span>
                    <AnimatePresence initial={false}>
                      {hasActiveFilter && (
                        <motion.button
                          key="reset-filters"
                          type="button"
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 4 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 4 }}
                          transition={{ duration: 0.14, ease: EASE_OUT }}
                          onClick={clearFilters}
                          className="btn btn-ghost btn-xs min-h-9 sm:min-h-8 px-2.5 font-sans text-primary"
                        >
                          Reset
                        </motion.button>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>

              {/* Popular Tags Filter Bar */}
              {allTags.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-2 sm:gap-1.5"
                  role="group"
                  aria-label="Filter memos by tag"
                >
                  <span className="inline-flex items-center gap-1 text-xs font-mono text-base-content/60 mr-0.5">
                    <Hash size={12} aria-hidden="true" />
                    <span>Tags</span>
                  </span>
                  {visibleTags.map((tag) => {
                    const active = selectedTag.toLowerCase() === tag.label.toLowerCase();
                    return (
                      <button
                        key={tag.label}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleTagToggle(tag.label)}
                        className={cn(
                          'inline-flex items-center gap-1.5 min-h-10 sm:min-h-8 py-1 px-2.5 rounded-field text-xs transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer',
                          active
                            ? 'bg-primary/14 border border-primary/50 text-primary font-semibold'
                            : 'bg-base-100/80 border border-base-300 text-base-content/75 hover:text-base-content hover:border-base-content/25',
                        )}
                      >
                        <TechnologyIcon name={tag.label} size={12} />
                        <span className="max-w-[16ch] truncate">{tag.label}</span>
                        <span className="font-mono text-[10px] opacity-65 tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                          {tag.count}
                        </span>
                        {active && <X size={12} aria-hidden="true" className="ml-0.5 shrink-0" />}
                      </button>
                    );
                  })}
                  {allTags.length > MAX_VISIBLE_TAGS && (
                    <button
                      type="button"
                      aria-expanded={showAllTags}
                      onClick={() => setShowAllTags((open) => !open)}
                      className="btn btn-ghost btn-xs min-h-10 sm:min-h-8 px-2.5 text-xs text-base-content/75 hover:text-base-content"
                    >
                      {showAllTags ? 'Show fewer' : `+${hiddenTagsCount} more`}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Directory Body: Loading / Error / Empty / Popular Spotlight + Card Grid */}
            <AnimatePresence mode="wait" initial={false}>
              {loading ? (
                <motion.div
                  key="directory-loading"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="pointer-events-none space-y-8"
                  role="status"
                  aria-label="Loading public memos"
                >
                  <div className="flex items-center gap-3 text-sm text-base-content/75">
                    <MemoLoadingArt />
                    <div>
                      <p className="font-medium text-base-content">Loading public memos…</p>
                      <p className="text-xs text-base-content/60">Fetching published snapshots, stars, and covers</p>
                    </div>
                  </div>

                  {/* Matching Popular Spotlight Skeleton */}
                  {!hasActiveFilter && (
                    <div className="pb-8 border-b border-base-300/75 space-y-4" aria-hidden="true">
                      <div className="flex items-center justify-between gap-3">
                        <div className="h-5 w-40 rounded bg-base-200 animate-pulse" />
                        <div className="h-9 w-56 rounded-field bg-base-200 animate-pulse" />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="rounded-box border border-base-300 bg-base-100 p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <div className="h-6 w-20 rounded bg-base-200 animate-pulse" />
                              <div className="h-10 w-16 rounded-field bg-base-200 animate-pulse" />
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="w-12 h-12 rounded-field bg-base-200 animate-pulse shrink-0" />
                              <div className="flex-1 space-y-2">
                                <div className="h-4 w-4/5 rounded bg-base-200 animate-pulse" />
                                <div className="h-3 w-1/2 rounded bg-base-200/80 animate-pulse" />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6" aria-hidden="true">
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                      <div
                        key={i}
                        className="card bg-base-100 border border-base-300 overflow-hidden"
                      >
                        <div className="aspect-[16/9] w-full bg-base-200 animate-pulse" />
                        <div className="card-body p-5 gap-3">
                          <div className="h-3 w-1/3 rounded bg-base-200 animate-pulse" />
                          <div className="h-5 w-4/5 rounded bg-base-200 animate-pulse" />
                          <div className="space-y-2">
                            <div className="h-3.5 w-full rounded bg-base-200/80 animate-pulse" />
                            <div className="h-3.5 w-3/4 rounded bg-base-200/80 animate-pulse" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              ) : error ? (
                <motion.div
                  key="directory-error"
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.2, ease: EASE_OUT }}
                  className="alert alert-error alert-soft justify-between gap-4 p-5"
                  role="alert"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <AlertCircle size={18} aria-hidden="true" className="shrink-0" />
                    <span className="text-sm break-words">{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={retry}
                    className="btn btn-outline btn-sm min-h-10 gap-1.5 shrink-0"
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>Try again</span>
                  </button>
                </motion.div>
              ) : filtered.length === 0 ? (
                <motion.div
                  key="directory-empty"
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.22, ease: EASE_OUT }}
                  className="card border border-base-300 bg-base-100 px-6 py-12 text-center items-center"
                >
                  <MemoSearchEmptyArt className="mb-4" />
                  <h2 className="text-lg font-semibold text-base-content text-balance mb-1.5">
                    {entries.length === 0 ? 'No public memos published yet' : 'No memos match your filters'}
                  </h2>
                  <p className="text-sm text-base-content/70 max-w-[44ch] leading-relaxed text-pretty mb-6">
                    {entries.length === 0
                      ? 'Open a notebook in your workspace and publish it from the Share modal to showcase it here.'
                      : 'Try a broader search term or clear your active category and tag filters to see every published memo.'}
                  </p>
                  {entries.length === 0 ? (
                    <Link to={primaryHref} className="ui-arrow-nudge btn btn-primary min-h-11 px-5 gap-2">
                      <span>{primaryLabel}</span>
                      <ArrowRight size={15} className="ui-arrow-icon" aria-hidden="true" />
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="btn btn-outline border-base-300 min-h-11 px-5 gap-2"
                    >
                      <X size={15} aria-hidden="true" />
                      <span>Clear search &amp; filters</span>
                    </button>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="directory-content"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, transition: { duration: 0.14 } }}
                  transition={{ duration: 0.18, ease: EASE_OUT }}
                  className="space-y-8"
                >
                  {/* Hot & Popular Memos Spotlight (flat band separated by divider to avoid card-in-card nesting) */}
                  {!hasActiveFilter && popularEntries.length > 0 && (
                    <section
                      aria-labelledby="popular-memos-heading"
                      className="pb-8 border-b border-base-300/75"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-grid place-items-center w-9 h-9 rounded-field bg-warning/15 border border-warning/30 text-warning shrink-0">
                            <Flame size={17} aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <h2
                              id="popular-memos-heading"
                              className="text-base font-bold tracking-tight text-base-content text-balance flex flex-wrap items-center gap-2"
                            >
                              <span>Popular memos</span>
                              <span className="badge badge-xs badge-ghost border border-base-300 font-mono text-base-content/70">
                                {popularWindowHasStars ? 'Hot' : 'Spotlight'}
                              </span>
                            </h2>
                            <p className="text-xs text-base-content/70 leading-relaxed max-w-[54ch] text-pretty">
                              {popularWindowHasStars
                                ? `Most starred memos ${popularWindow === 'all' ? 'of all time' : activeWindowMeta.badgeSuffix}.`
                                : 'Star your favorite memos to shape the weekly and monthly rankings.'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <LayoutGroup id="public-popular-window">
                            <div
                              role="group"
                              aria-label="Popular memos timeframe"
                              className="inline-flex items-center gap-0.5 rounded-field border border-base-300 bg-base-100 p-0.5"
                            >
                              {POPULAR_WINDOWS.map((win) => {
                                const active = popularWindow === win.key;
                                return (
                                  <button
                                    key={win.key}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => handleWindowChange(win.key)}
                                    className={cn(
                                      'relative min-h-10 sm:min-h-9 py-1.5 px-3 rounded-[calc(var(--radius-field)-3px)] text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary cursor-pointer',
                                      active ? 'text-base-content font-semibold' : 'text-base-content/65 hover:text-base-content',
                                    )}
                                  >
                                    {active && (
                                      <motion.span
                                        layoutId="popular-window-pill"
                                        transition={reduceMotion ? { duration: 0.12 } : CATEGORY_PILL_SPRING}
                                        className="absolute inset-0 rounded-[calc(var(--radius-field)-3px)] bg-base-200 border border-base-300/80 shadow-xs"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="relative z-10">{win.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </LayoutGroup>

                          <button
                            type="button"
                            onClick={() => handleSortChange(activeWindowMeta.sortKey)}
                            className="btn btn-ghost btn-sm min-h-10 sm:min-h-9 px-3 gap-1.5 text-xs text-primary"
                          >
                            <TrendingUp size={13} aria-hidden="true" />
                            <span>View all popular</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {popularEntries.map((entry, idx) => {
                          const author = getAuthorLabel(entry);
                          const categoryLabel = getCategoryLabel(entry.category);
                          const periodStars =
                            popularWindow === 'week'
                              ? (entry.starsWeek ?? 0)
                              : popularWindow === 'month'
                                ? (entry.starsMonth ?? 0)
                                : (entry.starCount ?? 0);

                          return (
                            <article
                              key={`popular-${entry.id}`}
                              data-memo-card
                              className="memo-dir-card relative rounded-box border border-base-300 bg-base-100 p-4 flex flex-col gap-3 group [&:has([data-card-link]:focus-visible)]:outline-2 [&:has([data-card-link]:focus-visible)]:outline-offset-2 [&:has([data-card-link]:focus-visible)]:outline-primary"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={cn(
                                      'inline-flex items-center justify-center min-w-6 min-h-6 px-1.5 rounded-field font-mono text-xs font-bold tabular-nums [font-variant-numeric:lining-nums_tabular-nums] shrink-0',
                                      idx === 0
                                        ? 'bg-warning/18 text-base-content border border-warning/40'
                                        : 'bg-base-200 text-base-content/75 border border-base-300',
                                    )}
                                  >
                                    #{idx + 1}
                                  </span>
                                  {categoryLabel && entry.category && (
                                    <button
                                      type="button"
                                      onClick={() => handleCategoryChange(entry.category!)}
                                      className="relative z-10 badge badge-sm min-h-7 sm:min-h-6 h-auto py-0.5 px-2 bg-base-200/80 border border-base-300 text-base-content/85 hover:border-primary/50 hover:text-primary transition-colors cursor-pointer truncate max-w-[16ch]"
                                    >
                                      {categoryLabel}
                                    </button>
                                  )}
                                </div>

                                <StarButton
                                  variant="card"
                                  starred={Boolean(entry.starred)}
                                  count={entry.starCount ?? 0}
                                  pending={pendingStarIds.has(entry.id)}
                                  onToggle={(e) => void handleToggleStar(e, entry)}
                                />
                              </div>

                              <div className="flex items-start gap-3 min-w-0">
                                {entry.coverUrl ? (
                                  <img
                                    src={entry.coverUrl}
                                    alt=""
                                    width={48}
                                    height={48}
                                    loading="lazy"
                                    decoding="async"
                                    className="w-12 h-12 rounded-field object-cover border border-base-300 shrink-0 bg-base-200"
                                  />
                                ) : (
                                  <span className="inline-grid place-items-center w-12 h-12 rounded-field border border-base-300 bg-base-200/50 shrink-0">
                                    <NoteIcon
                                      icon={entry.icon || 'FileText'}
                                      size={18}
                                      style={{ color: entry.iconColor || 'var(--color-primary)' }}
                                    />
                                  </span>
                                )}
                                <div className="min-w-0 flex-1">
                                  <h3 className="text-sm font-bold leading-snug text-base-content text-balance group-hover:text-primary transition-colors line-clamp-2">
                                    <Link
                                      data-card-link
                                      to={entry.canonicalPath || `/p/${entry.slug || entry.id}`}
                                      state={{ previewEntry: entry, fromDirectory: true }}
                                      onClick={(e) => handleCardClick(e, entry)}
                                      className="after:absolute after:inset-0 after:z-0 focus-visible:outline-none"
                                    >
                                      {entry.title || 'Untitled memo'}
                                    </Link>
                                  </h3>
                                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-base-content/65">
                                    {author && (
                                      <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
                                        <User size={11} aria-hidden="true" className="opacity-70 shrink-0" />
                                        <span className="truncate">{author}</span>
                                      </span>
                                    )}
                                    {periodStars > 0 && (
                                      <span className="inline-flex items-center gap-1 text-base-content/85 font-medium tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                                        <Flame size={11} aria-hidden="true" className="text-warning shrink-0" />
                                        {popularWindow === 'all'
                                          ? `${periodStars} total`
                                          : `+${periodStars} ${activeWindowMeta.badgeSuffix}`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Main Directory Card Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filtered.map((entry, index) => {
                      const tags = getEntryTags(entry);
                      const author = getAuthorLabel(entry);
                      const formattedDate = formatShortDate(entry.publishedAt);
                      const categoryLabel = getCategoryLabel(entry.category);
                      const vtName =
                        !reduceMotion && activeTransitionSlug === entry.slug
                          ? memoCoverTransitionName(entry.slug)
                          : undefined;
                      const staggerDelay = reduceMotion ? 0 : Math.min(index, 5) * 0.025;
                      const starsWeek = entry.starsWeek ?? 0;
                      const starsMonth = entry.starsMonth ?? 0;

                      return (
                        <motion.article
                          key={entry.id}
                          layout={reduceMotion ? false : 'position'}
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            opacity: { duration: reduceMotion ? 0.13 : 0.2, delay: staggerDelay, ease: EASE_OUT },
                            y: { duration: 0.2, delay: staggerDelay, ease: EASE_OUT },
                            layout: CARD_LAYOUT_SPRING,
                          }}
                          className="min-w-0 flex"
                        >
                          <div
                            data-memo-card
                            className="memo-dir-card card relative bg-base-100 border border-base-300 w-full overflow-hidden group [&:has([data-card-link]:focus-visible)]:outline-2 [&:has([data-card-link]:focus-visible)]:outline-offset-3 [&:has([data-card-link]:focus-visible)]:outline-primary"
                          >
                            {/* Reserved 16:9 Cover Frame (zero CLS + Shared Element anchor) */}
                            <figure
                              data-vt-cover
                              style={vtName ? { viewTransitionName: vtName } : undefined}
                              className="relative aspect-[16/9] w-full overflow-hidden bg-base-200 border-b border-base-300/70"
                            >
                              {entry.coverUrl ? (
                                <img
                                  src={entry.coverUrl}
                                  alt=""
                                  width={640}
                                  height={360}
                                  loading="lazy"
                                  decoding="async"
                                  className="memo-dir-cover w-full h-full object-cover"
                                />
                              ) : (
                                <div className="memo-dir-cover-fallback w-full h-full flex items-center justify-center relative">
                                  <span className="inline-grid place-items-center w-14 h-14 rounded-box border border-base-300 bg-base-100/90 shadow-xs">
                                    <NoteIcon
                                      icon={entry.icon || 'FileText'}
                                      size={26}
                                      style={{ color: entry.iconColor || 'var(--color-primary)' }}
                                    />
                                  </span>
                                </div>
                              )}

                              {(categoryLabel || entry.kind === 'project') && (
                                <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
                                  {categoryLabel && entry.category && (
                                    <button
                                      type="button"
                                      onClick={() => handleCategoryChange(entry.category!)}
                                      className="memo-cover-badge badge badge-sm min-h-7 sm:min-h-6 h-auto py-0.5 px-2.5 bg-base-100/92 text-base-content border-base-300 backdrop-blur-xs font-medium shadow-xs hover:border-primary hover:text-primary transition-colors cursor-pointer"
                                    >
                                      {categoryLabel}
                                    </button>
                                  )}
                                  {entry.kind === 'project' && (
                                    <span className="badge badge-sm bg-primary/90 text-primary-content border-0 gap-1 shadow-xs">
                                      <FolderKanban size={11} aria-hidden="true" />
                                      Project
                                    </span>
                                  )}
                                </div>
                              )}

                              {starsWeek > 0 && (
                                <div className="absolute top-3 right-3 pointer-events-none">
                                  <span className="memo-cover-badge badge badge-sm bg-base-100/92 text-base-content border-warning/40 backdrop-blur-xs gap-1 font-mono text-[11px] shadow-xs tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                                    <Flame size={11} aria-hidden="true" className="text-warning shrink-0" />
                                    +{starsWeek} wk
                                  </span>
                                </div>
                              )}
                            </figure>

                            <div className="card-body p-5 flex flex-col gap-3 flex-1">
                              {/* Meta Row */}
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-base-content/65">
                                <span className="inline-grid place-items-center w-6 h-6 rounded-field border border-base-300 bg-base-200/70 shrink-0">
                                  <NoteIcon
                                    icon={entry.icon || 'FileText'}
                                    size={13}
                                    style={{ color: entry.iconColor || 'var(--color-primary)' }}
                                  />
                                </span>
                                {formattedDate && (
                                  <span className="inline-flex items-center gap-1 tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                                    <Calendar size={12} aria-hidden="true" className="opacity-75 shrink-0" />
                                    <time dateTime={entry.publishedAt}>{formattedDate}</time>
                                  </span>
                                )}
                                {author && (
                                  <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
                                    <User size={12} aria-hidden="true" className="opacity-75 shrink-0" />
                                    <span className="truncate">{author}</span>
                                  </span>
                                )}
                              </div>

                              {/* Title & Summary */}
                              <h2 className="card-title text-lg font-bold leading-snug tracking-tight text-base-content text-balance group-hover:text-primary transition-colors duration-150">
                                <Link
                                  data-card-link
                                  to={entry.canonicalPath || `/p/${entry.slug || entry.id}`}
                                  state={{ previewEntry: entry, fromDirectory: true }}
                                  onClick={(e) => handleCardClick(e, entry)}
                                  className="after:absolute after:inset-0 after:z-0 focus-visible:outline-none"
                                >
                                  {entry.title || 'Untitled memo'}
                                </Link>
                              </h2>

                              {entry.summary?.trim() && (
                                <p className="text-sm text-base-content/75 leading-relaxed text-pretty line-clamp-3 flex-1">
                                  {entry.summary.trim()}
                                </p>
                              )}

                              {/* Clickable Tag Badges */}
                              {tags.length > 0 && (
                                <div className="relative z-10 flex flex-wrap items-center gap-2 sm:gap-1.5 pt-1">
                                  {tags.slice(0, 3).map((tag) => {
                                    const active = selectedTag.toLowerCase() === tag.toLowerCase();
                                    return (
                                      <button
                                        key={tag}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => handleTagToggle(tag)}
                                        className={cn(
                                          'badge badge-sm min-h-7 sm:min-h-6 h-auto py-0.5 px-2.5 gap-1 font-normal transition-colors cursor-pointer',
                                          active
                                            ? 'bg-primary/15 border border-primary/45 text-primary font-medium'
                                            : 'badge-ghost border border-base-300/80 text-base-content/80 hover:border-primary/40 hover:text-primary',
                                        )}
                                      >
                                        <TechnologyIcon name={tag} size={12} />
                                        <span className="truncate max-w-[14ch]">{tag}</span>
                                      </button>
                                    );
                                  })}
                                  {tags.length > 3 && (
                                    <span className="badge badge-sm badge-ghost text-base-content/60 font-mono tabular-nums [font-variant-numeric:lining-nums_tabular-nums]">
                                      +{tags.length - 3}
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Card Footer */}
                              <div className="card-actions items-center justify-between pt-3 mt-auto border-t border-base-300/70">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                                  <span>Read memo</span>
                                  <ArrowRight
                                    size={14}
                                    aria-hidden="true"
                                    className="memo-dir-arrow"
                                  />
                                </span>

                                <div className="flex items-center gap-2">
                                  {entry.featured && (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-primary/85">
                                      <Sparkles size={11} aria-hidden="true" />
                                      Featured
                                    </span>
                                  )}
                                  <StarButton
                                    variant="card"
                                    starred={Boolean(entry.starred)}
                                    count={entry.starCount ?? 0}
                                    pending={pendingStarIds.has(entry.id)}
                                    title={
                                      starsMonth > 0
                                        ? `${starsWeek} this week · ${starsMonth} this month`
                                        : undefined
                                    }
                                    onToggle={(e) => void handleToggleStar(e, entry)}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        </motion.article>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </section>
      </MotionConfig>
    </PublicShell>
  );
}
