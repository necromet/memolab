import React from 'react';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { cn } from '../../lib/utils';

export interface MemoLogoProps {
  /** Rendered height in pixels. Width scales with the wordmark's aspect ratio. */
  height?: number;
  /**
   * Color adaptation mode:
   * - `brand` and `primary`: active theme's `--color-primary`
   * - `ink`: active theme's `--color-base-content`
   */
  tone?: 'brand' | 'primary' | 'ink';
  /** Mark decorative when an enclosing link or heading already provides an accessible label. */
  decorative?: boolean;
  label?: string;
  className?: string;
}

const LOGO_ASPECT_RATIO = '1127 / 284';
const memoLogoUrl = `${import.meta.env.BASE_URL}memolab.svg`;

export const MemoLogo: React.FC<MemoLogoProps> = ({
  height = 26,
  tone = 'brand',
  decorative = false,
  label = MEMOLAB_BRAND_NAME,
  className,
}) => {
  const toneClass = tone === 'ink' ? 'text-base-content' : 'text-primary';

  const maskStyle: React.CSSProperties = {
    height: `${height}px`,
    aspectRatio: LOGO_ASPECT_RATIO,
    maskImage: `url(${memoLogoUrl})`,
    WebkitMaskImage: `url(${memoLogoUrl})`,
  };

  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn('memo-logo', toneClass, className)}
      style={maskStyle}
    />
  );
};

export default MemoLogo;
