import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, List } from 'lucide-react';
import { revealNoteTarget } from '@memolab/ui/note-tabs';
import { getNoteDocumentInfo } from '@memolab/ui/note-document-data';

export interface NoteOutlineHeading {
  id: string;
  blockId?: string;
  index: number;
  title: string;
  level: 1 | 2 | 3;
}

export function extractNoteHeadings(blocks: unknown): NoteOutlineHeading[] {
  return getNoteDocumentInfo(blocks, true).outline.map((heading, index) => ({
    ...heading, id: heading.panelId ? heading.id : heading.blockId ?? heading.id.replace('note-section-', 'note-heading-'), index,
  }));
}

function findHeadingElement(container: HTMLElement, heading: NoteOutlineHeading): HTMLElement | null {
  if (heading.blockId) {
    try {
      const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(heading.blockId)
        : heading.blockId.replace(/"/g, '\\"');
      const byBlockId = container.querySelector<HTMLElement>(`[data-block-id="${escaped}"]`);
      if (byBlockId) return byBlockId;
    } catch {
      // Fall through to index lookup
    }
  }
  const allHeadings = container.querySelectorAll<HTMLElement>('.tiptap-editor :is(h1, h2, h3), .note-document :is(h1, h2, h3)');
  return allHeadings[heading.index] || null;
}

function revealHeadingInContainer(container: HTMLElement, heading: NoteOutlineHeading) {
  const target = findHeadingElement(container, heading);
  if (!target) return;
  revealNoteTarget(target, headingElement => {
    const containerRect = container.getBoundingClientRect();
    const targetRect = headingElement.getBoundingClientRect();
    const targetTop = container.scrollTop + (targetRect.top - containerRect.top) - 24;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  });
}

interface NoteFloatingOutlineProps {
  headings: NoteOutlineHeading[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

const COMPACT_OUTLINE_MAX_WIDTH = 960;

export const NoteFloatingOutline: React.FC<NoteFloatingOutlineProps> = ({
  headings,
  scrollContainerRef,
}) => {
  const [activeHeadingId, setActiveHeadingId] = useState<string>(() => headings[0]?.id || '');
  const [isCompact, setIsCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < COMPACT_OUTLINE_MAX_WIDTH);
  const [isOpen, setIsOpen] = useState(() => !(typeof window !== 'undefined' && window.innerWidth < COMPACT_OUTLINE_MAX_WIDTH));
  const isCompactRef = useRef(isCompact);
  const outlineRef = useRef<HTMLDetailsElement>(null);
  const manualHeadingRef = useRef<{ id: string; until: number }>({ id: '', until: 0 });

  const activeIndex = useMemo(
    () => headings.findIndex(h => h.id === activeHeadingId),
    [headings, activeHeadingId]
  );

  useLayoutEffect(() => {
    const container = scrollContainerRef.current ?? outlineRef.current?.closest<HTMLDivElement>('.note-workspace-scroll') ?? null;
    if (!container) return;

    const syncCompact = () => {
      const compact = container.clientWidth < COMPACT_OUTLINE_MAX_WIDTH;
      if (compact !== isCompactRef.current) {
        isCompactRef.current = compact;
        setIsCompact(compact);
        setIsOpen(!compact);
        if (outlineRef.current) outlineRef.current.open = !compact;
      }
    };

    syncCompact();
    const observer = new ResizeObserver(syncCompact);
    observer.observe(container);
    return () => observer.disconnect();
  }, [scrollContainerRef]);

  useEffect(() => {
    if (!isCompact) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!outlineRef.current?.open) return;
      if (event.target instanceof Node && !outlineRef.current.contains(event.target)) {
        outlineRef.current.open = false;
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!outlineRef.current?.open) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        outlineRef.current.open = false;
        setIsOpen(false);
        outlineRef.current.querySelector('summary')?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCompact]);

  useEffect(() => {
    if (headings.length === 0) return;
    if (!headings.some(h => h.id === activeHeadingId)) {
      setActiveHeadingId(headings[0].id);
    }
  }, [headings, activeHeadingId]);

  useEffect(() => {
    const container = scrollContainerRef.current ?? outlineRef.current?.closest<HTMLDivElement>('.note-workspace-scroll') ?? null;
    if (!container || headings.length === 0) return;

    const updateActiveHeading = () => {
      if (Date.now() < manualHeadingRef.current.until && manualHeadingRef.current.id) {
        setActiveHeadingId(manualHeadingRef.current.id);
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const scrollTop = container.scrollTop;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);

      const visibleHeadings = headings.filter(heading => {
        const el = findHeadingElement(container, heading);
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.height > 0;
      });

      if (visibleHeadings.length === 0) return;

      if (maxScroll > 0 && scrollTop >= maxScroll - 4) {
        setActiveHeadingId(visibleHeadings[visibleHeadings.length - 1].id);
        return;
      }

      const bottomRamp = 280;
      const bottomRatio = maxScroll > 0
        ? Math.min(1, Math.max(0, (scrollTop - Math.max(0, maxScroll - bottomRamp)) / Math.min(bottomRamp, maxScroll)))
        : 0;
      const triggerY = 96 + bottomRatio * Math.max(0, container.clientHeight - 160);

      let current = visibleHeadings[0].id;
      for (const heading of visibleHeadings) {
        const el = findHeadingElement(container, heading);
        if (!el) continue;
        const relativeTop = el.getBoundingClientRect().top - containerRect.top;
        if (relativeTop <= triggerY) current = heading.id;
      }
      setActiveHeadingId(current);
    };

    const rafId = requestAnimationFrame(updateActiveHeading);
    const resizeObserver = new ResizeObserver(updateActiveHeading);
    const canvas = container.firstElementChild;
    if (canvas) resizeObserver.observe(canvas);
    container.addEventListener('scroll', updateActiveHeading, { passive: true });
    window.addEventListener('resize', updateActiveHeading, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener('scroll', updateActiveHeading);
      window.removeEventListener('resize', updateActiveHeading);
    };
  }, [headings, scrollContainerRef]);

  // Keep the active heading visible when the outline itself scrolls
  useEffect(() => {
    const outlineEl = outlineRef.current;
    if (!outlineEl || !isOpen || !activeHeadingId || outlineEl.scrollHeight <= outlineEl.clientHeight) return;
    const activeBtn = outlineEl.querySelector<HTMLElement>('button[aria-current="location"]');
    if (!activeBtn) return;
    const containerRect = outlineEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.top < containerRect.top + 48) {
      outlineEl.scrollTop -= (containerRect.top + 48) - btnRect.top;
    } else if (btnRect.bottom > containerRect.bottom - 16) {
      outlineEl.scrollTop += btnRect.bottom - (containerRect.bottom - 16);
    }
  }, [activeHeadingId, isOpen]);

  if (headings.length === 0) return null;

  return (
    <details
      ref={outlineRef}
      className={`notes-floating-outline${isCompact ? ' is-compact' : ''}`}
      open={isOpen}
      onToggle={event => setIsOpen(event.currentTarget.open)}
    >
      <summary
        onClick={event => {
          event.preventDefault();
          setIsOpen(prev => {
            const next = !prev;
            if (outlineRef.current) outlineRef.current.open = next;
            return next;
          });
        }}
      >
        <span className="notes-outline-title">
          <List size={14} aria-hidden="true" />
          <span>On this page</span>
        </span>
        <ChevronDown size={14} className="notes-outline-chevron" aria-hidden="true" />
      </summary>
      <nav aria-label="On this page">
        <ol>
          {headings.map((heading, index) => {
            const isActive = activeHeadingId === heading.id;
            const isPassed = activeIndex > index;
            return (
              <li
                key={heading.id}
                className={isActive ? 'is-active' : isPassed ? 'is-passed' : undefined}
                style={{ '--outline-index': Math.min(index, 12) } as React.CSSProperties}
              >
                <button
                  type="button"
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => {
                    manualHeadingRef.current = { id: heading.id, until: Date.now() + 700 };
                    setActiveHeadingId(heading.id);
                    if (scrollContainerRef.current) {
                      revealHeadingInContainer(scrollContainerRef.current, heading);
                    }
                    if (isCompact) {
                      if (outlineRef.current) outlineRef.current.open = false;
                      setIsOpen(false);
                    }
                  }}
                >
                  <span className="notes-outline-dot" aria-hidden="true" />
                  <span
                    className="notes-outline-label"
                    style={{ paddingInlineStart: `${(heading.level - 1) * 10}px` }}
                  >
                    {heading.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    </details>
  );
};
