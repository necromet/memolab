import type { CSSProperties, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
export interface NoteIconDef { name: string; label: string; Icon: LucideIcon }
export const NOTE_ICONS: NoteIconDef[];
export const DEFAULT_NOTE_ICON: string;
export const DEFAULT_CALLOUT_ICON: string;
export function isLegacyEmojiIcon(icon: string | null | undefined): boolean;
export function resolveNoteIconName(icon: string | null | undefined): string;
export function getNoteIconDef(icon: string | null | undefined): NoteIconDef;
export function getNoteIconComponent(icon: string | null | undefined): LucideIcon;
export function NoteIcon(props: { icon: string | null | undefined; size?: number; className?: string; style?: CSSProperties }): ReactNode;
