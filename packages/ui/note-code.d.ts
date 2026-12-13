import type { ReactNode, ForwardRefExoticComponent, RefAttributes, TextareaHTMLAttributes } from 'react';
export function HighlightedCode(props: { code: string; language?: string | null; className?: string }): ReactNode;
export function NoteCodeBlock(props: { code: string; language?: string | null }): ReactNode;
export function NoteCodeToolbar(props: { code: string; language?: string | null; wrap: boolean; onWrapChange: (value: boolean) => void; collapsed?: boolean; onToggleCollapse?: () => void; onLanguageChange?: (language: string) => void }): ReactNode;
export const HighlightedCodeInput: ForwardRefExoticComponent<Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & { value: string; language: string; minHeight?: number } & RefAttributes<HTMLTextAreaElement>>;
