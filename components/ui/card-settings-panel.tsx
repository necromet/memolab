import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { IconButton } from './button';
import './card-settings-panel.css';

interface CardSettingsPanelProps {
  id: string;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}

export function CardSettingsPanel({ id, title, open, onOpenChange, triggerRef, children }: CardSettingsPanelProps) {
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!surface || !viewport) return;

    let previousHeight = viewport.height;
    const updateViewport = () => {
      const resized = previousHeight !== viewport.height;
      previousHeight = viewport.height;
      const bottom = document.documentElement.clientHeight - viewport.offsetTop - viewport.height;
      surface.style.setProperty('--settings-viewport-bottom', `${Math.max(0, bottom)}px`);
      surface.style.setProperty('--settings-viewport-height', `${viewport.height}px`);

      const body = bodyRef.current;
      const focused = document.activeElement;
      if (resized && body && focused && body.contains(focused)) {
        // Keep the active field visible by scrolling only the form when the keyboard resizes the sheet.
        const field = focused.getBoundingClientRect();
        const area = body.getBoundingClientRect();
        if (field.bottom > area.bottom) body.scrollTop += field.bottom - area.bottom;
        else if (field.top < area.top) body.scrollTop -= area.top - field.top;
      }
    };

    updateViewport();
    viewport.addEventListener('resize', updateViewport);
    viewport.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      viewport.removeEventListener('resize', updateViewport);
      viewport.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [surface]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <Dialog.Portal>
        <Dialog.Content
          id={id}
          ref={setSurface}
          className="card-settings-panel rounded-box border border-base-300 bg-base-100 text-base-content shadow-xl outline-none"
          aria-describedby={undefined}
          inert={!open}
          onOpenAutoFocus={event => {
            event.preventDefault();
            closeRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (document.activeElement === document.body) triggerRef.current?.focus({ preventScroll: true });
          }}
          onInteractOutside={event => {
            if (triggerRef.current?.contains(event.target as Node)) event.preventDefault();
          }}
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-base-300 px-4 py-2">
            <Dialog.Title className="min-w-0 text-sm font-semibold wrap-anywhere">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton ref={closeRef} type="button" aria-label={`Close ${title}`} className="card-settings-close shrink-0">
                <X aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
          </header>
          <div ref={bodyRef} className="card-settings-body min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
