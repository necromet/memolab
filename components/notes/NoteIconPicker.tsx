import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { NOTE_ICONS, NoteIcon, resolveNoteIconName } from './noteIcons';
import { cn } from '@/lib/utils';

interface NoteIconPickerProps {
  value: string | null | undefined;
  onChange: (iconName: string) => void;
  color?: string | null;
  onColorChange?: (color: string | null) => void | Promise<void>;
  size?: number;
  /** Render as a compact trigger (sidebar) vs large (page header) */
  variant?: 'page' | 'compact';
  title?: string;
  disabled?: boolean;
}

export const NoteIconPicker: React.FC<NoteIconPickerProps> = ({
  value,
  onChange,
  color,
  onColorChange,
  size = 32,
  variant = 'page',
  title = 'Change icon',
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [customColor, setCustomColor] = useState(color || '#ff6467');
  const [savingColor, setSavingColor] = useState(false);
  const [colorError, setColorError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const iconName = resolveNoteIconName(value);
  useEffect(() => { setCustomColor(color || '#ff6467'); }, [color]);
  const saveColor = async (nextColor: string | null) => {
    if (savingColor) return;
    setSavingColor(true);
    setColorError(null);
    try { await onColorChange?.(nextColor); }
    catch (error) { setColorError(error instanceof Error ? error.message : 'Could not save icon color. Try again.'); }
    finally { setSavingColor(false); }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NOTE_ICONS;
    return NOTE_ICONS.filter(
      (def) =>
        def.name.toLowerCase().includes(q) ||
        def.label.toLowerCase().includes(q)
    );
  }, [query]);

  const isPage = variant === 'page';

  return (
    <Popover open={open && !disabled} onOpenChange={next => { setOpen(next); if (next) setQuery(''); }}>
      <PopoverTrigger asChild>
      <button
        type="button"
        disabled={disabled}
        title={title}
        aria-label={title}
        className={cn(
          isPage
            ? 'cursor-pointer enabled:hover:opacity-85 motion-safe:transition-[opacity,scale] duration-150 motion-safe:enabled:hover:scale-105 rounded-box flex items-center justify-center disabled:cursor-default bg-primary/10 text-primary'
            : 'w-5 h-5 flex items-center justify-center cursor-pointer rounded-field shrink-0 text-base-content/70',
        )}
        style={{
          width: isPage ? size + 16 : undefined,
          height: isPage ? size + 16 : undefined,
          color: color || undefined,
        }}
      >
        <NoteIcon icon={iconName} size={size} />
      </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Choose memo icon" align="start" sideOffset={8} collisionPadding={12} onOpenAutoFocus={event => { event.preventDefault(); searchRef.current?.focus(); }}
          className="notes-icon-menu w-[300px] p-0 overflow-hidden"
        >
          <div className="flex items-center gap-2 px-3 py-2 border-b border-base-300">
            <Search size={13} className="text-base-content/65 shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search icons..."
              aria-label="Search icons"
              className="flex-1 min-w-0 bg-transparent border-none outline-none text-xs text-base-content placeholder:text-base-content/70"
            />
            <button
              type="button"
              aria-label="Close icon picker"
              onClick={() => setOpen(false)}
              className="ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 text-base-content/70"
            >
              <X size={12} />
            </button>
          </div>

          {onColorChange && <fieldset disabled={savingColor} className="px-3 py-2 border-b border-base-300 space-y-2">
            <legend className="sr-only">Icon color</legend>
            <div className="text-xs text-base-content/70">Icon color</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-label="Default icon color"
                aria-pressed={!color}
                onClick={() => void saveColor(null)}
                className={cn(
                  'w-6 h-6 rounded-full border cursor-pointer text-ui-label text-primary',
                  !color ? 'border-base-content' : 'border-base-300',
                )}
              >
                ↺
              </button>
              {[
                ['Red', '#ef4444'], ['Orange', '#f97316'], ['Yellow', '#eab308'], ['Green', '#22c55e'],
                ['Blue', '#3b82f6'], ['Purple', '#a855f7'], ['Pink', '#ec4899'], ['Gray', '#6b7280'],
              ].map(([label, hex]) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`${label} icon color`}
                  aria-pressed={color === hex}
                  onClick={() => void saveColor(hex)}
                  className={cn(
                    'w-6 h-6 rounded-full border-2 cursor-pointer',
                    color === hex ? 'border-base-content' : 'border-transparent',
                  )}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <div className="flex items-center gap-2 text-xs text-base-content/70">
              <label className="flex items-center gap-2">
                Custom color
                <input
                  aria-label="Custom icon color"
                  type="color"
                  value={customColor}
                  onChange={event => setCustomColor(event.target.value)}
                  className="w-8 h-7 bg-transparent cursor-pointer"
                />
              </label>
              <button
                type="button"
                onClick={() => void saveColor(customColor)}
                className="btn btn-ghost btn-xs ml-auto"
              >
                {savingColor ? 'Saving…' : 'Apply color'}
              </button>
            </div>
            {colorError && <p role="alert" className="text-xs text-error">{colorError}</p>}
          </fieldset>}

          <div className="p-2 grid grid-cols-8 gap-1 max-h-56 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="col-span-8 px-2 py-3 text-xs text-base-content/70">
                No icons match
              </div>
            ) : (
              filtered.map((def) => {
                const active = def.name === iconName;
                return (
                  <button
                    key={def.name}
                    type="button"
                    disabled={savingColor}
                    title={def.label}
                    onClick={() => {
                      onChange(def.name);
                      setOpen(false);
                    }}
                    aria-label={def.label}
                    aria-pressed={active}
                    className={cn(
                      'btn btn-xs h-8 w-full rounded-field flex items-center justify-center px-0',
                      active ? 'btn-soft btn-primary' : 'btn-ghost text-base-content/70',
                    )}
                  >
                    <def.Icon size={15} />
                  </button>
                );
              })
            )}
          </div>

          <div className="px-3 py-1.5 text-ui-meta border-t border-base-300 flex items-center justify-between text-base-content/65">
            <span>{filtered.length} icons</span>
            <span>Lucide pack</span>
          </div>
      </PopoverContent>
    </Popover>
  );
};
