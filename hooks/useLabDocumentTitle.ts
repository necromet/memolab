import { useEffect } from 'react';
import { formatDocumentTitle } from '@memolab/config';
import { LAB_BRAND } from '../lib/brand';

export { LAB_BRAND } from '../lib/brand';

export interface LabTitleContext {
  pathname: string;
  currentMode: string | null;
  noteTitle?: string | null;
  databaseConnectionName?: string | null;
  storageTitle?: string | null;
}

export function resolveLabTitle(ctx: LabTitleContext): string {
  const { pathname, currentMode } = ctx;

  if (pathname.startsWith('/features')) {
    return formatDocumentTitle(['Features'], LAB_BRAND);
  }
  if (pathname.startsWith('/about')) {
    return formatDocumentTitle(['About'], LAB_BRAND);
  }
  if (pathname.startsWith('/docs')) {
    return formatDocumentTitle(['Quick Start'], LAB_BRAND);
  }
  if (pathname.startsWith('/settings') || currentMode === 'settings') {
    return formatDocumentTitle(['Settings'], LAB_BRAND);
  }
  if (pathname.startsWith('/login')) {
    return formatDocumentTitle(['Sign in'], LAB_BRAND);
  }
  if (currentMode === 'notes' || pathname === '/notes' || pathname.startsWith('/notes/')) {
    const item = ctx.noteTitle || null;
    return formatDocumentTitle([item, 'Memos'], LAB_BRAND);
  }
  if (currentMode === 'storage') {
    return formatDocumentTitle([ctx.storageTitle || null, 'Storage'], LAB_BRAND);
  }

  return LAB_BRAND;
}

export function useLabDocumentTitle(ctx: LabTitleContext): void {
  useEffect(() => {
    const previous = document.title;
    document.title = resolveLabTitle(ctx);
    return () => {
      document.title = previous;
    };
  }, [ctx.pathname, ctx.currentMode, ctx.noteTitle, ctx.databaseConnectionName, ctx.storageTitle]);
}
