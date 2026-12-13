import type { ReactElement, ReactNode } from 'react';
export function NotePopover(props: { trigger: ReactElement; label: string; children: ReactNode; align?: 'start' | 'center' | 'end'; className?: string }): ReactNode;
export function NoteSelect(props: { label: string; value: string; onValueChange: (value: string) => void; options: { value: string; label: string; icon?: ReactNode }[]; id?: string; className?: string }): ReactNode;
export function NoteCopyButton(props: { text: string; label?: string; className?: string }): ReactNode;
