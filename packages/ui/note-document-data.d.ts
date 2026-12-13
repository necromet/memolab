export interface TipTapNode { type: string; attrs?: Record<string, any>; content?: TipTapNode[]; marks?: Array<{ type: string; attrs?: Record<string, any> }>; text?: string }
export interface TipTapDocument { type: 'doc'; content: TipTapNode[] }
export function migrateBlocks(blocks: any[]): TipTapDocument;
export function isLegacyBlocks(data: unknown): data is any[];
export function isTipTapDocument(data: unknown): data is TipTapDocument;
export function normalizeProseSpaces(text: string): string;
export function normalizeNoteLinks(doc: TipTapDocument): TipTapDocument;
export function getNoteDocument(blocks: unknown): TipTapDocument;
export function noteHeadingFragment(path: string, blockId?: string): string;
export function noteWasmCellKey(node: TipTapNode | null | undefined, path: string): string;
export function getNoteDocumentInfo(blocks: unknown, includeBlockIds?: boolean): {
  wordCount: number;
  readingMinutes: number;
  outline: Array<{ id: string; title: string; level: 1 | 2 | 3; panelId?: string; blockId?: string }>;
};

export function noteCellSourceVersion(type: 'pythonCell' | 'sqlCell', attrs: Record<string, unknown>): string;
export function noteCellResultStatus(type: 'pythonCell' | 'sqlCell', attrs: Record<string, unknown>): string;
export const NOTE_TOGGLE_FALLBACK: 'Details';
export function isNoteToggleTitle(type?: string): boolean;
export function noteToggleParts<T extends { type?: string; text?: string; content?: T[] }>(node: T): {
  title?: T;
  label: string;
  bodyStart: number;
  body: T[];
};
