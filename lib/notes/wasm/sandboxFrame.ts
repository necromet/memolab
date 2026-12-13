import * as duckdb from '@duckdb/duckdb-wasm';
import * as arrow from 'apache-arrow';
import type {
  ColumnSchema,
  DatasetMetadata,
  DatasetProfileColumn,
  DatasetSourceFormat,
  DuckDbAssetBundle,
  PyodideAssetBundle,
  SandboxEventPayload,
  SandboxHostMessage,
  SandboxReplyMessage,
  SandboxRpcAction,
  SqlExecutionResult,
  SqlParamValue,
  TableCatalogEntry,
} from './sandboxProtocol';
import {
  applySqlParameters,
  escapeSqlString,
} from '@memolab/ui/note-wasm-shared';
import { sanitizeTableIdentifier } from './noteDag';

declare global {
  interface Window {
    __MEMOLAB_PY_WORKER_CODE__?: string;
  }
}

let sessionNonce: string | null = null;
let duckWorkerBlobUrl: string | null = null;
let duckWasmBlobUrl: string | null = null;
let duckBundleUrls: { workerUrl: string; wasmUrl: string } | null = null;

let queryDb: duckdb.AsyncDuckDB | null = null;
let queryConn: duckdb.AsyncDuckDBConnection | null = null;
let queryDbPromise: Promise<{ db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection }> | null = null;

let ingestDb: duckdb.AsyncDuckDB | null = null;
let ingestDbPromise: Promise<duckdb.AsyncDuckDB> | null = null;
let ingestIdleTimer: ReturnType<typeof setTimeout> | null = null;
let ingestActiveCount = 0;

let pyWorker: Worker | null = null;
let pyWorkerBlobUrl: string | null = null;
let pyThemeCache: 'light' | 'dark' = 'dark';
const pyPendingReplies = new Map<string, { resolve: (data: any) => void; reject: (err: Error) => void }>();
const pyBridgeWrites = new Set<Promise<void>>();
let rpcQueue: Promise<void> = Promise.resolve();

const tableSources = new Map<string, 'dataset' | 'sql' | 'python'>();

function emitEvent(payload: SandboxEventPayload) {
  if (!sessionNonce) return;
  const msg: SandboxReplyMessage = {
    channel: 'memolab-notes-sandbox',
    nonce: sessionNonce,
    kind: 'event',
    payload,
  };
  window.parent.postMessage(msg, '*');
}

function replyOk(id: string, data: any, transfer: Transferable[] = []) {
  if (!sessionNonce) return;
  const msg: SandboxReplyMessage = {
    channel: 'memolab-notes-sandbox',
    nonce: sessionNonce,
    kind: 'reply',
    id,
    ok: true,
    data,
  };
  window.parent.postMessage(msg, '*', transfer);
}

function replyErr(id: string, error: unknown) {
  if (!sessionNonce) return;
  const msg: SandboxReplyMessage = {
    channel: 'memolab-notes-sandbox',
    nonce: sessionNonce,
    kind: 'reply',
    id,
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
  window.parent.postMessage(msg, '*');
}

function quoteIdent(ident: string): string {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function arrowTypeToCategory(type: arrow.DataType): ColumnSchema['type'] {
  if (
    arrow.DataType.isInt(type) ||
    arrow.DataType.isFloat(type) ||
    arrow.DataType.isDecimal(type)
  ) {
    return 'number';
  }
  if (arrow.DataType.isBool(type)) return 'boolean';
  if (
    arrow.DataType.isDate(type) ||
    arrow.DataType.isTimestamp(type) ||
    arrow.DataType.isTime(type)
  ) {
    return 'date';
  }
  if (arrow.DataType.isStruct(type) || arrow.DataType.isList(type) || arrow.DataType.isMap(type)) {
    return 'json';
  }
  if (arrow.DataType.isUtf8(type) || arrow.DataType.isLargeUtf8(type)) return 'string';
  return 'unknown';
}

function arrowScalarToJson(val: any, fieldType?: arrow.DataType): any {
  if (val === null || val === undefined) return null;
  if (fieldType && arrow.DataType.isDecimal(fieldType)) {
    const scale = (fieldType as arrow.Decimal).scale || 0;
    const raw = typeof val === 'object' && typeof val.toString === 'function' ? val.toString() : String(val);
    const num = Number(raw) / 10 ** scale;
    return Number.isFinite(num) ? num : raw;
  }
  if (typeof val === 'bigint') {
    return val >= BigInt(Number.MIN_SAFE_INTEGER) && val <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(val)
      : val.toString();
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (fieldType && arrow.DataType.isDate(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : val;
  }
  if (fieldType && arrow.DataType.isTimestamp(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString() : val;
  }
  if (typeof val === 'object') {
    if (typeof val.toJSON === 'function') return val.toJSON();
    if (ArrayBuffer.isView(val)) return Array.from(val as any);
  }
  return val;
}

function arrowTableToRows(
  table: arrow.Table,
  maxRows = 1000,
): { columns: string[]; columnTypes: ColumnSchema[]; rows: any[][]; totalRows: number; truncated: boolean } {
  const fields = table.schema.fields;
  const columns = fields.map((f) => f.name);
  const columnTypes: ColumnSchema[] = fields.map((f) => ({
    name: f.name,
    type: arrowTypeToCategory(f.type),
    duckType: String(f.type),
  }));
  const totalRows = table.numRows;
  const take = Math.min(totalRows, maxRows);
  const children = columns.map((_, idx) => table.getChildAt(idx));
  const rows: any[][] = new Array(take);
  for (let r = 0; r < take; r++) {
    const row = new Array(columns.length);
    for (let c = 0; c < columns.length; c++) {
      const col = children[c];
      row[c] = col ? arrowScalarToJson(col.get(r), fields[c].type) : null;
    }
    rows[r] = row;
  }
  return {
    columns,
    columnTypes,
    rows,
    totalRows,
    truncated: totalRows > take,
  };
}

async function createDuckDbInstance(locked: boolean): Promise<{ db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection }> {
  if (!duckBundleUrls) throw new Error('DuckDB-WASM assets not initialized');
  const worker = new Worker(duckBundleUrls.workerUrl);
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
  await db.instantiate(duckBundleUrls.wasmUrl);
  await db.open({ query: { castBigIntToDouble: true } });
  const conn = await db.connect();
  if (locked) {
    await conn.query('SET enable_external_access = false; SET lock_configuration = true;');
  }
  return { db, conn };
}

async function ensureQueryDb(): Promise<{ db: duckdb.AsyncDuckDB; conn: duckdb.AsyncDuckDBConnection }> {
  if (queryDb && queryConn) return { db: queryDb, conn: queryConn };
  if (queryDbPromise) return queryDbPromise;
  queryDbPromise = (async () => {
    emitEvent({ event: 'duckdb_status', status: 'booting', detail: 'Starting DuckDB-WASM…' });
    try {
      const created = await createDuckDbInstance(true);
      queryDb = created.db;
      queryConn = created.conn;
      emitEvent({ event: 'duckdb_status', status: 'ready' });
      return created;
    } catch (err) {
      queryDbPromise = null;
      throw err;
    }
  })();
  return queryDbPromise;
}

function isWasmRuntimeError(err: unknown): boolean {
  if (typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /table index is out of bounds|function signature mismatch|memory access out of bounds|unreachable/i.test(msg);
}

function resetIngestDb() {
  if (ingestIdleTimer) {
    clearTimeout(ingestIdleTimer);
    ingestIdleTimer = null;
  }
  ingestDbPromise = null;
  const stale = ingestDb;
  ingestDb = null;
  if (stale) {
    void stale.terminate().catch(() => {});
  }
}

function scheduleIngestIdleCleanup() {
  if (ingestIdleTimer) clearTimeout(ingestIdleTimer);
  if (ingestActiveCount > 0) return;
  ingestIdleTimer = setTimeout(() => {
    if (ingestActiveCount === 0 && ingestDb) {
      void ingestDb.terminate().catch(() => {});
      ingestDb = null;
      ingestDbPromise = null;
    }
  }, 30_000);
}

async function ensureIngestDb(): Promise<duckdb.AsyncDuckDB> {
  if (ingestDb) return ingestDb;
  if (ingestDbPromise) return ingestDbPromise;
  ingestDbPromise = (async () => {
    try {
      const created = await createDuckDbInstance(false);
      await created.conn.close();
      ingestDb = created.db;
      return created.db;
    } catch (err) {
      ingestDbPromise = null;
      throw err;
    }
  })();
  return ingestDbPromise;
}

async function withIngestDb<T>(fn: (db: duckdb.AsyncDuckDB, conn: duckdb.AsyncDuckDBConnection) => Promise<T>): Promise<T> {
  if (ingestIdleTimer) {
    clearTimeout(ingestIdleTimer);
    ingestIdleTimer = null;
  }
  ingestActiveCount += 1;
  let conn: duckdb.AsyncDuckDBConnection | null = null;
  let wasReset = false;
  try {
    const activeDb = await ensureIngestDb();
    conn = await activeDb.connect();
    return await fn(activeDb, conn);
  } catch (err) {
    if (isWasmRuntimeError(err)) {
      wasReset = true;
      resetIngestDb();
    }
    throw err;
  } finally {
    if (!wasReset) {
      await conn?.close().catch(() => {});
    }
    ingestActiveCount = Math.max(0, ingestActiveCount - 1);
    scheduleIngestIdleCleanup();
  }
}

async function listCatalogTables(): Promise<TableCatalogEntry[]> {
  if (!queryConn) return [];
  const res = await queryConn.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'main' ORDER BY table_name`,
  );
  const names: string[] = [];
  const col = res.getChild('table_name');
  for (let i = 0; i < res.numRows; i++) {
    const n = col?.get(i);
    if (n) names.push(String(n));
  }

  const entries: TableCatalogEntry[] = [];
  for (const name of names) {
    try {
      const desc = await queryConn.query(`DESCRIBE ${quoteIdent(name)}`);
      const nameCol = desc.getChild('column_name');
      const typeCol = desc.getChild('column_type');
      const columns: ColumnSchema[] = [];
      for (let i = 0; i < desc.numRows; i++) {
        const colName = String(nameCol?.get(i) || '');
        const duckType = String(typeCol?.get(i) || 'VARCHAR');
        const upper = duckType.toUpperCase();
        const type: ColumnSchema['type'] =
          /INT|FLOAT|DOUBLE|DECIMAL|NUMERIC|BIGINT|SMALLINT|TINYINT|HUGEINT/.test(upper) ? 'number'
            : /BOOL/.test(upper) ? 'boolean'
            : /DATE|TIME|TIMESTAMP/.test(upper) ? 'date'
            : /STRUCT|LIST|MAP|JSON/.test(upper) ? 'json'
            : 'string';
        columns.push({ name: colName, type, duckType });
      }
      const cntRes = await queryConn.query(`SELECT COUNT(*)::DOUBLE AS c FROM ${quoteIdent(name)}`);
      const rowCount = Number(cntRes.getChild('c')?.get(0) ?? 0);
      entries.push({
        name,
        source: tableSources.get(name) || 'dataset',
        rowCount,
        columns,
      });
    } catch {
      // Ignore transient view/table describe errors
    }
  }
  return entries;
}

async function computeProfileForTable(
  conn: duckdb.AsyncDuckDBConnection,
  tableName: string,
  columnTypes: ColumnSchema[],
  totalRows: number,
): Promise<DatasetProfileColumn[]> {
  const qTable = quoteIdent(tableName);
  const profiles: DatasetProfileColumn[] = [];

  for (const col of columnTypes.slice(0, 60)) {
    const qCol = quoteIdent(col.name);
    let nullCount = 0;
    let distinctCount = 0;
    let min: string | number | null = null;
    let max: string | number | null = null;
    let histogram: number[] | undefined;

    try {
      const statsRes = await conn.query(
        `SELECT
          COUNT(*)::DOUBLE - COUNT(${qCol})::DOUBLE AS null_cnt,
          COUNT(DISTINCT ${qCol})::DOUBLE AS distinct_cnt,
          MIN(${qCol}) AS min_val,
          MAX(${qCol}) AS max_val
        FROM ${qTable}`,
      );
      nullCount = Math.max(0, Math.round(Number(statsRes.getChild('null_cnt')?.get(0) ?? 0)));
      distinctCount = Math.max(0, Math.round(Number(statsRes.getChild('distinct_cnt')?.get(0) ?? 0)));
      min = arrowScalarToJson(statsRes.getChild('min_val')?.get(0), statsRes.schema.fields[2]?.type);
      max = arrowScalarToJson(statsRes.getChild('max_val')?.get(0), statsRes.schema.fields[3]?.type);

      if (col.type === 'number' && typeof min === 'number' && typeof max === 'number' && Number.isFinite(min) && Number.isFinite(max)) {
        if (min === max) {
          histogram = [totalRows - nullCount];
        } else {
          const bins = 12;
          const span = max - min;
          const histRes = await conn.query(
            `SELECT
              LEAST(${bins - 1}, GREATEST(0, FLOOR(((${qCol}::DOUBLE - ${min}) / ${span}) * ${bins})::INT)) AS bin,
              COUNT(*)::DOUBLE AS cnt
            FROM ${qTable}
            WHERE ${qCol} IS NOT NULL
            GROUP BY 1
            ORDER BY 1`,
          );
          const buckets = new Array(bins).fill(0);
          const binCol = histRes.getChild('bin');
          const cntCol = histRes.getChild('cnt');
          for (let i = 0; i < histRes.numRows; i++) {
            const b = Number(binCol?.get(i));
            if (b >= 0 && b < bins) buckets[b] = Number(cntCol?.get(i) ?? 0);
          }
          histogram = buckets;
        }
      }
    } catch {
      // Fallback gracefully for complex/non-orderable column types
    }

    profiles.push({
      name: col.name,
      type: col.type,
      duckType: col.duckType,
      nullCount,
      nullPct: totalRows > 0 ? Math.round((nullCount / totalRows) * 1000) / 10 : 0,
      distinctCount,
      min,
      max,
      ...(histogram ? { histogram } : {}),
    });
  }
  return profiles;
}

async function handleIngestDataset(action: Extract<SandboxRpcAction, { type: 'ingest_dataset' }>) {
  const safeTable = sanitizeTableIdentifier(action.tableName);
  const ext = action.format === 'tsv' ? 'tsv' : action.format;
  const virtualIn = `ingest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;

  let result;
  try {
    result = await withIngestDb(async (idb, iconn) => {
      await idb.registerFileBuffer(virtualIn, new Uint8Array(action.bytes));
      let wasmTrapped = false;
      try {
        const readExpr =
          action.format === 'parquet'
            ? `read_parquet(${escapeSqlString(virtualIn)})`
            : action.format === 'json'
              ? `read_json_auto(${escapeSqlString(virtualIn)})`
              : action.format === 'tsv'
                ? `read_csv_auto(${escapeSqlString(virtualIn)}, delim='\t')`
                : `read_csv_auto(${escapeSqlString(virtualIn)})`;

        const tempTbl = sanitizeTableIdentifier(`_tmp_${safeTable}`);
        const limitClause = action.maxRows && action.maxRows > 0 ? ` LIMIT ${Math.trunc(action.maxRows)}` : '';
        await iconn.query(`CREATE OR REPLACE TEMP TABLE ${quoteIdent(tempTbl)} AS SELECT * FROM ${readExpr}${limitClause}`);

        const fullTable = await iconn.query(`SELECT * FROM ${quoteIdent(tempTbl)}`);
        const ipcBytes = arrow.tableToIPC(fullTable, 'stream');
        const storedBytes = new Uint8Array(ipcBytes);

        const sampleCount = action.maxSampleRows ?? 15;
        const converted = arrowTableToRows(fullTable, sampleCount);
        const profile = await computeProfileForTable(iconn, tempTbl, converted.columnTypes, fullTable.numRows);
        await iconn.query(`DROP TABLE IF EXISTS ${quoteIdent(tempTbl)}`);

        return {
          ipcBytes,
          parquetBytes: storedBytes,
          metadata: {
            datasetId: `ds_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
            tableName: safeTable,
            fileName: action.fileName,
            format: action.format,
            byteSize: storedBytes.byteLength,
            rowCount: fullTable.numRows,
            columnCount: converted.columns.length,
            profile,
            sampleRows: converted.rows,
            createdAt: new Date().toISOString(),
          } satisfies DatasetMetadata,
        };
      } catch (err) {
        if (isWasmRuntimeError(err)) wasmTrapped = true;
        throw err;
      } finally {
        if (!wasmTrapped) {
          await idb.dropFile(virtualIn).catch(() => {});
        }
      }
    });
  } catch (err) {
    if (action.format === 'parquet' && isWasmRuntimeError(err)) {
      throw new Error(
        'Could not read Parquet file: DuckDB failed to load its Parquet WebAssembly extension (from https://extensions.duckdb.org) or parse the file. Check your network connection and verify the file is a valid .parquet dataset.',
      );
    }
    throw err;
  }

  if (!action.stageOnly) await registerArrowDataset(safeTable, result.ipcBytes);
  const tables = await listCatalogTables();
  if (!action.stageOnly) emitEvent({ event: 'catalog_updated', tables });

  return {
    metadata: result.metadata,
    parquetBytes: result.parquetBytes.buffer,
    tables,
  };
}

function isParquetMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x41 && bytes[2] === 0x52 && bytes[3] === 0x31;
}

async function handleRegisterParquet(action: Extract<SandboxRpcAction, { type: 'register_parquet' }>) {
  const safeTable = sanitizeTableIdentifier(action.tableName);
  const raw = new Uint8Array(action.parquetBytes);

  let ipcBytes: Uint8Array;
  if (isParquetMagic(raw)) {
    const virtualIn = `restore_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.parquet`;
    try {
      ipcBytes = await withIngestDb(async (idb, iconn) => {
        await idb.registerFileBuffer(virtualIn, raw);
        let wasmTrapped = false;
        try {
          const arrowTbl = await iconn.query(`SELECT * FROM read_parquet(${escapeSqlString(virtualIn)})`);
          return arrow.tableToIPC(arrowTbl, 'stream');
        } catch (err) {
          if (isWasmRuntimeError(err)) wasmTrapped = true;
          throw err;
        } finally {
          if (!wasmTrapped) {
            await idb.dropFile(virtualIn).catch(() => {});
          }
        }
      });
    } catch (err) {
      if (isWasmRuntimeError(err)) {
        throw new Error(
          'Could not restore Parquet dataset: DuckDB failed to load its Parquet WebAssembly extension (from https://extensions.duckdb.org) or parse the file.',
        );
      }
      throw err;
    }
  } else {
    ipcBytes = raw;
  }

  await registerArrowDataset(safeTable, ipcBytes);
  const tables = await listCatalogTables();
  emitEvent({ event: 'catalog_updated', tables });
  return { tableName: safeTable, tables };
}

async function replaceTableFromArrowIpc(
  conn: duckdb.AsyncDuckDBConnection,
  tableName: string,
  ipcBytes: Uint8Array,
) {
  const staging = `_stage_${crypto.randomUUID().replaceAll('-', '')}`;
  try {
    await conn.insertArrowFromIPCStream(ipcBytes, { name: staging, schema: 'main', create: true });
    await conn.query(`CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS SELECT * FROM ${quoteIdent(staging)}`);
  } finally {
    await conn.query(`DROP TABLE IF EXISTS ${quoteIdent(staging)}`).catch(() => {});
  }
}

async function registerArrowDataset(tableName: string, ipcBytes: Uint8Array) {
  const { conn } = await ensureQueryDb();
  await replaceTableFromArrowIpc(conn, tableName, ipcBytes);
  tableSources.set(tableName, 'dataset');
}

async function handleRunSql(action: Extract<SandboxRpcAction, { type: 'run_sql' }>): Promise<SqlExecutionResult & { tables?: TableCatalogEntry[] }> {
  const { conn } = await ensureQueryDb();
  const start = performance.now();
  const renderedSql = applySqlParameters(action.sql, action.params);
  const arrowTable = await conn.query(renderedSql);
  const executionTime = Math.max(1, Math.round(performance.now() - start));
  const maxRows = action.maxRows ?? 1000;
  const formatted = arrowTableToRows(arrowTable, maxRows);

  let tables: TableCatalogEntry[] | undefined;
  const registerAs = action.registerAs ? sanitizeTableIdentifier(action.registerAs) : '';
  if (registerAs && tableSources.get(registerAs) !== 'dataset' && arrowTable.schema.fields.length > 0) {
    const ipc = arrow.tableToIPC(arrowTable, 'stream');
    await replaceTableFromArrowIpc(conn, registerAs, ipc);
    tableSources.set(registerAs, 'sql');
    tables = await listCatalogTables();
    emitEvent({ event: 'catalog_updated', tables });
  }

  let arrowBytes: ArrayBuffer | undefined;
  if (action.includeArrow) {
    arrowBytes = arrow.tableToIPC(arrowTable, 'stream').slice().buffer;
  }

  return {
    ...formatted,
    rowCount: formatted.rows.length,
    executionTime,
    ...(arrowBytes ? { arrowBytes } : {}),
    ...(tables ? { tables } : {}),
  };
}

function createPythonWorkerInstance(): Worker {
  if (!pyWorkerBlobUrl) {
    const code = window.__MEMOLAB_PY_WORKER_CODE__ || '';
    if (!code) throw new Error('Pyodide worker bundle missing');
    pyWorkerBlobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
  }
  const worker = new Worker(pyWorkerBlobUrl);
  worker.onmessage = async (event: MessageEvent) => {
    if (worker !== pyWorker) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'status') {
      emitEvent({ event: 'pyodide_status', status: msg.status, detail: msg.detail });
      return;
    }

    if (msg.type === 'bridge_sql') {
      emitEvent({ event: 'duckdb_sql_bridge_used' });
      try {
        const target = String(msg.queryOrTable || '').trim();
        const isIdentifier = /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(target);
        let sql = target;
        if (isIdentifier) {
          const sanitized = sanitizeTableIdentifier(target, '');
          const resolved = tableSources.has(target)
            ? target
            : (sanitized && tableSources.has(sanitized) ? sanitized : target);
          sql = `SELECT * FROM ${quoteIdent(resolved)}`;
        }
        const { conn } = await ensureQueryDb();
        const arrowTable = await conn.query(sql);
        const ipc = arrow.tableToIPC(arrowTable, 'stream').slice().buffer;
        if (worker === pyWorker) worker.postMessage({ type: 'bridge_sql_reply', id: msg.id, ok: true, ipcBytes: ipc }, [ipc]);
      } catch (err: any) {
        if (worker === pyWorker) worker.postMessage({ type: 'bridge_sql_reply', id: msg.id, ok: false, error: err?.message || String(err) });
      }
      return;
    }

    if (msg.type === 'bridge_export') {
      const write = (async () => {
        try {
          const safeName = sanitizeTableIdentifier(msg.tableName, '');
          if (!safeName) throw new Error('Invalid export table name');
          if (tableSources.get(safeName) === 'dataset') {
            throw new Error(`Cannot overwrite read-only dataset table "${safeName}"`);
          }
          const { conn } = await ensureQueryDb();
          if (worker !== pyWorker) return;
          await replaceTableFromArrowIpc(conn, safeName, new Uint8Array(msg.ipcBytes));
          tableSources.set(safeName, 'python');
          const tables = await listCatalogTables();
          emitEvent({ event: 'catalog_updated', tables });
          if (worker === pyWorker) worker.postMessage({ type: 'bridge_export_reply', id: msg.id, ok: true, table: safeName });
        } catch (err: any) {
          if (worker === pyWorker) worker.postMessage({ type: 'bridge_export_reply', id: msg.id, ok: false, error: err?.message || String(err) });
        }
      })();
      pyBridgeWrites.add(write);
      try {
        await write;
      } finally {
        pyBridgeWrites.delete(write);
      }
      return;
    }

    if (msg.type === 'reply') {
      const pending = pyPendingReplies.get(msg.id);
      if (!pending) return;
      pyPendingReplies.delete(msg.id);
      if (msg.ok) pending.resolve(msg.data);
      else pending.reject(new Error(msg.error || 'Python worker error'));
    }
  };
  worker.onerror = (err) => {
    if (worker !== pyWorker) return;
    worker.terminate();
    pyWorker = null;
    emitEvent({ event: 'pyodide_status', status: 'error', detail: err.message });
    for (const [, p] of pyPendingReplies) p.reject(new Error(err.message || 'Python worker crashed'));
    pyPendingReplies.clear();
  };
  return worker;
}

function callPyWorker(msg: Record<string, any>): Promise<any> {
  if (!pyWorker) pyWorker = createPythonWorkerInstance();
  const id = `py_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    pyPendingReplies.set(id, { resolve, reject });
    pyWorker!.postMessage({ ...msg, id });
  });
}

async function bootPyodideWorker(assets: PyodideAssetBundle, theme: 'light' | 'dark' = 'dark') {
  pyThemeCache = theme;
  if (pyWorker) {
    await resetPythonWorker('Restarting Pyodide runtime');
  }
  pyWorker = createPythonWorkerInstance();
  return callPyWorker({ type: 'boot', assets });
}

async function resetPythonWorker(reason: string) {
  if (pyWorker) {
    pyWorker.terminate();
    pyWorker = null;
  }
  for (const [, p] of pyPendingReplies) {
    p.reject(new Error(reason));
  }
  pyPendingReplies.clear();
  await Promise.allSettled(pyBridgeWrites);
  emitEvent({ event: 'pyodide_status', status: 'unloaded' });
}

async function handleAction(action: SandboxRpcAction): Promise<{ data: any; transfer?: Transferable[] }> {
  switch (action.type) {
    case 'boot_duckdb': {
      resetIngestDb();
      const assets: DuckDbAssetBundle = action.assets;
      if (assets.workerBytes.byteLength > 0 && assets.wasmBytes.byteLength > 0) {
        if (duckWorkerBlobUrl) URL.revokeObjectURL(duckWorkerBlobUrl);
        if (duckWasmBlobUrl) URL.revokeObjectURL(duckWasmBlobUrl);
        duckWorkerBlobUrl = URL.createObjectURL(new Blob([assets.workerBytes], { type: 'application/javascript' }));
        duckWasmBlobUrl = URL.createObjectURL(new Blob([assets.wasmBytes], { type: 'application/wasm' }));
        duckBundleUrls = { workerUrl: duckWorkerBlobUrl, wasmUrl: duckWasmBlobUrl };
      } else {
        const bundles = duckdb.getJsDelivrBundles();
        const selected = await duckdb.selectBundle(bundles);
        const wResp = await fetch(selected.mainWorker!);
        const workerBlob = URL.createObjectURL(await wResp.blob());
        duckBundleUrls = { workerUrl: workerBlob, wasmUrl: selected.mainModule };
      }
      await ensureQueryDb();
      return { data: { ready: true } };
    }
    case 'boot_pyodide': {
      await bootPyodideWorker(action.assets, action.theme || 'dark');
      return { data: { ready: true } };
    }
    case 'ingest_dataset': {
      const res = await handleIngestDataset(action);
      return { data: res, transfer: [res.parquetBytes] };
    }
    case 'register_parquet': {
      return { data: await handleRegisterParquet(action) };
    }
    case 'drop_table': {
      const safe = sanitizeTableIdentifier(action.tableName);
      if (queryConn) {
        await queryConn.query(`DROP TABLE IF EXISTS ${quoteIdent(safe)}`);
      }
      tableSources.delete(safe);
      const tables = await listCatalogTables();
      emitEvent({ event: 'catalog_updated', tables });
      return { data: { tables } };
    }
    case 'export_parquet': {
      const safe = sanitizeTableIdentifier(action.tableName);
      const { conn } = await ensureQueryDb();
      const tbl = await conn.query(`SELECT * FROM ${quoteIdent(safe)}`);
      const ipc = arrow.tableToIPC(tbl, 'stream');
      const buf = ipc.slice().buffer;
      return { data: { parquetBytes: buf }, transfer: [buf] };
    }
    case 'run_sql': {
      const res = await handleRunSql(action);
      const transfer = res.arrowBytes ? [res.arrowBytes] : [];
      return { data: res, transfer };
    }
    case 'run_python': {
      if (!pyWorker) throw new Error('Pyodide runtime not booted');
      return { data: await callPyWorker({
        type: 'run_python', code: action.code, theme: action.theme || pyThemeCache, checkpoint: action.checkpoint,
      }) };
    }
    case 'interrupt_python': {
      await resetPythonWorker('Execution interrupted by user');
      return { data: { restarted: true } };
    }
    case 'restart_python': {
      await resetPythonWorker('Python kernel restarted');
      return { data: { restarted: true } };
    }
    case 'list_tables': {
      const tables = await listCatalogTables();
      return { data: { tables } };
    }
  }
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const msg = event.data as SandboxHostMessage;
  if (!msg || typeof msg !== 'object' || msg.channel !== 'memolab-notes-sandbox') return;

  if (!sessionNonce) {
    if (typeof msg.nonce !== 'string' || msg.nonce.length < 8) return;
    sessionNonce = msg.nonce;
  } else if (msg.nonce !== sessionNonce) {
    return;
  }

  if (msg.payload.type === 'interrupt_python' || msg.payload.type === 'restart_python') {
    void handleAction(msg.payload)
      .then(({ data, transfer }) => replyOk(msg.id, data, transfer))
      .catch((err) => replyErr(msg.id, err));
    return;
  }

  rpcQueue = rpcQueue
    .then(() => handleAction(msg.payload))
    .then(({ data, transfer }) => replyOk(msg.id, data, transfer))
    .catch((err) => replyErr(msg.id, err));
});

// Signal parent that iframe script is loaded and ready for boot RPC
window.parent.postMessage({ channel: 'memolab-notes-sandbox', kind: 'iframe_loaded' }, '*');
