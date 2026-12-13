import type { PythonCheckpoint } from './pythonCheckpoint';

export interface ColumnSchema {
  name: string;
  type: 'number' | 'string' | 'boolean' | 'date' | 'json' | 'unknown';
  duckType: string;
}

export interface DatasetProfileColumn {
  name: string;
  type: ColumnSchema['type'];
  duckType: string;
  nullCount: number;
  nullPct: number;
  distinctCount: number;
  min?: string | number | null;
  max?: string | number | null;
  histogram?: number[];
}

export type DatasetSourceFormat = 'parquet' | 'csv' | 'tsv' | 'json' | 'xlsx';

export interface DatasetMetadata {
  datasetId: string;
  tableName: string;
  fileName: string;
  format: DatasetSourceFormat;
  byteSize: number;
  rowCount: number;
  columnCount: number;
  profile: DatasetProfileColumn[];
  sampleRows: any[][];
  createdAt: string;
}

export interface TableCatalogEntry {
  name: string;
  source: 'dataset' | 'sql' | 'python';
  blockId?: string;
  rowCount: number | null;
  columns: ColumnSchema[];
}

export interface PythonVariableSummary {
  name: string;
  type: string;
  preview: string;
  shape?: string;
}

export interface PythonTableOutput {
  columns: string[];
  rows: any[][];
  rowCount: number;
}

export type SqlParamValue =
  | string
  | number
  | boolean
  | null
  | Array<string | number>
  | { min?: string | number | null; max?: string | number | null };

export interface SqlExecutionResult {
  columns: string[];
  columnTypes: ColumnSchema[];
  rows: any[][];
  rowCount: number;
  totalRows: number;
  truncated: boolean;
  executionTime: number;
  arrowBytes?: ArrayBuffer;
}

export interface PythonExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTime: number;
  executionCount: number;
  images: string[];
  packages: string[];
  tableOutput: PythonTableOutput | null;
  exportedTables: Array<{
    name: string;
    columns: ColumnSchema[];
    rowCount: number;
  }>;
  variables: PythonVariableSummary[];
  checkpoint?: PythonCheckpoint;
  checkpointComplete?: boolean;
  missingNames?: string[];
}

export type RuntimeStatus = 'unloaded' | 'booting' | 'installing' | 'ready' | 'running' | 'error';

export interface DuckDbAssetBundle {
  workerBytes: ArrayBuffer;
  wasmBytes: ArrayBuffer;
}

export interface PyodideAssetBundle {
  asmJsBytes: ArrayBuffer;
  wasmBytes: ArrayBuffer;
  stdlibBytes: ArrayBuffer;
  lockJsonText: string;
  packageBaseUrl: string;
}

export type SandboxRpcAction =
  | {
      type: 'boot_duckdb';
      assets: DuckDbAssetBundle;
    }
  | {
      type: 'boot_pyodide';
      assets: PyodideAssetBundle;
      theme?: 'light' | 'dark';
    }
  | {
      type: 'ingest_dataset';
      tableName: string;
      fileName: string;
      format: DatasetSourceFormat;
      bytes: ArrayBuffer;
      maxRows?: number;
      maxSampleRows?: number;
      stageOnly?: boolean;
    }
  | {
      type: 'register_parquet';
      tableName: string;
      parquetBytes: ArrayBuffer;
    }
  | {
      type: 'drop_table';
      tableName: string;
    }
  | {
      type: 'export_parquet';
      tableName: string;
    }
  | {
      type: 'run_sql';
      sql: string;
      maxRows?: number;
      params?: Record<string, SqlParamValue>;
      registerAs?: string;
      includeArrow?: boolean;
    }
  | {
      type: 'run_python';
      code: string;
      checkpoint?: PythonCheckpoint;
      theme?: 'light' | 'dark';
    }
  | {
      type: 'interrupt_python';
    }
  | {
      type: 'restart_python';
    }
  | {
      type: 'list_tables';
    };

export type SandboxHostMessage = {
  channel: 'memolab-notes-sandbox';
  nonce: string;
  id: string;
  payload: SandboxRpcAction;
};

export type SandboxEventPayload =
  | { event: 'ready' }
  | { event: 'duckdb_status'; status: RuntimeStatus; detail?: string }
  | { event: 'pyodide_status'; status: RuntimeStatus; detail?: string }
  | { event: 'catalog_updated'; tables: TableCatalogEntry[] }
  | { event: 'duckdb_sql_bridge_used' };

export type SandboxReplyMessage =
  | {
      channel: 'memolab-notes-sandbox';
      nonce: string;
      kind: 'reply';
      id: string;
      ok: true;
      data: any;
    }
  | {
      channel: 'memolab-notes-sandbox';
      nonce: string;
      kind: 'reply';
      id: string;
      ok: false;
      error: string;
    }
  | {
      channel: 'memolab-notes-sandbox';
      nonce: string;
      kind: 'event';
      payload: SandboxEventPayload;
    };
