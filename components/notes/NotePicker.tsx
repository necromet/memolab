import React, { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { FileText, Search, CornerDownLeft } from 'lucide-react';
import { NoteIcon } from './noteIcons';
import { cn } from '@/lib/utils';

export interface NotePickerItem {
  id: string;
  title: string;
  icon: string;
  iconColor?: string | null;
}

interface NotePickerProps {
  items: NotePickerItem[];
  onSelect: (item: NotePickerItem) => void;
  onCancel?: () => void;
  emptyMessage?: string;
  placeholder?: string;
  /** Controlled query (optional). When set, component is controlled. */
  query?: string;
  onQueryChange?: (q: string) => void;
  /** Show search input inside the panel. Default true. */
  showSearch?: boolean;
  className?: string;
  /** When embedded in another panel, skip popover chrome. */
  bare?: boolean;
}

export const NotePicker = forwardRef<
  { onKeyDown: (props: { event: KeyboardEvent }) => boolean },
  NotePickerProps
>((
  {
    items,
    onSelect,
    onCancel,
    emptyMessage = 'No pages found',
    placeholder = 'Search pages...',
    query: controlledQuery,
    onQueryChange,
    showSearch = true,
    className,
    bare = false,
  },
  ref
) => {
  const [internalQuery, setInternalQuery] = useState('');
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
  const setQuery = useCallback(
    (q: string) => {
      if (controlledQuery === undefined) setInternalQuery(q);
      onQueryChange?.(q);
    },
    [controlledQuery, onQueryChange]
  );

  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = query.trim()
    ? items.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()))
    : items;

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, items]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  useEffect(() => {
    if (showSearch) inputRef.current?.focus();
  }, [showSearch]);

  const selectItem = useCallback(
    (index: number) => {
      const item = filtered[index];
      if (item) onSelect(item);
    },
    [filtered, onSelect]
  );

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((prev) => Math.min(prev + 1, Math.max(filtered.length - 1, 0)));
        return true;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
        return true;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        selectItem(selectedIndex);
        return true;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel?.();
        return true;
      }
      return false;
    },
  }));

  return (
    <div
      className={cn(
        bare
          ? 'note-picker-embed'
          : 'tiptap-popover note-picker rounded-box border border-base-300 bg-base-100 text-base-content shadow-xl',
        'overflow-hidden p-0',
        className,
      )}
      style={{ minWidth: bare ? undefined : 280 }}
    >
      {showSearch && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-base-300">
          <Search size={14} className="text-base-content/65 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="flex-1 bg-transparent border-none outline-none text-sm text-base-content placeholder:text-base-content/70"
          />
          <kbd className="kbd kbd-xs">esc</kbd>
        </div>
      )}

      <div className="max-h-64 overflow-y-auto p-1.5">
        {filtered.length === 0 ? (
          <div className="px-2.5 py-3 text-sm text-base-content/70">
            {emptyMessage}
          </div>
        ) : (
          filtered.map((item, idx) => (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              onClick={() => selectItem(idx)}
              onMouseEnter={() => setSelectedIndex(idx)}
              className={cn(
                'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-field text-left transition-colors cursor-pointer',
                idx === selectedIndex ? 'bg-primary/12 text-base-content' : 'hover:bg-base-200 text-base-content/85',
              )}
            >
              <div
                className={cn(
                  'w-7 h-7 rounded-field flex items-center justify-center shrink-0',
                  idx === selectedIndex ? 'bg-primary/20 text-primary' : 'bg-base-200 text-base-content/70',
                )}
              >
                <NoteIcon icon={item.icon} size={14} style={item.iconColor ? { color: item.iconColor } : undefined} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm truncate text-base-content">
                  {item.title || 'Untitled'}
                </div>
              </div>
              {idx === selectedIndex && (
                <CornerDownLeft size={12} className="text-base-content/65 shrink-0" />
              )}
            </button>
          ))
        )}
      </div>

      <div className="flex items-center gap-3 px-3 py-1.5 text-ui-meta border-t border-base-300 text-base-content/65">
        <span className="flex items-center gap-1">
          <FileText size={10} /> Link to page
        </span>
        <span>↑↓ navigate</span>
        <span>↵ select</span>
      </div>
    </div>
  );
});

NotePicker.displayName = 'NotePicker';
