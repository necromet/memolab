import React, { useEffect, useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { motion, useReducedMotion } from 'framer-motion';
import './NoteComputeControls.css';

export const NOTE_MOTION_EASE = [0.23, 1, 0.32, 1] as const;

export function useNoteChartTheme() {
  const readTheme = () => document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  const [theme, setTheme] = useState<'light' | 'dark'>(readTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

export function NoteOptionPicker({ id, label, value, onValueChange, options, className, title }: {
  id?: string;
  title?: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string; icon?: React.ReactNode }>;
  className?: string;
}) {
  const current = options.find(option => option.value === value);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" id={id} title={title} aria-label={label} aria-description={current?.label} className={cn('note-compute-picker dropdown-trigger', className)}>
        <span>{current?.icon}{current?.label || value || 'Choose…'}</span>
        <ChevronDown size={14} data-dropdown-chevron />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" aria-label={label} className="notes-chart-options">
      <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
        {options.map(option => <DropdownMenuRadioItem key={option.value} value={option.value}>{option.icon}{option.label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function NoteSegment<T extends string>({ value, choices, onChange, label, tabs = false, idPrefix }: {
  value: T;
  choices: Array<{ value: T; label: string; text?: string; icon: React.ReactNode; testId?: string }>;
  onChange: (value: T) => void;
  label: string;
  tabs?: boolean;
  idPrefix?: string;
}) {
  const scope = useId();
  const reduced = useReducedMotion();
  return <div className="note-compute-segments" role={tabs ? 'tablist' : 'group'} aria-label={label}
    onKeyDown={event => {
      if (!tabs) return;
      const current = choices.findIndex(choice => choice.value === value);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
        : event.key === 'ArrowRight' ? (current + 1) % choices.length
        : event.key === 'ArrowLeft' ? (current + choices.length - 1) % choices.length : -1;
      if (next < 0) return;
      event.preventDefault();
      onChange(choices[next].value);
      event.currentTarget.querySelectorAll('button')[next]?.focus();
    }}>
    {choices.map(choice => {
      const active = value === choice.value;
      return <button key={choice.value} type="button" role={tabs ? 'tab' : undefined}
        id={tabs && idPrefix ? `${idPrefix}-${choice.value}` : undefined}
        aria-controls={tabs && idPrefix ? `${idPrefix}-panel` : undefined}
        aria-selected={tabs ? active : undefined} aria-pressed={tabs ? undefined : active}
        tabIndex={tabs && !active ? -1 : undefined}
        aria-label={choice.label} title={choice.label} data-testid={choice.testId}
        onClick={() => onChange(choice.value)}>
        {active && <motion.span className="note-compute-segment-fill" layoutId={reduced ? undefined : scope}
          initial={false} transition={{ duration: reduced ? 0 : 0.22, ease: NOTE_MOTION_EASE }} />}
        <span className="note-compute-segment-label">{choice.icon}{choice.text}</span>
      </button>;
    })}
  </div>;
}

export function NoteComputeProgress({ running, success }: { running: boolean; success: string }) {
  return running ? <span className="note-compute-progress" aria-hidden="true" />
    : success ? <span key={success} className="note-compute-progress note-compute-progress-success" aria-hidden="true" />
    : null;
}
