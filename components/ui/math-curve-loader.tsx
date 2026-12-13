import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

type LoaderVariant = 'rose' | 'lemniscate';

export interface MathCurveLoaderProps extends HTMLAttributes<HTMLSpanElement> {
  size?: number;
  className?: string;
  color?: string;
  variant?: LoaderVariant;
}

export function MathCurveLoader({
  size = 20,
  className,
  color,
  variant = 'rose',
  style,
  ...props
}: MathCurveLoaderProps) {
  const styleClass = variant === 'lemniscate' ? 'loading-dots' : 'loading-spinner';
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn('loading shrink-0 text-primary', styleClass, className)}
      style={{
        width: size,
        height: size,
        ...(color ? { color } : null),
        ...style,
      }}
      {...props}
    />
  );
}
