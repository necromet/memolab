import { useLayoutEffect, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';

/** Measure the actual surface before clamping it to the viewport. */
export function useAnchoredOverlay(ref: RefObject<HTMLElement | null>, rect: DOMRect | null, side: 'top' | 'bottom' = 'bottom', anchor?: HTMLElement | null) {
  const [position, setPosition] = useState<CSSProperties>({ left: 12, top: 12, visibility: 'hidden' });
  const anchorLeft = rect?.left;
  const anchorTop = rect?.top;
  const anchorBottom = rect?.bottom;
  const anchorWidth = rect?.width;
  useLayoutEffect(() => {
    const surface = ref.current;
    if (!surface || anchorLeft == null || anchorTop == null || anchorBottom == null || anchorWidth == null) return;
    const viewport = window.visualViewport;
    const place = () => {
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const right = viewportLeft + viewportWidth - 12;
      const bottom = viewportTop + viewportHeight - 12;
      surface.style.setProperty('--notes-overlay-viewport-width', `${viewportWidth}px`);
      surface.style.setProperty('--notes-overlay-viewport-height', `${viewportHeight}px`);
      // Entry animations scale the painted box; clamp using its final layout size.
      const width = surface.offsetWidth;
      const height = surface.offsetHeight;
      const liveRect = anchor?.getBoundingClientRect();
      const left = Math.max(viewportLeft + 12, Math.min((liveRect?.left ?? anchorLeft) + (liveRect?.width ?? anchorWidth) / 2 - width / 2, right - width));
      const above = (liveRect?.top ?? anchorTop) - height - 8;
      const below = (liveRect?.bottom ?? anchorBottom) + 8;
      const preferred = side === 'top' ? above : below;
      const alternate = side === 'top' ? below : above;
      const top = Math.max(viewportTop + 12, Math.min(preferred >= viewportTop + 12 && preferred + height <= bottom ? preferred : alternate, bottom - height));
      setPosition(previous => previous.left === left && previous.top === top && !previous.visibility ? previous : { left, top });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(surface);
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    if (anchor) window.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [ref, anchorLeft, anchorTop, anchorBottom, anchorWidth, side, anchor]);
  return {
    position: 'fixed', zIndex: 1000, width: 'max-content',
    maxWidth: 'calc(var(--notes-overlay-viewport-width, 100vw) - 24px)',
    maxHeight: 'calc(var(--notes-overlay-viewport-height, 100dvh) - 24px)',
    ...position,
  } as CSSProperties;
}
