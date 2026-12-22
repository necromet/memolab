import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AnimatePresence,
  LayoutGroup,
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
} from 'framer-motion';
import {
  FiArrowLeft,
  FiCheck,
  FiChevronDown,
  FiCopy,
  FiDownload,
  FiLink2,
  FiList,
  FiRefreshCw,
  FiSliders,
} from 'react-icons/fi';
import { toast } from 'sonner';
import {
  PORTFOLIO_READING_FONTS,
  formatDocumentTitle,
  isPortfolioReadingFont,
  portfolioLinkedEntryPath,
  type PortfolioReadingFont,
  type ProjectNavigation,
  type ProjectPageNode,
  type PublicPortfolioEntry,
} from '@memolab/config';
import { NoteArticleBody, NoteArticleHeader } from '@memolab/ui/note-article';
import { getNoteDocumentInfo } from '@memolab/ui/note-document-data';
import { NotePopover, NoteSelect } from '@memolab/ui/note-controls';
import { revealNoteTarget } from '@memolab/ui/note-tabs';
import { downloadBlob } from '@memolab/ui/note-bi';
import { portfolioReadingFontStack, requestFontFamily } from '@memolab/ui/fonts';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { PUBLIC_SITE_FEATURES } from '../../lib/publicFeatures';
import { cn } from '../../lib/utils';
import { memoCoverTransitionName, navigateWithViewTransition } from '../../lib/viewTransition';
import { PublicShell } from './PublicShell';
import { MemoLoadingArt, MemoSearchEmptyArt } from './PublicMemoArtwork';
import { StarButton, requestPublicMemoStar } from './StarButton';
import '@memolab/ui/note-document.css';
import './Pages.css';

const READING_FONT_KEY = 'memolab:readingFont';
const PUBLISHED_FONT_OPTION: PortfolioReadingFont = 'portfolio-default';

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const OUTLINE_SPRING = { type: 'spring' as const, visualDuration: 0.26, bounce: 0.12 };

const READING_FONT_OPTIONS = Object.entries(PORTFOLIO_READING_FONTS).map(([value, label]) => ({
  value,
  label: value === PUBLISHED_FONT_OPTION ? 'Use published font' : label,
}));

function savedReadingFont(): PortfolioReadingFont {
  try {
    const value = localStorage.getItem(READING_FONT_KEY);
    if (isPortfolioReadingFont(value)) return value;
  } catch {
    // Ignore storage unavailability
  }
  return PUBLISHED_FONT_OPTION;
}

function revealSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  revealNoteTarget(target, (heading: HTMLElement) => {
    heading.scrollIntoView({ block: 'start' });
  });
}

function ProjectPageList({ pages, currentId }: { pages: ProjectPageNode[]; currentId: string }) {
  return (
    <ol>
      {pages.map((page) => (
        <li key={page.id}>
          <Link to={page.canonicalPath} aria-current={page.id === currentId ? 'page' : undefined}>
            {page.title}
          </Link>
          {Boolean(page.children?.length) && (
            <ProjectPageList pages={page.children} currentId={currentId} />
          )}
        </li>
      ))}
    </ol>
  );
}

function ProjectPages({ navigation }: { navigation?: ProjectNavigation }) {
  const reduceMotion = useReducedMotion();
  const panelId = useId();
  const [expanded, setExpanded] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 48em)').matches : true,
  );
  if (!navigation) return null;
  const { root, nodes, currentId, breadcrumbs } = navigation;
  if (!breadcrumbs.length) {
    return (
      <Link className="project-return" to={root.canonicalPath}>
        <FiArrowLeft aria-hidden="true" /> Back to {root.title}
      </Link>
    );
  }
  return (
    <div className="project-page-navigation">
      {breadcrumbs.length > 1 && (
        <nav aria-label="Breadcrumb">
          <ol className="project-breadcrumbs">
            {breadcrumbs.map((page, index) => (
              <li key={page.id}>
                {index > 0 && <span aria-hidden="true">/</span>}
                {page.id === currentId ? (
                  <span aria-current="page">{page.title}</span>
                ) : (
                  <Link to={page.canonicalPath}>{page.title}</Link>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="project-pages-accordion">
        <button
          type="button"
          className="project-pages-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((open) => !open)}
        >
          <FiList aria-hidden="true" className="text-primary shrink-0" />
          <span>Project pages</span>
          <FiChevronDown
            aria-hidden="true"
            className={cn(
              'project-pages-chevron',
              expanded && 'is-open',
            )}
          />
        </button>
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              id={panelId}
              key="project-pages-body"
              initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={reduceMotion ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.12 } }
                  : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }
              }
              transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: EASE_OUT }}
              className="overflow-hidden"
            >
              <nav aria-label="Project pages" className="project-pages-nav">
                <ProjectPageList pages={[{ ...root, children: nodes }]} currentId={currentId} />
              </nav>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function ReadingProgressBar() {
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 280,
    damping: 32,
    restDelta: 0.001,
  });

  return (
    <div
      aria-hidden="true"
      className="reader-progress-track"
    >
      <motion.div
        className="reader-progress-bar"
        style={{ scaleX: reduceMotion ? scrollYProgress : smoothProgress }}
      />
    </div>
  );
}

interface PublicReaderPageProps {
  theme?: 'dark' | 'light';
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

export default function PublicReaderPage({ theme = 'dark', themeSettings }: PublicReaderPageProps) {
  const resolvedTheme = themeSettings?.theme ?? theme;
  const reduceMotion = useReducedMotion();
  const { username, slug = '', linkedId } = useParams<{ username?: string; slug: string; linkedId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { hash } = location;

  const previewEntry = (location.state as { previewEntry?: PublicPortfolioEntry } | null)?.previewEntry ?? null;
  const matchingPreview =
    previewEntry && !linkedId && previewEntry.slug === slug ? previewEntry : null;

  const apiPath = useMemo(() => {
    const base = username
      ? `/api/public/pages/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`
      : `/api/public/pages/${encodeURIComponent(slug)}`;
    return linkedId ? portfolioLinkedEntryPath(base, linkedId) : base;
  }, [username, slug, linkedId]);

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    loading: boolean;
    entry: PublicPortfolioEntry | null;
    parentPage?: { canonicalPath: string; title: string };
    projectNavigation?: ProjectNavigation;
    error: { message: string; status?: number } | null;
  }>({ loading: true, entry: null, error: null });

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, entry: null, error: null });
    fetch(apiPath, { signal: controller.signal, cache: 'no-cache' })
      .then(async (res) => {
        if (!res.ok) {
          throw Object.assign(new Error('Shared memo unavailable'), { status: res.status });
        }
        return res.json();
      })
      .then((data) => {
        if (!data?.entry) throw new Error('Invalid page payload');
        if (!controller.signal.aborted) {
          setState({
            loading: false,
            entry: data.entry,
            parentPage: data.parentPage,
            projectNavigation: data.projectNavigation,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setState({
            loading: false,
            entry: null,
            error: { message: err?.message || 'Could not load memo', status: err?.status },
          });
        }
      });
    return () => controller.abort();
  }, [apiPath, attempt]);

  const page = state.entry;
  const headerEntry = page ?? (state.loading ? matchingPreview : null);
  const pageId = page?.id;
  const downloadSlug = linkedId
    ? page?.slug || linkedId
    : page?.canonicalPath?.split('/').at(-1) || slug;

  useEffect(() => {
    if (page?.canonicalPath && location.pathname !== page.canonicalPath) {
      navigate(page.canonicalPath + hash, { replace: true, state: location.state });
    }
  }, [page?.canonicalPath, location.pathname, hash, navigate, location.state]);

  useEffect(() => {
    const previous = document.title;
    const title = headerEntry?.title || (state.error?.status === 404 ? 'Memo not found' : 'Shared Memo');
    document.title = formatDocumentTitle([title], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, [headerEntry?.title, state.error?.status]);

  const info = useMemo(() => getNoteDocumentInfo(page?.blocks), [page?.blocks]);
  const outlineItems = useMemo(() => {
    if (!page?.reproducibility) return info.outline;
    const hasRepro = info.outline.some(
      (item: { title: string }) => item.title.trim().toLowerCase() === 'reproducibility',
    );
    return hasRepro
      ? info.outline
      : [...info.outline, { id: 'article-reproducibility', title: 'Reproducibility', level: 2 }];
  }, [info.outline, page?.reproducibility]);

  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [downloadStatus, setDownloadStatus] = useState('');
  const [starPending, setStarPending] = useState(false);
  const starOpRef = useRef(0);
  const [readingSize, setReadingSize] = useState('18');
  const [readingFont, setReadingFont] = useState<PortfolioReadingFont>(savedReadingFont);
  const hasFontOverride = readingFont !== PUBLISHED_FONT_OPTION;
  const fontStack = portfolioReadingFontStack(hasFontOverride ? readingFont : headerEntry?.readingFont);
  const [showOutline, setShowOutline] = useState(true);
  const [isCompactOutline, setIsCompactOutline] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia('(min-width: 1024px)').matches : false,
  );
  const [outlineOpen, setOutlineOpen] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );
  const [activeHeadingId, setActiveHeadingId] = useState('');

  const outlinePanelId = useId();
  const articleRef = useRef<HTMLElement>(null);
  const outlineRef = useRef<HTMLDivElement>(null);
  const manualHeadingRef = useRef({ id: '', until: 0 });
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      const compact = !media.matches;
      setIsCompactOutline(compact);
      setOutlineOpen(!compact);
    };
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (fontStack) requestFontFamily(fontStack);
  }, [fontStack]);

  const activeOutlineIndex = useMemo(
    () => outlineItems.findIndex((h: { id: string }) => h.id === activeHeadingId),
    [outlineItems, activeHeadingId],
  );

  useEffect(() => {
    if (!showOutline || outlineItems.length === 0) {
      articleRef.current?.style.removeProperty('--outline-shift-y');
      return;
    }
    const updateActiveHeading = () => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

      const article = articleRef.current;
      const outline = outlineRef.current;
      if (article && outline) {
        const style = getComputedStyle(outline);
        let shift = 0;
        if (style.position === 'fixed' && !isCompactOutline) {
          const outlineBottom = parseFloat(style.top) + outline.offsetHeight + 24;
          shift = Math.min(0, Math.round(article.getBoundingClientRect().bottom - outlineBottom));
        }
        article.style.setProperty('--outline-shift-y', `${shift}px`);
      }

      if (Date.now() < manualHeadingRef.current.until && manualHeadingRef.current.id) {
        setActiveHeadingId(manualHeadingRef.current.id);
        return;
      }

      const visibleHeadings = outlineItems.filter((heading: { id: string }) => {
        const el = document.getElementById(heading.id);
        return Boolean(el && el.getBoundingClientRect().height > 0);
      });
      if (visibleHeadings.length === 0) return;

      if (maxScroll > 0 && scrollTop >= maxScroll - 4) {
        setActiveHeadingId(visibleHeadings[visibleHeadings.length - 1].id);
        return;
      }

      const bottomRamp = 280;
      const bottomRatio =
        maxScroll > 0
          ? Math.min(1, Math.max(0, (scrollTop - Math.max(0, maxScroll - bottomRamp)) / Math.min(bottomRamp, maxScroll)))
          : 0;
      const triggerY = 140 + bottomRatio * Math.max(0, window.innerHeight - 180);

      let current = visibleHeadings[0].id;
      for (const heading of visibleHeadings) {
        const el = document.getElementById(heading.id);
        if (el && el.getBoundingClientRect().top <= triggerY) current = heading.id;
      }
      setActiveHeadingId(current);
    };

    updateActiveHeading();
    window.addEventListener('scroll', updateActiveHeading, { passive: true });
    window.addEventListener('resize', updateActiveHeading, { passive: true });
    const resizeObserver = new ResizeObserver(updateActiveHeading);
    if (articleRef.current) resizeObserver.observe(articleRef.current);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('scroll', updateActiveHeading);
      window.removeEventListener('resize', updateActiveHeading);
    };
  }, [showOutline, outlineItems, isCompactOutline]);

  useEffect(() => {
    if (!pageId) return;
    if (hash) {
      try {
        const id = decodeURIComponent(hash.slice(1));
        const frame = requestAnimationFrame(() => revealSection(id));
        return () => cancelAnimationFrame(frame);
      } catch {
        return;
      }
    }
    window.scrollTo({ top: 0 });
  }, [pageId, hash]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  function changeReadingFont(value: string) {
    if (!isPortfolioReadingFont(value)) return;
    setReadingFont(value);
    try {
      if (value === PUBLISHED_FONT_OPTION) localStorage.removeItem(READING_FONT_KEY);
      else localStorage.setItem(READING_FONT_KEY, value);
    } catch {
      // Ignore storage error
    }
  }

  async function copyLink() {
    try {
      const url = new URL(window.location.href);
      url.hash = '';
      await navigator.clipboard.writeText(url.href);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyStatus('idle'), 2600);
  }

  async function downloadMarkdown() {
    setDownloadStatus('Preparing Markdown…');
    try {
      const response = await fetch(`${apiPath}?format=markdown`);
      if (!response.ok) throw new Error('Markdown unavailable');
      downloadBlob(await response.blob(), `${downloadSlug}.md`);
      setDownloadStatus('');
    } catch {
      setDownloadStatus('Could not download Markdown.');
    }
  }

  const handleToggleStar = useCallback(async () => {
    const target = state.entry;
    if (!target) return;
    const opId = ++starOpRef.current;
    const prevStarred = Boolean(target.starred);
    const nextStarred = !prevStarred;
    const delta = nextStarred ? 1 : -1;
    const prevStats = {
      starred: prevStarred,
      starCount: target.starCount ?? 0,
      starsWeek: target.starsWeek ?? 0,
      starsMonth: target.starsMonth ?? 0,
    };

    setStarPending(true);
    setState((prev) =>
      prev.entry && prev.entry.id === target.id
        ? {
            ...prev,
            entry: {
              ...prev.entry,
              starred: nextStarred,
              starCount: Math.max(0, (prev.entry.starCount ?? 0) + delta),
              starsWeek: Math.max(0, (prev.entry.starsWeek ?? 0) + delta),
              starsMonth: Math.max(0, (prev.entry.starsMonth ?? 0) + delta),
            },
          }
        : prev,
    );

    try {
      const updated = await requestPublicMemoStar(target.id, nextStarred);
      if (starOpRef.current !== opId) return;
      setState((prev) =>
        prev.entry && prev.entry.id === target.id
          ? {
              ...prev,
              entry: {
                ...prev.entry,
                starred: updated.starred,
                starCount: updated.starCount,
                starsWeek: updated.starsWeek,
                starsMonth: updated.starsMonth,
              },
            }
          : prev,
      );
    } catch {
      if (starOpRef.current !== opId) return;
      setState((prev) =>
        prev.entry && prev.entry.id === target.id
          ? { ...prev, entry: { ...prev.entry, ...prevStats } }
          : prev,
      );
      toast.error('Could not update star. Please try again.');
    } finally {
      if (starOpRef.current === opId) setStarPending(false);
    }
  }, [state.entry]);

  const handleCategoryClick = useCallback(
    (category: string) => {
      navigate(`/p?category=${encodeURIComponent(category)}`);
    },
    [navigate],
  );

  const handleTagClick = useCallback(
    (tag: string) => {
      navigate(`/p?tag=${encodeURIComponent(tag)}`);
    },
    [navigate],
  );

  const handleBackToDirectory = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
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
      event.preventDefault();
      navigateWithViewTransition(
        navigate,
        PUBLIC_SITE_FEATURES.showPublicMemos ? '/p' : '/',
        PUBLIC_SITE_FEATURES.showPublicMemos
          ? { state: { fromSlug: headerEntry?.slug || slug } }
          : undefined,
      );
    },
    [headerEntry?.slug, navigate, slug],
  );

  const authorLabel = headerEntry?.author?.displayName?.trim() || headerEntry?.author?.username?.trim();
  const coverTransitionName =
    !reduceMotion && headerEntry?.slug ? memoCoverTransitionName(headerEntry.slug) : undefined;

  const viewState = state.error
    ? 'error'
    : state.loading && !headerEntry
      ? 'loading'
      : headerEntry
        ? 'article'
        : 'error';

  return (
    <PublicShell themeSettings={themeSettings}>
      <MotionConfig reducedMotion="user">
        {viewState === 'article' && <ReadingProgressBar />}

        <AnimatePresence mode="wait" initial={false}>
          {viewState === 'loading' ? (
            <motion.div
              key="reader-loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.14, ease: EASE_OUT } }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              className="pages-section page-article !pt-8 pointer-events-none"
            >
              <div className="pages-loading" role="status" aria-label="Loading memo">
                <div className="flex items-center gap-3 mb-6 text-sm text-base-content/75">
                  <MemoLoadingArt />
                  <div>
                    <p className="font-medium text-base-content">Loading memo…</p>
                    <p className="text-xs text-base-content/60">Preparing interactive blocks and typography</p>
                  </div>
                </div>
                <div className="space-y-5" aria-hidden="true">
                  <div className="h-44 sm:h-56 w-full rounded-box bg-base-200 animate-pulse border border-base-300" />
                  <div className="h-9 w-2/3 rounded-field bg-base-200 animate-pulse" />
                  <div className="h-4 w-5/6 rounded bg-base-200/80 animate-pulse" />
                  <div className="h-4 w-3/5 rounded bg-base-200/80 animate-pulse" />
                  <div className="pt-4 space-y-3">
                    <div className="h-3.5 w-full rounded bg-base-200/70 animate-pulse" />
                    <div className="h-3.5 w-11/12 rounded bg-base-200/70 animate-pulse" />
                    <div className="h-3.5 w-4/5 rounded bg-base-200/70 animate-pulse" />
                  </div>
                </div>
              </div>
            </motion.div>
          ) : viewState === 'error' ? (
            <motion.div
              key="reader-error"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.14 } }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
              className="pages-section !pt-10"
            >
              <div className="card border border-base-300 bg-base-100 px-6 py-12 text-center items-center max-w-xl mx-auto" role="alert">
                <MemoSearchEmptyArt className="mb-4" />
                <h1 className="text-2xl font-bold tracking-tight text-base-content text-balance mb-2">
                  {state.error?.status === 404 ? 'Memo not found' : 'This memo could not be loaded'}
                </h1>
                <p className="text-sm text-base-content/75 max-w-[44ch] leading-relaxed text-pretty mb-6">
                  {state.error?.status === 404
                    ? 'This link may have moved, been renamed, or is no longer publicly shared.'
                    : 'A temporary error interrupted loading this memo. Please try again in a moment.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to={PUBLIC_SITE_FEATURES.showPublicMemos ? '/p' : '/'}
                    onClick={handleBackToDirectory}
                    className="ui-arrow-nudge-back btn btn-primary min-h-11 px-5 gap-2"
                  >
                    <FiArrowLeft className="ui-arrow-icon" aria-hidden="true" />
                    <span>{PUBLIC_SITE_FEATURES.showPublicMemos ? 'Browse Public Memos' : 'Back to home'}</span>
                  </Link>
                  {state.error?.status !== 404 && (
                    <button
                      type="button"
                      className="btn btn-outline border-base-300 min-h-11 px-5 gap-2"
                      onClick={retry}
                    >
                      <FiRefreshCw aria-hidden="true" />
                      <span>Try again</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          ) : headerEntry ? (
            <motion.article
              key={`reader-article-${headerEntry.id || slug}`}
              ref={articleRef}
              initial={matchingPreview ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.14 } }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              className="pages-section page-article !pt-6 sm:!pt-8"
              style={{
                '--note-unit': `${readingSize}px`,
                '--note-reading-font': fontStack,
              } as React.CSSProperties}
            >
              {/* Editorial Top Context Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-6 border-b border-base-300/75">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
                  <Link
                    to={PUBLIC_SITE_FEATURES.showPublicMemos ? '/p' : '/'}
                    onClick={handleBackToDirectory}
                    className="ui-arrow-nudge-back btn btn-ghost btn-sm min-h-10 px-2.5 -ml-2.5 gap-1.5 text-base-content/80 hover:text-primary"
                  >
                    <FiArrowLeft className="ui-arrow-icon" aria-hidden="true" />
                    <span>{PUBLIC_SITE_FEATURES.showPublicMemos ? 'Public Memos' : 'Home'}</span>
                  </Link>

                  <span aria-hidden="true" className="text-base-content/30 hidden sm:inline">/</span>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-base-content/75">
                    <span className="inline-flex items-center gap-1.5 font-mono text-base-content/70">
                      <FiLink2 size={12} className="text-primary shrink-0" aria-hidden="true" />
                      <span>Shared memo</span>
                    </span>
                    {authorLabel && (
                      <>
                        <span aria-hidden="true" className="text-base-content/35">·</span>
                        <span className="text-base-content/80">
                          by <strong className="font-semibold text-base-content">{authorLabel}</strong>
                          {headerEntry.author?.username && headerEntry.author.username !== authorLabel && (
                            <span className="font-mono text-[11px] text-base-content/60 ml-1">
                              (@{headerEntry.author.username})
                            </span>
                          )}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {PUBLIC_SITE_FEATURES.showAuthLinks && (
                  <Link
                    to="/notes"
                    className="btn btn-outline border-base-300 btn-sm min-h-10 px-3.5 text-xs font-medium shrink-0"
                  >
                    Open workspace
                  </Link>
                )}
              </div>

              {state.parentPage && (
                <Link to={state.parentPage.canonicalPath} className="project-return">
                  <FiArrowLeft aria-hidden="true" /> Back to {state.parentPage.title}
                </Link>
              )}

              <ProjectPages key={`project-pages-${headerEntry.id}`} navigation={state.projectNavigation} />

              <NoteArticleHeader
                page={headerEntry}
                readingMinutes={info.readingMinutes}
                coverTransitionName={coverTransitionName}
                onCategoryClick={PUBLIC_SITE_FEATURES.showPublicMemos ? handleCategoryClick : undefined}
                onTagClick={PUBLIC_SITE_FEATURES.showPublicMemos ? handleTagClick : undefined}
                actions={
                  <>
                    {!linkedId && (
                      <StarButton
                        variant="article"
                        starred={Boolean(headerEntry.starred)}
                        count={headerEntry.starCount ?? 0}
                        pending={starPending}
                        disabled={!page}
                        title={
                          (headerEntry.starsWeek ?? 0) > 0
                            ? `${headerEntry.starsWeek} this week · ${headerEntry.starsMonth ?? 0} this month`
                            : undefined
                        }
                        onToggle={() => void handleToggleStar()}
                      />
                    )}
                    {/* Morphing Copy link button — in-place state swap prevents layout shift */}
                    <motion.button
                      type="button"
                      layout={reduceMotion ? false : 'size'}
                      transition={{ duration: 0.2, ease: EASE_OUT }}
                      className={cn(
                        'article-action overflow-hidden',
                        copyStatus === 'copied' && 'is-copied',
                      )}
                      onClick={copyLink}
                      aria-live="polite"
                    >
                      <AnimatePresence mode="popLayout" initial={false}>
                        {copyStatus === 'copied' ? (
                          <motion.span
                            key="copy-copied"
                            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.1 } }
                                : { opacity: 0, y: -4, transition: { duration: 0.11, ease: EASE_OUT } }
                            }
                            transition={{ duration: 0.15, ease: EASE_OUT }}
                            className="inline-flex items-center gap-1.5 text-primary font-medium"
                          >
                            <FiCheck aria-hidden="true" />
                            <span>Copied</span>
                          </motion.span>
                        ) : copyStatus === 'error' ? (
                          <motion.span
                            key="copy-error"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0, transition: { duration: 0.11 } }}
                            transition={{ duration: 0.15 }}
                            className="inline-flex items-center gap-1.5"
                          >
                            <FiCopy aria-hidden="true" />
                            <span>Copy URL</span>
                          </motion.span>
                        ) : (
                          <motion.span
                            key="copy-idle"
                            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={
                              reduceMotion
                                ? { opacity: 0, transition: { duration: 0.1 } }
                                : { opacity: 0, y: 4, transition: { duration: 0.11, ease: EASE_OUT } }
                            }
                            transition={{ duration: 0.15, ease: EASE_OUT }}
                            className="inline-flex items-center gap-1.5"
                          >
                            <FiCopy aria-hidden="true" />
                            <span>Copy link</span>
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </motion.button>

                    <NotePopover
                      label="Download page"
                      trigger={
                        <button type="button" className="article-action">
                          <FiDownload aria-hidden="true" />
                          <span>Download</span>
                        </button>
                      }
                    >
                      <div className="project-download-options">
                        <button type="button" className="note-control" onClick={downloadMarkdown}>
                          Download Markdown
                        </button>
                        <button type="button" className="note-control" onClick={() => window.print()}>
                          Print / Save PDF
                        </button>
                      </div>
                      {downloadStatus && (
                        <p className="project-download-status" role="status">
                          {downloadStatus}
                        </p>
                      )}
                    </NotePopover>

                    <NotePopover
                      label="Reading options"
                      trigger={
                        <button type="button" className="article-action">
                          <FiSliders aria-hidden="true" />
                          <span>Reading options</span>
                        </button>
                      }
                    >
                      <label className="note-option">
                        Font
                        <NoteSelect
                          label="Font"
                          value={readingFont}
                          onValueChange={changeReadingFont}
                          options={READING_FONT_OPTIONS}
                        />
                      </label>
                      <label className="note-option">
                        Text size
                        <NoteSelect
                          label="Text size"
                          value={readingSize}
                          onValueChange={setReadingSize}
                          options={[
                            { value: '18', label: 'Standard' },
                            { value: '20', label: 'Comfortable' },
                            { value: '22', label: 'Large' },
                          ]}
                        />
                      </label>
                      {outlineItems.length > 0 && (
                        <label className="note-option-check">
                          <FiList aria-hidden="true" />
                          <span>Show page outline</span>
                          <input
                            type="checkbox"
                            checked={showOutline}
                            onChange={(event) => setShowOutline(event.target.checked)}
                          />
                        </label>
                      )}
                    </NotePopover>
                  </>
                }
              />

              {/* Accessible screen-reader status without causing visual layout shift */}
              <span className="sr-only" role="status" aria-live="polite">
                {copyStatus === 'copied'
                  ? 'Link copied to clipboard'
                  : copyStatus === 'error'
                    ? 'Copy the URL from your address bar'
                    : downloadStatus}
              </span>

              {/* Interruptible, Origin-Aware Floating "On this page" Outline */}
              {showOutline && outlineItems.length > 0 && (
                <div
                  ref={outlineRef}
                  className={cn(
                    'article-outline',
                    isCompactOutline && 'is-compact',
                    outlineOpen && 'is-open',
                  )}
                >
                  <button
                    type="button"
                    className="article-outline-toggle"
                    aria-expanded={outlineOpen}
                    aria-controls={outlinePanelId}
                    onClick={() => setOutlineOpen((open) => !open)}
                  >
                    <span className="article-outline-title">
                      <FiList aria-hidden="true" />
                      <span>On this page</span>
                    </span>
                    <FiChevronDown
                      className={cn('article-outline-chevron', outlineOpen && 'is-open')}
                      aria-hidden="true"
                    />
                  </button>

                  <AnimatePresence initial={false}>
                    {outlineOpen && (
                      <motion.nav
                        id={outlinePanelId}
                        key="reader-outline-nav"
                        aria-label="On this page"
                        initial={
                          reduceMotion
                            ? { opacity: 0 }
                            : { opacity: 0, y: isCompactOutline ? 8 : -6, scale: 0.98 }
                        }
                        animate={
                          reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }
                        }
                        exit={
                          reduceMotion
                            ? { opacity: 0, transition: { duration: 0.12 } }
                            : {
                                opacity: 0,
                                y: isCompactOutline ? 6 : -4,
                                scale: 0.98,
                                transition: { duration: 0.14, ease: EASE_OUT },
                              }
                        }
                        transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: EASE_OUT }}
                        style={{
                          transformOrigin: isCompactOutline ? 'bottom left' : 'top left',
                        }}
                        className="article-outline-nav"
                      >
                        <LayoutGroup id="reader-outline">
                          <ol>
                            {outlineItems.map(
                              (heading: { id: string; title: string; level: number }, index: number) => {
                                const isActive = activeHeadingId === heading.id;
                                const isPassed = activeOutlineIndex > index;
                                const itemDelay = reduceMotion ? 0 : Math.min(index, 8) * 0.035;
                                return (
                                  <motion.li
                                    key={heading.id}
                                    initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -6 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    transition={{
                                      duration: reduceMotion ? 0.12 : 0.18,
                                      delay: itemDelay,
                                      ease: EASE_OUT,
                                    }}
                                    className={isActive ? 'is-active' : isPassed ? 'is-passed' : undefined}
                                  >
                                    {isActive && (
                                      <motion.span
                                        layoutId="reader-outline-active"
                                        transition={reduceMotion ? { duration: 0.12 } : OUTLINE_SPRING}
                                        className="article-outline-active-pill"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <Link
                                      to={`#${heading.id}`}
                                      state={location.state}
                                      aria-current={isActive ? 'location' : undefined}
                                      onClick={() => {
                                        manualHeadingRef.current = {
                                          id: heading.id,
                                          until: Date.now() + 700,
                                        };
                                        setActiveHeadingId(heading.id);
                                        revealSection(heading.id);
                                        if (isCompactOutline) setOutlineOpen(false);
                                      }}
                                    >
                                      <span className="article-outline-dot" aria-hidden="true" />
                                      <span
                                        className="article-outline-label"
                                        style={{ paddingInlineStart: `${(heading.level - 1) * 10}px` }}
                                      >
                                        {heading.title}
                                      </span>
                                    </Link>
                                  </motion.li>
                                );
                              },
                            )}
                          </ol>
                        </LayoutGroup>
                      </motion.nav>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Article Body (or smooth inline body placeholder during warm directory transition) */}
              {page ? (
                <NoteArticleBody
                  key={`article-body-${page.id}`}
                  page={{ blocks: page.blocks, reproducibility: page.reproducibility }}
                  theme={resolvedTheme}
                  ignoreInlineFontFamily={hasFontOverride}
                />
              ) : (
                <div className="pt-4 space-y-4" role="status" aria-label="Loading memo content">
                  <div className="flex items-center gap-3 text-xs text-base-content/65">
                    <MemoLoadingArt className="!w-10" />
                    <span>Loading interactive blocks…</span>
                  </div>
                  <div className="space-y-3" aria-hidden="true">
                    <div className="h-4 w-full rounded bg-base-200 animate-pulse" />
                    <div className="h-4 w-11/12 rounded bg-base-200 animate-pulse" />
                    <div className="h-4 w-4/5 rounded bg-base-200 animate-pulse" />
                  </div>
                </div>
              )}
            </motion.article>
          ) : null}
        </AnimatePresence>
      </MotionConfig>
    </PublicShell>
  );
}
