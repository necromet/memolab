import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';

// Encode every value so an explicit empty choice works alongside Radix's empty placeholder.
const encode = (value: string | number) => `value:${value}`;
const decode = (value: string) => value.slice('value:'.length);

type SelectFieldProps = Omit<ComponentPropsWithoutRef<typeof SelectTrigger>, 'value' | 'defaultValue' | 'onChange' | 'children'> & {
  value?: string | number;
  defaultValue?: string | number;
  onValueChange: (value: string) => void;
  children: ReactNode;
  placeholder?: string;
  name?: string;
  required?: boolean;
  align?: 'start' | 'center' | 'end';
  contentClassName?: string;
};

export const SelectField = forwardRef<HTMLButtonElement, SelectFieldProps>(({
  value,
  defaultValue,
  onValueChange,
  children,
  placeholder = 'Choose an option',
  name,
  required,
  disabled,
  className,
  density = 'compact',
  align,
  contentClassName,
  ...props
}, ref) => (
  <Select value={value === undefined ? undefined : encode(value)} defaultValue={defaultValue === undefined ? undefined : encode(defaultValue)} onValueChange={next => onValueChange(decode(next))} name={name} required={required} disabled={disabled}>
    <SelectTrigger ref={ref} density={density} data-value={value} className={className} {...props}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent align={align} className={contentClassName}>{children}</SelectContent>
  </Select>
));
SelectField.displayName = 'SelectField';

export function SelectOption({ value, children, disabled, ...props }: Omit<ComponentPropsWithoutRef<typeof SelectItem>, 'value'> & { value?: string | number }) {
  const resolved = value ?? (Array.isArray(children) ? children.join('') : String(children ?? ''));
  return <SelectItem value={encode(resolved)} data-value={resolved} disabled={disabled} {...props}>{children}</SelectItem>;
}

export function OptionPicker({ label, value, onValueChange, options, id, className }: {
  label: string; value: string; onValueChange: (value: string) => void;
  options: Array<{ value: string; label: string; icon?: ReactNode }>; id?: string; className?: string;
}) {
  return <SelectField id={id} aria-label={label} value={value} onValueChange={onValueChange} className={className}>{options.map(option => <SelectOption key={option.value} value={option.value}><span className="inline-flex items-center gap-2">{option.icon}{option.label}</span></SelectOption>)}</SelectField>;
}

export function MultiSelectField({
  value,
  onValueChange,
  options,
  className,
  placeholder = 'Choose resources',
  density = 'regular',
  ...props
}: Omit<ComponentPropsWithoutRef<'button'>, 'value' | 'onChange'> & {
  value: string[]; onValueChange: (values: string[]) => void;
  options: Array<{ value: string; label: string }>; placeholder?: string;
  density?: 'regular' | 'compact';
}) {
  const chosen = options.filter(option => value.includes(option.value));
  return <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className={cn(
    'dropdown-trigger select w-full min-w-0 justify-between gap-2 bg-none px-3 text-left text-base-content cursor-pointer',
    density === 'compact' ? 'select-sm' : 'select-md',
    className,
  )} {...props}><span className="min-w-0 flex-1 truncate">{chosen.length > 1 ? `${chosen.length} resources selected` : chosen[0]?.label || placeholder}</span><ChevronDown data-dropdown-chevron size={15} className="shrink-0 text-base-content/70" aria-hidden="true" /></button></DropdownMenuTrigger>
    <DropdownMenuContent align="start" collisionPadding={12} className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-[min(220px,calc(100vw-24px))] max-w-[calc(100vw-24px)] max-h-[min(22rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
      {options.length === 0 ? (
        <p className="px-3 py-2 text-ui-meta text-base-content/70">No options available</p>
      ) : (
        options.map(option => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={value.includes(option.value)}
            className="whitespace-normal [overflow-wrap:anywhere]"
            onCheckedChange={checked => onValueChange(checked ? [...value, option.value] : value.filter(item => item !== option.value))}
            onSelect={event => event.preventDefault()}
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))
      )}
      {value.length > 0 && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={event => {
              event.preventDefault();
              onValueChange([]);
            }}
            className="justify-center text-ui-meta text-base-content/70"
          >
            Clear selection ({value.length})
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  </DropdownMenu>;
}
