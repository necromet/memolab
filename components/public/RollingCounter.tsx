import React from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '../../lib/utils';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

interface RollingCounterProps {
  value: number;
  className?: string;
}

/**
 * Tabular vertical slot-drum counter.
 * Rolls individual digits smoothly to the new value and snaps immediately under prefers-reduced-motion.
 */
export function RollingCounter({ value, className }: RollingCounterProps) {
  const reduceMotion = useReducedMotion();
  const safeValue = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const formatted = safeValue.toLocaleString();

  if (reduceMotion) {
    return (
      <span className={cn('inline-block tabular-nums [font-variant-numeric:lining-nums_tabular-nums]', className)}>
        {formatted}
      </span>
    );
  }

  const chars = formatted.split('');
  return (
    <span
      className={cn(
        'inline-flex items-baseline tabular-nums [font-variant-numeric:lining-nums_tabular-nums]',
        className,
      )}
    >
      <span className="sr-only">{formatted}</span>
      <span aria-hidden="true" className="inline-flex items-baseline">
        {chars.map((char, index) => {
          const digit = Number(char);
          // Key from the right so tens/units stay anchored when digit count grows or shrinks
          const slotKey = `pos-${chars.length - index}`;
          if (!Number.isInteger(digit) || char < '0' || char > '9') {
            return (
              <span key={`${slotKey}-sep-${char}`} className="inline-block">
                {char}
              </span>
            );
          }
          return (
            <span
              key={slotKey}
              className="relative inline-block h-[1.15em] overflow-hidden align-bottom leading-[1.15]"
            >
              <span
                className="flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
                style={{ transform: `translateY(${-digit * 1.15}em)` }}
              >
                {DIGITS.map((d) => (
                  <span key={d} className="block h-[1.15em] leading-[1.15]">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
