import { requestFontFamily } from '@memolab/ui/fonts';
import React, { useRef } from 'react';
import type { Editor } from '@tiptap/react';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, ChevronDown, Heading1, Heading2, Heading3, Pilcrow, RotateCcw, Type } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '../ui/dropdown-menu';
import { NOTE_FONT_OPTIONS, NOTE_FONT_SIZES } from './noteTypography';

function FormatMenu({
  editor,
  label,
  children,
  trigger,
  width = 224,
  onOpen,
}: {
  editor: Editor;
  onOpen?: () => void;
  label: string;
  children: (run: (apply: (chain: ReturnType<Editor['chain']>) => void) => void) => React.ReactNode;
  trigger: React.ReactNode;
  width?: number;
}) {
  const applied = useRef(false);
  const savedSelection = useRef<{ from: number; to: number } | null>(null);
  return <DropdownMenu
    modal={false}
    onOpenChange={open => {
      if (open) {
        applied.current = false;
        const { from, to } = editor.state.selection;
        savedSelection.current = { from, to };
        onOpen?.();
      }
    }}
  >
    <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
    <DropdownMenuContent aria-label={label} data-notes-format-menu="" align="start" collisionPadding={12} sideOffset={6}
      className="notes-format-menu" style={{ width }} onCloseAutoFocus={event => { if (applied.current) event.preventDefault(); }}>
      {children(apply => {
        applied.current = true;
        const chain = editor.chain().focus();
        const saved = savedSelection.current;
        if (saved && saved.to > saved.from && saved.to <= editor.state.doc.content.size) {
          chain.setTextSelection(saved);
        }
        apply(chain);
        chain.run();
      })}
    </DropdownMenuContent>
  </DropdownMenu>;
}

const triggerClass = 'ui-action notes-format-trigger flex items-center gap-1 px-1.5 h-7 rounded-lg text-ui-label font-medium cursor-pointer max-w-[96px]';

export function NoteHeadingMenu({ editor }: { editor: Editor }) {
  const level = [1, 2, 3].find(value => editor.isActive('heading', { level: value })) || 0;
  const icons = [Pilcrow, Heading1, Heading2, Heading3];
  return <FormatMenu editor={editor} label="Text style" width={176} trigger={<button type="button" title="Text style" aria-label="Text style" className={triggerClass} data-active={Boolean(level)}>{level ? `H${level}` : 'P'}<ChevronDown data-dropdown-chevron size={12} /></button>}>
    {run => icons.map((Icon, value) => <DropdownMenuItem key={value} className="notes-format-item" data-active={value === level}
      onSelect={() => run(chain => value ? chain.setHeading({ level: value as 1 | 2 | 3 }) : chain.setParagraph())}>
      <Icon aria-hidden="true" /><span>{value ? `Heading ${value}` : 'Paragraph'}</span>
    </DropdownMenuItem>)}
  </FormatMenu>;
}

export function NoteFontFamilyMenu({ editor }: { editor: Editor }) {
  const family = editor.getAttributes('textStyle').fontFamily as string | undefined;
  const label = NOTE_FONT_OPTIONS.find(font => font.css && font.css === family)?.label || (family ? 'Custom' : 'Font');
  return <FormatMenu editor={editor} label="Font family" onOpen={() => NOTE_FONT_OPTIONS.forEach(font => requestFontFamily(font.css))} trigger={<button type="button" title="Font family" aria-label="Font family" className={triggerClass} data-active={Boolean(family)}><Type size={12} className="shrink-0" /><span className="truncate">{label}</span><ChevronDown data-dropdown-chevron size={12} className="shrink-0" /></button>}>
    {run => ['Sans', 'Serif', 'Mono'].map((group, index) => <React.Fragment key={group}>
      {index > 0 && <DropdownMenuSeparator />}
      <DropdownMenuLabel>{group}</DropdownMenuLabel>
      {NOTE_FONT_OPTIONS.filter(font => font.group === group).map(font => <DropdownMenuItem key={font.id} className="notes-format-item" style={{ fontFamily: font.css || undefined }} data-active={font.css ? font.css === family : !family}
        onSelect={() => run(chain => font.css ? chain.setFontFamily(font.css) : chain.unsetFontFamily())}>{font.label}</DropdownMenuItem>)}
    </React.Fragment>)}
  </FormatMenu>;
}

export function NoteFontSizeMenu({ editor }: { editor: Editor }) {
  const size = editor.getAttributes('textStyle').fontSize as string | undefined;
  const label = NOTE_FONT_SIZES.find(font => font.px === size)?.label || size || 'Size';
  return <FormatMenu editor={editor} label="Font size" width={160} trigger={<button type="button" title="Font size" aria-label="Font size" className={triggerClass} data-active={Boolean(size)}><span className="truncate">{label}</span><ChevronDown data-dropdown-chevron size={12} /></button>}>
    {run => <>
      {NOTE_FONT_SIZES.map(font => <DropdownMenuItem key={font.id} className="notes-format-item justify-between" data-active={font.px === size}
        onSelect={() => run(chain => chain.setFontSize(font.px))}><span>{font.label}</span><span aria-hidden="true" style={{ fontSize: font.px, lineHeight: 1 }}>Aa</span></DropdownMenuItem>)}
      <DropdownMenuSeparator />
      <DropdownMenuItem className="notes-format-item justify-between" onSelect={() => run(chain => chain.unsetFontSize())}>
        <span>Reset size</span><RotateCcw aria-hidden="true" />
      </DropdownMenuItem>
    </>}
  </FormatMenu>;
}

const ALIGNMENTS = [
  { value: 'left', label: 'Align left', Icon: AlignLeft },
  { value: 'center', label: 'Align center', Icon: AlignCenter },
  { value: 'right', label: 'Align right', Icon: AlignRight },
  { value: 'justify', label: 'Justify', Icon: AlignJustify },
] as const;

export function NoteAlignmentMenu({ editor }: { editor: Editor }) {
  const alignment = ALIGNMENTS.find(option => editor.isActive({ textAlign: option.value })) ?? ALIGNMENTS[0];
  const Icon = alignment.Icon;
  return <FormatMenu editor={editor} label="Text alignment" width={176} trigger={<button type="button" title="Text alignment" aria-label="Text alignment" className={triggerClass}>
    <Icon size={14} /><ChevronDown data-dropdown-chevron size={12} />
  </button>}>
    {run => ALIGNMENTS.map(({ value, label, Icon }) => <DropdownMenuItem key={value} className="notes-format-item" data-active={value === alignment.value}
      onSelect={() => run(chain => chain.setTextAlign(value))}><Icon size={14} />{label}</DropdownMenuItem>)}
  </FormatMenu>;
}
