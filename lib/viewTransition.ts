import { flushSync } from 'react-dom';
import type { NavigateFunction, NavigateOptions, To } from 'react-router-dom';

/**
 * Produces a valid, unique CSS `view-transition-name` for a memo cover/surface.
 */
export function memoCoverTransitionName(slug?: string | null): string | undefined {
  if (!slug) return undefined;
  const normalized = slug.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return normalized ? `memo-cover-${normalized.slice(0, 64)}` : undefined;
}

/**
 * Navigates using the View Transitions API when supported and motion is allowed.
 * Falls back cleanly to standard React Router navigation otherwise.
 */
export function navigateWithViewTransition(
  navigate: NavigateFunction,
  to: To,
  options?: NavigateOptions,
) {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startViewTransition =
    typeof document !== 'undefined'
      ? (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition
      : undefined;

  if (prefersReduced || typeof startViewTransition !== 'function') {
    navigate(to, options);
    return;
  }

  startViewTransition.call(document, () => {
    flushSync(() => {
      navigate(to, options);
    });
  });
}
