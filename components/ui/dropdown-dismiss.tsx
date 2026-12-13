import * as React from 'react';

type OpenProps = { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; children?: React.ReactNode };
const DropdownDismissContext = React.createContext<{ open: boolean; close: () => void } | null>(null);

export function withDropdownDismiss<Props extends OpenProps>(Root: React.ComponentType<Props>) {
  function DropdownRoot({ open: controlledOpen, defaultOpen, onOpenChange, ...props }: Props) {
    const [internalOpen, setInternalOpen] = React.useState(defaultOpen ?? false);
    const open = controlledOpen ?? internalOpen;
    const changeOpen = React.useCallback((next: boolean) => { setInternalOpen(next); onOpenChange?.(next); }, [onOpenChange]);
    const value = React.useMemo(() => ({ open, close: () => changeOpen(false) }), [open, changeOpen]);
    return <DropdownDismissContext.Provider value={value}><Root {...props as Props} open={open} onOpenChange={changeOpen} /></DropdownDismissContext.Provider>;
  }
  DropdownRoot.displayName = Root.displayName || 'DropdownRoot';
  return DropdownRoot;
}

export function useDropdownEscape(ref: React.ForwardedRef<HTMLDivElement>, onEscapeKeyDown?: (event: KeyboardEvent) => void) {
  const dropdown = React.useContext(DropdownDismissContext);
  const element = React.useRef<HTMLDivElement | null>(null);
  const onEscape = React.useRef(onEscapeKeyDown);
  onEscape.current = onEscapeKeyDown;
  React.useEffect(() => {
    if (!dropdown?.open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const surfaces = document.querySelectorAll('.dropdown-surface[data-state="open"]');
      // A modal parent's focus trap may briefly retain focus as its nested portal opens.
      if (surfaces[surfaces.length - 1] !== element.current) return;
      // Capture before separate Radix dismissal stacks can also close the parent dialog.
      event.stopImmediatePropagation();
      onEscape.current?.(event);
      if (!event.defaultPrevented) dropdown.close();
      event.preventDefault();
    };
    window.addEventListener('keydown', escape, { capture: true });
    return () => window.removeEventListener('keydown', escape, { capture: true });
  }, [dropdown]);
  return React.useCallback((node: HTMLDivElement | null) => {
    element.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
}
