import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { NoteColumnFormatConfig, NoteKpiConfig } from '@memolab/ui/note-bi';
import type { NoteChartDisplayConfig, NoteChartType } from '@memolab/ui/note-chart';
import { SqlCellNodeView } from './SqlCellNodeView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    sqlCell: {
      insertSqlCell: (attrs?: Partial<SqlCellAttributes>) => ReturnType;
      insertKpiCell: (attrs?: Partial<SqlCellAttributes>) => ReturnType;
    };
    evidenceCell: {
      insertEvidenceCell: (attrs?: Partial<SqlCellAttributes>) => ReturnType;
    };
  }
}

export interface SqlCellAttributes {
  sql: string;
  connectionId: string;
  connectionName: string;
  sourceKind?: 'local-duckdb' | 'connection' | 'data-project-view' | 'data-project' | 'note-query';
  queryName?: string | null;
  sourceQueryName?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  viewId?: string | null;
  viewName?: string | null;
  viewRevision?: number | null;
  refreshedAt?: string | null;
  refreshError?: string | null;
  run?: { source: string; diagnostic?: string; truncated?: boolean } | null;
  autoRun?: boolean;
  resultSchema?: Array<{ name: string; type: string; duckType?: string }> | null;
  chartType: NoteChartType | 'table';
  xAxis: string;
  yAxes: string[];
  chartTitle: string;
  chartConfig?: NoteChartDisplayConfig | null;
  kpiConfig?: NoteKpiConfig | null;
  columnFormats?: Record<string, NoteColumnFormatConfig> | null;
  showSearch?: boolean;
  filterColumns?: string[];
  columns: string[];
  rows: any[][];
  rowCount: number;
  executionTime: number | null;
  isSqlCollapsed: boolean;
  viewMode: 'chart' | 'table' | 'kpi';
  layoutWidth?: 'full' | '1/2' | '1/3';
  hideOnPublish?: boolean;
}

export type EvidenceCellAttributes = SqlCellAttributes;

function parseJsonAttr<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const SqlCellNode = Node.create<{ noteId: string }>({
  name: 'sqlCell',

  group: 'block',

  atom: true,

  draggable: true,

  selectable: true,

  addOptions() {
    return {
      noteId: '',
    };
  },

  addAttributes() {
    return {
      run: {
        default: null,
        parseHTML: element => parseJsonAttr(element.getAttribute('data-cell-run'), null),
        renderHTML: attrs => attrs.run ? { 'data-cell-run': JSON.stringify(attrs.run) } : {},
      },
      sourceKind: {
        default: 'local-duckdb',
        parseHTML: (el) => (el.getAttribute('data-source-kind') as any) || 'local-duckdb',
        renderHTML: (attrs) => attrs.sourceKind ? { 'data-source-kind': attrs.sourceKind } : {},
      },
      autoRun: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-auto-run') === 'true',
        renderHTML: (attrs) => (attrs.autoRun ? { 'data-auto-run': 'true' } : {}),
      },
      resultSchema: {
        default: null,
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-result-schema'), null),
        renderHTML: (attrs) => (attrs.resultSchema ? { 'data-result-schema': JSON.stringify(attrs.resultSchema) } : {}),
      },
      queryName: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-query-name') || null,
        renderHTML: (attrs) => attrs.queryName ? { 'data-query-name': attrs.queryName } : {},
      },
      sourceQueryName: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-source-query-name') || null,
        renderHTML: (attrs) => attrs.sourceQueryName ? { 'data-source-query-name': attrs.sourceQueryName } : {},
      },
      projectId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-project-id') || null,
        renderHTML: (attrs) => attrs.projectId ? { 'data-project-id': attrs.projectId } : {},
      },
      projectName: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-project-name') || null,
        renderHTML: (attrs) => attrs.projectName ? { 'data-project-name': attrs.projectName } : {},
      },
      viewId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-view-id') || null,
        renderHTML: (attrs) => attrs.viewId ? { 'data-view-id': attrs.viewId } : {},
      },
      viewName: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-view-name') || null,
        renderHTML: (attrs) => attrs.viewName ? { 'data-view-name': attrs.viewName } : {},
      },
      viewRevision: {
        default: null,
        parseHTML: (el) => {
          const val = el.getAttribute('data-view-revision');
          return val != null && val !== '' ? Number(val) : null;
        },
        renderHTML: (attrs) => attrs.viewRevision != null ? { 'data-view-revision': String(attrs.viewRevision) } : {},
      },
      refreshedAt: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-refreshed-at') || null,
        renderHTML: (attrs) => attrs.refreshedAt ? { 'data-refreshed-at': attrs.refreshedAt } : {},
      },
      refreshError: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-refresh-error') || null,
        renderHTML: (attrs) => attrs.refreshError ? { 'data-refresh-error': attrs.refreshError } : {},
      },
      sql: {
        default: "SELECT '2026-01' AS month, 120 AS signups, 45 AS converted\nUNION ALL\nSELECT '2026-02' AS month, 190 AS signups, 80 AS converted\nUNION ALL\nSELECT '2026-03' AS month, 240 AS signups, 135 AS converted\nUNION ALL\nSELECT '2026-04' AS month, 310 AS signups, 190 AS converted;",
        parseHTML: (el) => el.getAttribute('data-sql') || '',
        renderHTML: (attrs) => ({ 'data-sql': attrs.sql }),
      },
      connectionId: {
        default: 'local-duckdb',
        parseHTML: (el) => el.getAttribute('data-connection-id') || 'local-duckdb',
        renderHTML: (attrs) => ({ 'data-connection-id': attrs.connectionId }),
      },
      connectionName: {
        default: 'DuckDB (Local WASM)',
        parseHTML: (el) => el.getAttribute('data-connection-name') || 'DuckDB (Local WASM)',
        renderHTML: (attrs) => ({ 'data-connection-name': attrs.connectionName }),
      },
      chartType: {
        default: 'bar',
        parseHTML: (el) => (el.getAttribute('data-chart-type') as any) || 'bar',
        renderHTML: (attrs) => ({ 'data-chart-type': attrs.chartType }),
      },
      xAxis: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-x-axis') || '',
        renderHTML: (attrs) => ({ 'data-x-axis': attrs.xAxis }),
      },
      yAxes: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-y-axes'), []),
        renderHTML: (attrs) => ({ 'data-y-axes': JSON.stringify(attrs.yAxes || []) }),
      },
      chartTitle: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-chart-title') || '',
        renderHTML: (attrs) => ({ 'data-chart-title': attrs.chartTitle }),
      },
      chartConfig: {
        default: null,
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-chart-config'), null),
        renderHTML: (attrs) => attrs.chartConfig ? { 'data-chart-config': JSON.stringify(attrs.chartConfig) } : {},
      },
      kpiConfig: {
        default: null,
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-kpi-config'), null),
        renderHTML: (attrs) => attrs.kpiConfig ? { 'data-kpi-config': JSON.stringify(attrs.kpiConfig) } : {},
      },
      columnFormats: {
        default: null,
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-column-formats'), null),
        renderHTML: (attrs) => attrs.columnFormats ? { 'data-column-formats': JSON.stringify(attrs.columnFormats) } : {},
      },
      showSearch: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-show-search') !== 'false',
        renderHTML: (attrs) => ({ 'data-show-search': attrs.showSearch === false ? 'false' : 'true' }),
      },
      filterColumns: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-filter-columns'), []),
        renderHTML: (attrs) => (Array.isArray(attrs.filterColumns) && attrs.filterColumns.length ? { 'data-filter-columns': JSON.stringify(attrs.filterColumns) } : {}),
      },
      columns: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-columns'), []),
        renderHTML: (attrs) => ({ 'data-columns': JSON.stringify(attrs.columns || []) }),
      },
      rows: {
        default: [],
        parseHTML: (el) => parseJsonAttr(el.getAttribute('data-rows'), []),
        renderHTML: (attrs) => ({ 'data-rows': JSON.stringify(attrs.rows || []) }),
      },
      rowCount: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-row-count') || 0),
        renderHTML: (attrs) => ({ 'data-row-count': attrs.rowCount }),
      },
      executionTime: {
        default: null,
        parseHTML: (el) => {
          const val = el.getAttribute('data-execution-time');
          return val ? Number(val) : null;
        },
        renderHTML: (attrs) => ({ 'data-execution-time': attrs.executionTime }),
      },
      isSqlCollapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-sql-collapsed') === 'true',
        renderHTML: (attrs) => ({ 'data-sql-collapsed': attrs.isSqlCollapsed ? 'true' : 'false' }),
      },
      viewMode: {
        default: 'table',
        parseHTML: (el) => (el.getAttribute('data-view-mode') as any) || 'table',
        renderHTML: (attrs) => ({ 'data-view-mode': attrs.viewMode }),
      },
      layoutWidth: {
        default: 'full',
        parseHTML: (el) => {
          const val = el.getAttribute('data-layout-width');
          return val === '1/2' || val === '1/3' ? val : 'full';
        },
        renderHTML: (attrs) => (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3'
          ? { 'data-layout-width': attrs.layoutWidth }
          : {}),
      },
      hideOnPublish: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-hide-on-publish') === 'true',
        renderHTML: (attrs) => (attrs.hideOnPublish ? { 'data-hide-on-publish': 'true' } : {}),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'div[data-type="sql-cell"]' },
      { tag: 'div[data-type="evidence-cell"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'sql-cell' })];
  },

  addNodeView(): any {
    return ReactNodeViewRenderer(SqlCellNodeView) as any;
  },

  addCommands() {
    return {
      insertSqlCell:
        (attrs?: Partial<SqlCellAttributes>) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: attrs || {},
          });
        },
      insertKpiCell:
        (attrs?: Partial<SqlCellAttributes>) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: {
              viewMode: 'kpi',
              kpiConfig: {
                title: 'Monthly Signups',
                valueColumn: 'signups',
                valueFormat: 'num0',
                valueAggregation: 'last',
                comparisonColumn: '__prev_row__',
                comparisonFormat: 'pct1',
                comparisonLabel: 'vs prior month',
                sparklineColumn: 'signups',
                sparklineType: 'area',
              },
              ...(attrs || {}),
            },
          });
        },
      insertEvidenceCell:
        (attrs?: Partial<SqlCellAttributes>) =>
        ({ commands }) => {
          return commands.insertContent({
            type: this.name,
            attrs: attrs || {},
          });
        },
    };
  },
});

export const EvidenceCellNode = SqlCellNode;
