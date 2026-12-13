import type { ReactNode } from 'react';
import type { NoteChartDisplayConfig } from './note-chart';

export function downloadBlob(blob: Blob, filename: string): void;
export function downloadResultAsCsv(fileName: string, columns: string[], rows: unknown[][]): void;
export function downloadResultAsJson(fileName: string, columns: string[], rows: unknown[][]): void;

export interface NoteKpiConfig {
  title?: string;
  subtitle?: string;
  valueColumn?: string;
  valueFormat?: string;
  valueAggregation?: 'first' | 'last' | 'sum' | 'avg' | 'min' | 'max' | 'count';
  comparisonColumn?: string;
  comparisonFormat?: string;
  comparisonLabel?: string;
  comparisonDelta?: boolean;
  downIsGood?: boolean;
  sparklineColumn?: string;
  sparklineXAxis?: string;
  sparklineType?: 'line' | 'area';
}

export interface NoteColumnFormatConfig {
  format?: string;
  contentType?: 'text' | 'bar' | 'colorscale' | 'delta';
  align?: 'left' | 'right' | 'center';
  summary?: 'sum' | 'avg' | 'min' | 'max' | 'count';
  downIsGood?: boolean;
}

export function NoteBigValue(props: {
  columns: string[];
  rows: any[][];
  config?: NoteKpiConfig | null;
  fallbackTitle?: string;
}): ReactNode;

export function NoteDataTable(props: {
  columns: string[];
  rows: any[][];
  columnFormats?: Record<string, NoteColumnFormatConfig> | null;
  showSearch?: boolean;
  pageSize?: number;
  caption?: string;
}): ReactNode;

export function NoteFilterControl(props: {
  attrs: Record<string, any>;
  hideHeader?: boolean;
}): ReactNode;

export interface NoteChartColumnProfile {
  name: string;
  kind: 'date' | 'number' | 'categorical';
}

export function profileNoteChartColumns(columns: string[], rows: unknown[][]): NoteChartColumnProfile[];
export function resolveNoteChartColumns(profiles: NoteChartColumnProfile[], options?: {
  chartType?: string; xAxis?: string; yAxes?: string[];
}): { xAxis: string; configuredMetrics: string[]; metrics: string[] };

export function aggregateChartDataset(
  columns: string[],
  rows: any[][],
  options?: {
    chartType?: string;
    xAxis?: string;
    yAxes?: string[];
    chartConfig?: NoteChartDisplayConfig | null;
    rowLimit?: number;
  },
): {
  chartData: Record<string, any>[];
  pieData: Array<{ name: string; value: number }>;
  xAxisCol: string;
  selectedMetrics: string[];
  limitedRows: any[][];
  aggregated: boolean;
};
