import type { ReactNode, ImgHTMLAttributes, CSSProperties } from 'react';
import type { TipTapNode } from './note-document-data.js';
export function safeNoteUrl(value: unknown, image?: boolean): string | undefined;
export function NoteImage(props: ImgHTMLAttributes<HTMLImageElement>): ReactNode;
export function NoteVideo(props: { src: string; poster?: string; caption?: string }): ReactNode;
export function NoteInlineContent(props: { content?: TipTapNode[]; ignoreInlineFontFamily?: boolean; interactive?: boolean }): ReactNode;
export function NoteExpandableCard(props: { title?: ReactNode; children?: ReactNode; defaultOpen: boolean; blockId?: string }): ReactNode;
export function NoteDocument(props: { blocks: unknown; theme?: 'light' | 'dark'; className?: string; style?: CSSProperties; artifactAdapter?: { artifact?: (attrs: any) => ReactNode; dashboard?: (attrs: any) => ReactNode; datasetSource?: Readonly<{ filename: string; url: string }> | null }; ignoreInlineFontFamily?: boolean }): ReactNode;
