export interface NoteFormatPresetOption {
  group: string;
  value: string;
  label: string;
}

export interface NoteFormatOptions {
  fallback?: string;
  range?: { min?: number | null; max?: number | null };
  decimalSeparator?: '.' | ',';
}

export const DATE_FORMAT_PRESETS: Set<string>;
export const NOTE_FORMAT_PRESETS: NoteFormatPresetOption[];

export function toNumericValue(value: unknown): number | null;
export function parseNoteDate(value: unknown): Date | null;
export function formatNoteValue(value: unknown, formatCode?: string | null, options?: NoteFormatOptions): string;
export const formatValue: typeof formatNoteValue;
export function formatDeltaValue(value: unknown, formatCode?: string | null, options?: NoteFormatOptions): string;
export function inferColumnFormat(columnName: string, sampleValues?: unknown[]): string;
