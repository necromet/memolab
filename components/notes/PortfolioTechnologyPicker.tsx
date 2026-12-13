import { useId, useRef, useState } from 'react';
import { Command, defaultFilter } from 'cmdk';
import { Plus, Search, X } from 'lucide-react';
import type { PortfolioMetadata } from '@memolab/config';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import { NOTE_CODE_LANGUAGES } from '@memolab/ui/note-code-data';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

type TechnologyFields = Pick<PortfolioMetadata, 'languages' | 'technologies'>;
type TechnologyField = keyof TechnologyFields;

const maxPerField = 30;
const customOption = '__custom_technology__';
const suggestions = [
  ...NOTE_CODE_LANGUAGES.filter(({ value }) => !['auto', 'plaintext'].includes(value))
    .map(({ value, label }) => ({ name: label, field: 'languages' as const, keywords: [value] })),
  ...['PHP', 'Ruby', 'Lua'].map(name => ({ name, field: 'languages' as const, keywords: [] })),
  ...[
    'React', 'Node.js', 'PostgreSQL', 'Flask', 'LangChain', 'LangGraph', 'Streamlit', 'Plotly',
    'PaddleOCR', 'Apache Superset', 'Langflow', 'Tableau', 'Tailwind CSS', 'Vite', 'Docker', 'Figma',
  ].map(name => ({ name, field: 'technologies' as const, keywords: [] })),
];
const nameKey = (name: string) => name.trim().toLowerCase();

export function PortfolioTechnologyPicker({ languages = [], technologies = [], disabled, dialogSurface, onChange }: TechnologyFields & {
  disabled: boolean;
  dialogSurface: HTMLDivElement | null;
  onChange: (updates: TechnologyFields) => void;
}) {
  const label = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = new Map<string, string>();
  for (const name of [...languages, ...technologies]) {
    const key = nameKey(name);
    if (key && !selected.has(key)) selected.set(key, name.trim());
  }

  const search = query.trim();
  const searchKey = nameKey(search);
  const available = suggestions.filter(option => !selected.has(nameKey(option.name)));
  const alreadyAdded = selected.has(searchKey);
  const canAddCustom = search && !alreadyAdded && !suggestions.some(option => nameKey(option.name) === searchKey);
  const values = { languages, technologies };
  const full = languages.length >= maxPerField && technologies.length >= maxPerField;

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) setQuery('');
  }

  function add(name: string, preferred: TechnologyField) {
    if (full || selected.has(nameKey(name))) return;
    const field = values[preferred].length < maxPerField ? preferred : preferred === 'languages' ? 'technologies' : 'languages';
    onChange({ [field]: [...values[field], name] });
    changeOpen(false);
  }

  return <div className="note-publish-field" role="group" aria-labelledby={label}>
    <div className="note-technology-heading">
      <span id={label}>Languages and technologies</span>
      <Popover open={open && !disabled} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button ref={trigger} type="button" variant="outline" size="sm" className="note-technology-add" disabled={disabled || full}>
            <Plus size={14} aria-hidden="true" />Add technology
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Technology picker" className="note-technology-picker" align="end"
          portalContainer={dialogSurface} collisionBoundary={dialogSurface ?? undefined}
          onOpenAutoFocus={event => {
            event.preventDefault();
            searchInput.current?.focus({ preventScroll: true });
          }}>
          <Command label="Search or add a technology" loop
            filter={(value, input, keywords) => value === customOption ? Number.EPSILON : defaultFilter(value, input, keywords)}>
            <div className="note-technology-search">
              <Search size={16} aria-hidden="true" />
              <Command.Input ref={searchInput} onValueChange={setQuery} maxLength={80} placeholder="Search or add a technology…" />
            </div>
            <Command.List label="Technology suggestions" className="note-technology-options">
              {available.map(option => <Command.Item key={option.name} value={option.name} keywords={option.keywords} onSelect={() => add(option.name, option.field)}>
                <TechnologyIcon name={option.name} size={16} /><span>{option.name}</span>
              </Command.Item>)}
              {canAddCustom && <Command.Item value={customOption} onSelect={() => add(search, 'technologies')}>
                <Plus size={16} aria-hidden="true" /><span>Add “{search}”</span>
              </Command.Item>}
              <Command.Empty className="note-technology-empty">
                {alreadyAdded ? 'Already added' : 'Type to add a technology.'}
              </Command.Empty>
            </Command.List>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
    {selected.size > 0 && <ul className="note-technology-badges" aria-label="Selected technologies">
      {[...selected].map(([key, name]) => <li key={key} className="note-technology-badge">
        <TechnologyIcon name={name} size={15} /><span>{name}</span>
        <button type="button" aria-label={`Remove ${name}`} disabled={disabled} onClick={() => {
          onChange({ languages: languages.filter(value => nameKey(value) !== key), technologies: technologies.filter(value => nameKey(value) !== key) });
          trigger.current?.focus({ preventScroll: true });
        }}><X size={13} aria-hidden="true" /></button>
      </li>)}
    </ul>}
    {full && <p className="note-publish-hint">Remove a badge to add another technology.</p>}
  </div>;
}
