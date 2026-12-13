import type { ReactNode } from 'react';

export interface NoteQuerySnapshot {
  queryName: string;
  blockId: string | null;
  sourceKind: string;
  columns: string[];
  rows: any[][];
  rowCount: number;
  executionTime: number | null;
  refreshedAt: string | null;
  viewRevision: number | null;
  projectName: string | null;
  viewName: string | null;
  connectionName: string | null;
  run: { source: string; diagnostic?: string; truncated?: boolean } | null;
}

export interface NoteDatasetTableSnapshot {
  tableName: string;
  blockId: string | null;
  fileName: string;
  columns: string[];
  rows: any[][];
  rowCount: number;
}

export interface NoteFilterState {
  filterName: string;
  label: string;
  column: string;
  sourceQueryName: string;
  controlType: 'dropdown' | 'button-group' | 'date-range' | 'slider';
  multiSelect: boolean;
  value: any;
}

export interface NoteBiContextValue {
  namedQueries: Map<string, NoteQuerySnapshot>;
  datasetTables: Map<string, NoteDatasetTableSnapshot>;
  allDatasets: NoteQuerySnapshot[];
  filters: Record<string, NoteFilterState>;
  getFilterOptions: (
    sourceQueryName: string,
    column: string,
    cachedOptions?: string[],
    currentValue?: unknown,
  ) => string[];
  setFilterValue: (filterName: string, nextValue: any) => void;
  resetFilter: (filterName: string) => void;
  resetAllFilters: () => void;
  applyFiltersToRows: (
    columns: string[],
    rows: any[][],
    options?: { queryName?: string; filterColumns?: string[]; datasetTableNames?: Set<string> },
  ) => { rows: any[][]; activeFilterCount: number; totalRows: number };
}

export function normalizeQueryName(value: unknown): string;
export function extractNoteQueries(doc: unknown): {
  namedQueries: Map<string, NoteQuerySnapshot>;
  datasetTables: Map<string, NoteDatasetTableSnapshot>;
  allDatasets: NoteQuerySnapshot[];
  filterDefinitions: Array<Record<string, any>>;
};
export function getFilterDistinctValues(
  datasets: NoteQuerySnapshot[],
  sourceQueryName: string,
  column: string,
  datasetTables?: Map<string, NoteDatasetTableSnapshot>,
): string[];
export function getFilterColumnBounds(
  datasets: NoteQuerySnapshot[],
  sourceQueryName: string,
  column: string,
  kind?: 'slider' | 'date-range',
): { min: number | string | null; max: number | string | null };
export function isFilterValueActive(controlType: string, value: unknown): boolean;
export function buildNoteSqlFilterParams(filters: Record<string, { value?: unknown } | undefined> | null | undefined): Record<string, any>;
export function filterDatasetRows(
  columns: string[],
  rows: any[][],
  activeFilters: Record<string, NoteFilterState>,
  options?: { queryName?: string; filterColumns?: string[]; datasetTableNames?: Set<string> },
): { rows: any[][]; activeFilterCount: number; totalRows: number };
export function NoteBiProvider(props: { document: unknown; urlSync?: boolean; children?: ReactNode }): ReactNode;
export const NoteFilterProvider: typeof NoteBiProvider;
export function useNoteBiContext(): NoteBiContextValue;
export const useNoteFilterContext: typeof useNoteBiContext;
