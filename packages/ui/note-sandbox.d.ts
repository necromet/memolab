import type { ReactNode } from 'react';
import type { TipTapDocument } from './note-document-data.js';

export interface CanonicalSqlCellSpec {
  readonly kind: 'sql';
  readonly sql: string;
  readonly registerAs: string;
}

export interface CanonicalPythonCellSpec {
  readonly kind: 'python';
  readonly code: string;
}

export type CanonicalWasmCellSpec = CanonicalSqlCellSpec | CanonicalPythonCellSpec;

export interface PublishedDataset {
  url: string;
  format: 'csv' | 'tsv' | 'parquet';
  byteSize: number;
}

export interface NotePublishedSandboxContextValue {
  status: 'booting' | 'ready' | 'error';
  errorMessage: string;
  retrySandbox: () => void;
  getCanonicalCell: (cellKey: string) => CanonicalWasmCellSpec | null;
  runPublishedSql: (cellKey: string, filterParams?: Record<string, any> | null, customSql?: string) => Promise<any>;
  getSqlOverride: (cellKey: string) => Record<string, unknown> | undefined;
  runPublishedPython: (cellKey: string, customCode?: string) => Promise<any>;
  interruptPublishedPython: () => Promise<void>;
  resetPublishedCell: (cellKey: string) => void;
}

export function useNotePublishedSandbox(): NotePublishedSandboxContextValue | null;
export function documentHasWasmCells(doc: unknown): boolean;
export function getPublishedDataset(attrs: Record<string, unknown>): PublishedDataset | null;
export function publishedDatasetCellKey(node: unknown, path: string): string;
export function extractCanonicalWasmCells(doc: unknown): Readonly<Record<string, CanonicalWasmCellSpec>>;
export function extractSeedTablesFromDocument(doc: unknown): Array<
  { name: string; source: 'dataset' | 'sql'; columns: string[]; rows: any[][] } |
  { name: string; source: 'dataset'; publication: PublishedDataset }
>;
export function NotePublishedSandboxProvider(props: {
  document: TipTapDocument;
  theme?: 'light' | 'dark';
  children: (effectiveDocument: TipTapDocument) => ReactNode;
}): ReactNode;
