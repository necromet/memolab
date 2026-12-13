import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import './dropdown-motion.css';

/** A keyboard-accessible menu for canvas coordinates rather than a DOM trigger. */
export function PointMenu({ x, y, label, onClose, children, className }: {
  x: number; y: number; label: string; onClose: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [position, setPosition] = useState({ x, y });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    setPosition({ x: Math.max(12, Math.min(x, innerWidth - rect.width - 12)), y: Math.max(12, Math.min(y, innerHeight - rect.height - 12)) });
  }, [x, y]);

  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const previous = document.activeElement;
    const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    items()[0]?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!menu.contains(event.target as Node)) close.current(); };
    let search = '', lastKey = 0;
    const keydown = (event: KeyboardEvent) => {
      const choices = items();
      const index = choices.indexOf(document.activeElement as HTMLButtonElement);
      let next: HTMLButtonElement | undefined;
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault(); event.stopPropagation(); close.current(); return;
      }
      if (event.key === 'ArrowDown') next = choices[(index + 1) % choices.length];
      else if (event.key === 'ArrowUp') next = choices[(index - 1 + choices.length) % choices.length];
      else if (event.key === 'Home') next = choices[0];
      else if (event.key === 'End') next = choices.at(-1);
      else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== ' ') {
        const now = performance.now();
        search = (now - lastKey > 500 ? '' : search) + event.key.toLowerCase();
        lastKey = now;
        const ordered = [...choices.slice(index + 1), ...choices.slice(0, index + 1)];
        next = ordered.find(item => item.textContent?.trim().toLowerCase().startsWith(search));
      }
      if (next) { event.preventDefault(); next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
    };
    document.addEventListener('pointerdown', outside);
    menu.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('pointerdown', outside);
      menu.removeEventListener('keydown', keydown);
      if ((menu.contains(document.activeElement) || document.activeElement === document.body) && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-state="open"
      data-side="bottom"
      className={cn('dropdown-surface fixed max-h-[calc(100dvh-24px)] min-w-[200px] overflow-y-auto rounded-box border border-base-300 bg-base-200 p-1.5 text-base-content shadow-2xl', className)}
      style={{ left: position.x, top: position.y, zIndex: 'var(--memolab-layer-menu, 90)', transformOrigin: 'top left' }}
    >
      {children}
    </div>,
    document.body
  );
}

export function PointMenuItem({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" role="menuitem" tabIndex={-1} className={cn('dropdown-option flex w-full items-center gap-2 rounded-field px-3 py-2 text-left text-ui-label outline-none hover:bg-base-300/70 focus:bg-base-300/70 disabled:opacity-40', className)} {...props} />;
}
