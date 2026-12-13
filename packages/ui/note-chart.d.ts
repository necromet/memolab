import type { ReactNode } from 'react';

export type NoteChartType =
  | 'bar'
  | 'grouped-bar'
  | 'stacked-bar'
  | 'horizontal-bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'scatter'
  | 'bubble'
  | 'histogram'
  | 'funnel'
  | 'heatmap';

export interface NoteChartDisplayConfig {
  yFormat?: string;
  xFormat?: string;
  xLabel?: string;
  yLabel?: string;
  showGrid?: boolean;
  showLegend?: boolean;
  legendPosition?: 'top' | 'bottom';
  showDataLabels?: boolean;
  palette?: 'categorical' | 'ocean' | 'warm' | 'sequential';
  sizeColumn?: string;
  yAxisCol?: string;
  binCount?: number;
  aggregation?: 'none' | 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max';
  xDateGrain?: 'none' | 'day' | 'week' | 'month' | 'quarter' | 'year';
  seriesColumn?: string;
  sortBy?: 'none' | 'x_asc' | 'metric_desc' | 'metric_asc';
  topN?: number;
  rowLimit?: number;
  maxSeries?: number;
}

export const NOTE_CHART_PALETTE: string[];
export const NOTE_CHART_TYPES: Array<{ id: NoteChartType; label: string; group: string }>;
export const DEFAULT_NOTE_CHART_ROW_LIMIT: number;
export function getNoteChartPalette(theme?: 'light' | 'dark', palette?: NoteChartDisplayConfig['palette']): string[];

export function buildHistogramBins(
  values: unknown[],
  requestedBins?: number,
): Array<{ bin: string; count: number; start: number; end: number }>;

export function buildHeatmapMatrix(
  columns: string[],
  rows: any[][],
  xCol: string,
  yCol: string,
  valueCol: string,
): {
  xLabels: string[];
  yLabels: string[];
  cells: Map<string, number>;
  min: number;
  max: number;
};

export function NoteChart(props: {
  chartType: NoteChartType | string;
  chartData: Record<string, any>[];
  pieData: Array<{ name: string; value: number }>;
  xAxisCol: string;
  selectedMetrics: string[];
  theme?: 'light' | 'dark';
  rawColumns?: string[];
  rawRows?: any[][];
  chartConfig?: NoteChartDisplayConfig | null;
  compactLegend?: boolean;
}): ReactNode;
