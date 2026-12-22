import React, { useId } from 'react';
import heroSvg from '../../src/assets/public-memos-hero.svg?raw';
import emptySvg from '../../src/assets/memo-search-empty.svg?raw';
import loadingSvg from '../../src/assets/memo-loading.svg?raw';
import styles from './PublicSite.module.css';
import { cn } from '../../lib/utils';

interface ArtworkProps {
  className?: string;
  decorative?: boolean;
}

function scopeSvg(raw: string, prefix: string, uid: string) {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  return raw.replaceAll(`${prefix}-`, `${prefix}-${safeUid}-`);
}

export function PublicMemosHeroArt({ className, decorative = true }: ArtworkProps) {
  const id = useId();
  return (
    <div
      aria-hidden={decorative || undefined}
      className={cn(styles.artwork, styles.directoryHeroArt, className)}
      dangerouslySetInnerHTML={{ __html: scopeSvg(heroSvg, 'pm-hero', id) }}
    />
  );
}

export function MemoSearchEmptyArt({ className, decorative = true }: ArtworkProps) {
  const id = useId();
  return (
    <div
      aria-hidden={decorative || undefined}
      className={cn(styles.emptyArtwork, className)}
      dangerouslySetInnerHTML={{ __html: scopeSvg(emptySvg, 'pm-empty', id) }}
    />
  );
}

export function MemoLoadingArt({ className, decorative = true }: ArtworkProps) {
  const id = useId();
  return (
    <div
      aria-hidden={decorative || undefined}
      className={cn(styles.loadingArtwork, className)}
      dangerouslySetInnerHTML={{ __html: scopeSvg(loadingSvg, 'pm-load', id) }}
    />
  );
}
