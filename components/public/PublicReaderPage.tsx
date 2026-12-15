import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheck,
  FiChevronDown,
  FiCopy,
  FiDownload,
  FiFileText,
  FiLink2,
  FiList,
  FiSliders,
} from 'react-icons/fi';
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
import { PublicShell } from './PublicShell';
import '@memolab/ui/note-document.css';
import './Pages.css';

const READING_FONT_KEY = 'memolab:readingFont';
const PUBLISHED_FONT_OPTION: PortfolioReadingFont = 'portfolio-default';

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
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary>
          <FiList aria-hidden="true" /> Project pages <FiChevronDown aria-hidden="true" />
        </summary>
        <nav aria-label="Project pages">
          <ProjectPageList pages={[{ ...root, children: nodes }]} currentId={currentId} />
        </nav>
      </details>
    </div>
  );
}

interface PublicReaderPageProps {
  theme?: 'dark' | 'light';
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

export default function PublicReaderPage({ theme = 'dark', themeSettings }: PublicReaderPageProps) {
  const resolvedTheme = themeSettings?.theme ?? theme;
  const { username, slug = '', linkedId } = useParams<{ username?: string; slug: string; linkedId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { hash } = location;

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
    const title = page?.title || (state.error?.status === 404 ? 'Memo not found' : 'Shared Memo');
    document.title = formatDocumentTitle([title], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, [page?.title, state.error?.status]);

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

  const [copyStatus, setCopyStatus] = useState('');
  const [downloadStatus, setDownloadStatus] = useState('');
  const [readingSize, setReadingSize] = useState('18');
  const [readingFont, setReadingFont] = useState<PortfolioReadingFont>(savedReadingFont);
  const hasFontOverride = readingFont !== PUBLISHED_FONT_OPTION;
  const fontStack = portfolioReadingFontStack(hasFontOverride ? readingFont : page?.readingFont);
  const [showOutline, setShowOutline] = useState(true);
  const [isCompactOutline, setIsCompactOutline] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia('(min-width: 1024px)').matches : false,
  );
  const [outlineOpen, setOutlineOpen] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );
  const [activeHeadingId, setActiveHeadingId] = useState('');

  const articleRef = useRef<HTMLElement>(null);
  const outlineRef = useRef<HTMLDetailsElement>(null);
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
      setCopyStatus('Link copied');
    } catch {
      setCopyStatus('Copy the URL from your address bar.');
    }
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyStatus(''), 4000);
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

  if (state.loading) {
    return (
      <PublicShell themeSettings={themeSettings}>
        <div className="pages-section page-article !pt-8">
          <div className="pages-loading" role="status" aria-label="Loading memo">
            <span className="pages-loading-label">
              <FiFileText aria-hidden="true" /> Loading memo…
            </span>
            <div className="article-skeleton" aria-hidden="true">
              <div className="pages-skeleton">
                <span />
                <span />
                <span />
              </div>
            </div>
          </div>
        </div>
      </PublicShell>
    );
  }

  if (state.error || !page) {
    const missing = state.error?.status === 404;
    return (
      <PublicShell themeSettings={themeSettings}>
        <div className="pages-section !pt-8">
          <Link to="/" className="back-link">
            <FiArrowLeft aria-hidden="true" /> Back to {MEMOLAB_BRAND_NAME}
          </Link>
          <div className="pages-state" role="alert">
            <FiAlertCircle className="pages-state-icon" aria-hidden="true" />
            <h1>{missing ? 'Memo not found' : 'This memo could not be loaded'}</h1>
            <p>{missing ? 'This link may have changed or is no longer shared.' : 'Please try again in a moment.'}</p>
            {!missing && (
              <button type="button" className="btn btn-outline btn-sm" onClick={retry}>
                Try again
              </button>
            )}
          </div>
        </div>
      </PublicShell>
    );
  }

  const authorLabel = page.author?.displayName?.trim() || page.author?.username?.trim();

  return (
    <PublicShell themeSettings={themeSettings}>
      <article
        ref={articleRef}
        className="pages-section page-article !pt-7 sm:!pt-9"
        style={{
          '--note-unit': `${readingSize}px`,
          '--note-reading-font': fontStack,
        } as React.CSSProperties}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
            <span className="inline-flex items-center gap-1.5 font-mono text-base-content/65">
              <FiLink2 size={12} className="text-primary shrink-0" aria-hidden="true" />
              <span>Shared memo</span>
            </span>
            {authorLabel && (
              <>
                <span aria-hidden="true" className="text-base-content/40">·</span>
                <span className="text-base-content/80">
                  by <strong className="font-medium text-base-content">{authorLabel}</strong>
                  {page.author?.username && page.author.username !== authorLabel && (
                    <span className="font-mono text-[11px] text-base-content/60 ml-1">
                      (@{page.author.username})
                    </span>
                  )}
                </span>
              </>
            )}
          </div>

          <Link
            to="/notes"
            className="link link-hover text-xs text-base-content/65"
          >
            Open workspace
          </Link>
        </div>

        {state.parentPage && (
          <Link to={state.parentPage.canonicalPath} className="project-return">
            <FiArrowLeft aria-hidden="true" /> Back to {state.parentPage.title}
          </Link>
        )}

        <ProjectPages key={page.id} navigation={state.projectNavigation} />

        <NoteArticleHeader
          page={page}
          readingMinutes={info.readingMinutes}
          status={copyStatus || downloadStatus}
          actions={
            <>
              <button type="button" className="article-action" onClick={copyLink}>
                {copyStatus === 'Link copied' ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
                Copy link
              </button>

              <NotePopover
                label="Download page"
                trigger={
                  <button type="button" className="article-action">
                    <FiDownload aria-hidden="true" />
                    Download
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
              </NotePopover>

              <NotePopover
                label="Reading options"
                trigger={
                  <button type="button" className="article-action">
                    <FiSliders aria-hidden="true" />
                    Reading options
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

        {showOutline && outlineItems.length > 0 && (
          <details
            ref={outlineRef}
            className={`article-outline${isCompactOutline ? ' is-compact' : ''}`}
            open={outlineOpen}
            onToggle={(event) => setOutlineOpen(event.currentTarget.open)}
          >
            <summary
              onClick={(event) => {
                event.preventDefault();
                setOutlineOpen((prev) => {
                  const next = !prev;
                  if (outlineRef.current) outlineRef.current.open = next;
                  return next;
                });
              }}
            >
              <span className="article-outline-title">
                <FiList aria-hidden="true" />
                <span>On this page</span>
              </span>
              <FiChevronDown className="article-outline-chevron" aria-hidden="true" />
            </summary>
            <nav aria-label="On this page">
              <ol>
                {outlineItems.map((heading: { id: string; title: string; level: number }, index: number) => {
                  const isActive = activeHeadingId === heading.id;
                  const isPassed = activeOutlineIndex > index;
                  return (
                    <li
                      key={heading.id}
                      className={isActive ? 'is-active' : isPassed ? 'is-passed' : undefined}
                      style={{ '--outline-index': Math.min(index, 12) } as React.CSSProperties}
                    >
                      <Link
                        to={`#${heading.id}`}
                        state={location.state}
                        aria-current={isActive ? 'location' : undefined}
                        onClick={() => {
                          manualHeadingRef.current = { id: heading.id, until: Date.now() + 700 };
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
                    </li>
                  );
                })}
              </ol>
            </nav>
          </details>
        )}

        <NoteArticleBody
          key={page.id}
          page={{ blocks: page.blocks, reproducibility: page.reproducibility }}
          theme={resolvedTheme}
          ignoreInlineFontFamily={hasFontOverride}
        />
      </article>
    </PublicShell>
  );
}
