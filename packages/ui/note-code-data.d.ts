import { createLowlight } from 'lowlight';
export const noteLowlight: ReturnType<typeof createLowlight>;
export const NOTE_CODE_LANGUAGES: Array<{ value: string; label: string }>;
export function normalizeCodeLanguage(language?: string | null): string;
export function highlightNoteCode(code: string, language?: string | null): { language: string; label: string; tree: any };
