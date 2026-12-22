import React, { useRef, useState } from 'react';
import { Folder, Hash, Plus, X } from 'lucide-react';
import { PORTFOLIO_CATEGORIES, type PortfolioCategory } from '@memolab/config';
import { cn } from '../../lib/utils';

const MAX_TAGS = 30;
const MAX_TAG_LENGTH = 80;

export interface MemoTaxonomyBarProps {
  category?: PortfolioCategory;
  tags?: string[];
  disabled?: boolean;
  onChange: (next: { category?: PortfolioCategory; tags: string[] }) => void;
  className?: string;
}

export function normalizeTagInput(raw: string): string {
  return raw.replace(/^#+/, '').trim().slice(0, MAX_TAG_LENGTH);
}

export const MemoTaxonomyBar: React.FC<MemoTaxonomyBarProps> = ({
  category,
  tags = [],
  disabled = false,
  onChange,
  className,
}) => {
  const [addingTag, setAddingTag] = useState(false);
  const [draftTag, setDraftTag] = useState('');
  const [isComposing, setIsComposing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const commitTags = (raw: string) => {
    const pieces = raw
      .split(',')
      .map(normalizeTagInput)
      .filter(Boolean);
    if (pieces.length === 0) return;

    const existingLower = new Set(tags.map((t) => t.toLowerCase()));
    const next = [...tags];
    for (const piece of pieces) {
      if (next.length >= MAX_TAGS) break;
      if (!existingLower.has(piece.toLowerCase())) {
        existingLower.add(piece.toLowerCase());
        next.push(piece);
      }
    }
    if (next.length !== tags.length) {
      onChange({ category, tags: next });
    }
  };

  const removeTag = (tagToRemove: string, restoreFocus = false) => {
    const next = tags.filter((t) => t !== tagToRemove);
    onChange({ category, tags: next });
    if (restoreFocus) {
      requestAnimationFrame(() => {
        if (addingTag) inputRef.current?.focus();
        else addButtonRef.current?.focus();
      });
    }
  };

  const handleCategoryChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = (event.target.value || undefined) as PortfolioCategory | undefined;
    onChange({ category: value, tags });
  };

  const finishAdding = (restoreAddFocus = false) => {
    if (draftTag.trim()) {
      commitTags(draftTag);
    }
    setDraftTag('');
    setAddingTag(false);
    if (restoreAddFocus) {
      requestAnimationFrame(() => addButtonRef.current?.focus());
    }
  };

  return (
    <div
      className={cn('flex flex-wrap items-center gap-2 mt-2.5', className)}
      aria-label="Memo category and tags"
    >
      <label className="relative inline-flex items-center">
        <span className="sr-only">Memo category</span>
        <Folder
          size={13}
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-2.5 z-10',
            category ? 'text-primary' : 'text-base-content/50',
          )}
        />
        <select
          aria-label="Memo category"
          disabled={disabled}
          value={category || ''}
          onChange={handleCategoryChange}
          className={cn(
            'select select-xs min-h-9 sm:min-h-8 h-auto py-1 pl-7 pr-7 rounded-field text-xs leading-snug font-medium border bg-base-200/70 transition-colors cursor-pointer',
            category
              ? 'border-primary/35 text-base-content bg-primary/8'
              : 'border-base-300 text-base-content/75 hover:text-base-content',
          )}
        >
          <option value="">Add category…</option>
          {Object.entries(PORTFOLIO_CATEGORIES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>

      {tags.map((tag) => (
        <span
          key={tag}
          className="badge badge-sm min-h-8 sm:min-h-7 h-auto py-0.5 pl-2.5 pr-1 gap-1 bg-base-200/80 border border-base-300 text-base-content/85 font-normal leading-snug"
        >
          <Hash size={11} aria-hidden="true" className="text-base-content/50 shrink-0" />
          <span className="max-w-[18ch] truncate">{tag}</span>
          {!disabled && (
            <button
              type="button"
              onClick={() => removeTag(tag, true)}
              aria-label={`Remove tag ${tag}`}
              className="inline-flex items-center justify-center min-w-6 min-h-6 rounded-full text-base-content/60 hover:text-base-content hover:bg-base-300/80 focus-visible:outline-2 focus-visible:outline-primary transition-colors cursor-pointer"
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}

      {!disabled && tags.length < MAX_TAGS && (
        addingTag ? (
          <input
            ref={inputRef}
            type="text"
            autoFocus
            aria-label="New tag name"
            placeholder="Tag name…"
            maxLength={MAX_TAG_LENGTH}
            value={draftTag}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            onChange={(event) => {
              const value = event.target.value;
              if (!isComposing && value.includes(',')) {
                commitTags(value);
                setDraftTag('');
              } else {
                setDraftTag(value);
              }
            }}
            onBlur={() => finishAdding(false)}
            onKeyDown={(event) => {
              if (isComposing || event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                if (draftTag.trim()) {
                  commitTags(draftTag);
                  setDraftTag('');
                } else {
                  finishAdding(true);
                }
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setDraftTag('');
                setAddingTag(false);
                requestAnimationFrame(() => addButtonRef.current?.focus());
              } else if (event.key === 'Backspace' && !draftTag && tags.length > 0) {
                removeTag(tags[tags.length - 1], false);
              }
            }}
            className="input input-xs min-h-9 sm:min-h-8 h-auto py-1 w-32 sm:w-36 px-2.5 text-xs leading-snug bg-base-100 border-primary/50"
          />
        ) : (
          <button
            ref={addButtonRef}
            type="button"
            onClick={() => {
              setAddingTag(true);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
            className="btn btn-ghost btn-xs min-h-9 sm:min-h-8 h-auto py-1 px-2.5 gap-1 rounded-field border border-dashed border-base-300 text-xs font-normal text-base-content/70 hover:text-base-content hover:border-base-content/30"
          >
            <Plus size={12} aria-hidden="true" />
            <span>Add tag</span>
          </button>
        )
      )}
    </div>
  );
};
