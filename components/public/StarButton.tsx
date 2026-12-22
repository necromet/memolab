import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Star } from 'lucide-react';
import { cn } from '../../lib/utils';
import { RollingCounter } from './RollingCounter';

export interface PublicStarResponse {
  noteId: string;
  starCount: number;
  starsWeek: number;
  starsMonth: number;
  starred: boolean;
}

export async function requestPublicMemoStar(
  noteId: string,
  starred: boolean,
): Promise<PublicStarResponse> {
  const res = await fetch(`/api/public/notes/${encodeURIComponent(noteId)}/star`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ starred }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export interface StarButtonProps {
  starred: boolean;
  count: number;
  pending?: boolean;
  disabled?: boolean;
  variant?: 'card' | 'article';
  label?: string;
  title?: string;
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

function formatStarCountLabel(count: number): string {
  return count === 1 ? '1 star' : `${count.toLocaleString()} stars`;
}

export function StarButton({
  starred,
  count,
  pending = false,
  disabled = false,
  variant = 'card',
  label,
  title,
  onToggle,
  className,
}: StarButtonProps) {
  const reduceMotion = useReducedMotion();
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0;
  const countText = formatStarCountLabel(safeCount);
  const defaultAriaLabel = starred ? `Unstar memo (${countText})` : `Star memo (${countText})`;

  if (variant === 'article') {
    return (
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-pressed={starred}
        aria-busy={pending || undefined}
        aria-label={label || defaultAriaLabel}
        title={title || (starred ? 'Remove star' : 'Star this memo')}
        className={cn(
          'article-action memo-star-action',
          starred && 'is-starred',
          className,
        )}
      >
        <motion.span
          animate={reduceMotion ? undefined : { scale: starred ? 1.08 : 1 }}
          transition={
            reduceMotion
              ? { duration: 0.1 }
              : { type: 'spring', stiffness: 460, damping: 20 }
          }
          className="inline-flex items-center"
        >
          <Star
            size={15}
            aria-hidden="true"
            className={cn(
              'transition-colors duration-150',
              starred ? 'text-warning fill-warning' : 'text-current',
            )}
          />
        </motion.span>
        <span>{starred ? 'Starred' : 'Star'}</span>
        <span className="inline-flex items-center justify-center min-w-[1.5ch] pl-1 ml-0.5 border-l border-current/20 font-mono text-xs tabular-nums [font-variant-numeric:lining-nums_tabular-nums] opacity-90">
          <RollingCounter value={safeCount} />
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={starred}
      aria-busy={pending || undefined}
      aria-label={label || defaultAriaLabel}
      title={title || (starred ? 'Remove star' : 'Star this memo')}
      className={cn(
        'relative z-10 btn btn-sm min-h-10 h-auto py-1.5 px-3 gap-1.5 rounded-field font-mono text-xs font-medium min-w-[4.25rem] justify-center tabular-nums [font-variant-numeric:lining-nums_tabular-nums] transition-colors duration-150',
        starred
          ? 'border border-warning/45 bg-warning/12 text-base-content hover:bg-warning/18'
          : 'btn-ghost border border-base-300/80 bg-base-100 text-base-content/75 hover:text-base-content hover:border-base-content/30',
        className,
      )}
    >
      <motion.span
        animate={reduceMotion ? undefined : { scale: starred ? 1.12 : 1 }}
        transition={
          reduceMotion
            ? { duration: 0.1 }
            : { type: 'spring', stiffness: 480, damping: 20 }
        }
        className="inline-flex items-center"
      >
        <Star
          size={14}
          aria-hidden="true"
          className={cn(
            'transition-colors duration-150',
            starred ? 'text-warning fill-warning' : 'text-base-content/60',
          )}
        />
      </motion.span>
      <RollingCounter value={safeCount} className="min-w-[1.5ch] text-right" />
    </button>
  );
}
