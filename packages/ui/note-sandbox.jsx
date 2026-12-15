import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { noteCellSourceVersion, noteWasmCellKey } from './note-document-data.js';
import {
  PACKAGE_ALIASES,
  PYTHON_HARNESS_SOURCE,
  applySqlParameters,
  disambiguateColumnNames,
  escapeSqlString,
  formatCleanTraceback,
  formatSqlParamLiteral,
  normalizeArrowValueForPy,
  sanitizeFilterParams,
  sanitizeWasmTableIdent,
} from './note-wasm-shared.js';

const NotePublishedSandboxContext = createContext(null);

export function useNotePublishedSandbox() {
  return useContext(NotePublishedSandboxContext);
}

export function documentHasWasmCells(doc) {
  let found = false;
  const visit = (node) => {
    if (found || !node || typeof node !== 'object') return;
    if (node.type === 'datasetCard') {
      found = true;
      return;
    }
    if ((node.type === 'sqlCell' || node.type === 'evidenceCell') && node.attrs?.sourceKind === 'local-duckdb' && !node.attrs?.hideOnPublish) {
      found = true;
      return;
    }
    if (node.type === 'pythonCell' && typeof node.attrs?.code === 'string' && node.attrs.code.trim()) {
      found = true;
      return;
    }
    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
    }
  };
  visit(doc);
  return found;
}

const sanitizeIdent = sanitizeWasmTableIdent;

const EXTERNAL_DATASET_MAX_BYTES = 32 * 1024 * 1024;

function isSafeExternalDatasetUrl(raw) {
  if (typeof raw !== 'string' || /[\s\\]/.test(raw) || raw.length > 2048) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host === '0.0.0.0' || host === '::1') return false;
    if (/\.(?:localhost|local|internal|home|lan|arpa)$/.test(host)) return false;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
      const [a, b] = host.split('.').map(Number);
      if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
    }
    if (host.includes(':') && (/^(?:0*:)*0*(?::1|:0)?$/.test(host) || /^(?:fc|fd|fe[89ab])/i.test(host))) return false;
    return host.includes('.');
  } catch {
    return false;
  }
}

export function getPublishedDataset(attrs) {
  const { publicDatasetUrl: url, format, byteSize } = attrs;
  if (typeof url !== 'string' || !['csv', 'tsv', 'parquet'].includes(format)) return null;
  if (/^\/api\/public\/notes\/[\w-]+\/(?:artifacts\/\d+|linked\/\d+\/[\w-]+\/artifacts)\/[\da-f-]{36}\/download$/i.test(url)) {
    if (!Number.isSafeInteger(byteSize) || byteSize <= 0) return null;
    return { url, format, byteSize };
  }
  if (isSafeExternalDatasetUrl(url)) {
    const size = Number.isSafeInteger(byteSize) && byteSize > 0 ? byteSize : 0;
    return { url, format, byteSize: size, external: true };
  }
  return null;
}

export function publishedDatasetCellKey(node, path) {
  return `dataset-sql:${noteWasmCellKey(node, path)}`;
}

function serializeForInlineScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function extractCanonicalWasmCells(doc) {
  const cells = {};
  const visit = (node, path = '0') => {
    if (!node || typeof node !== 'object') return;
    const attrs = node.attrs || {};
    if (node.type === 'datasetCard' && getPublishedDataset(attrs)) {
      const name = sanitizeIdent(attrs.tableName || attrs.fileName || 'dataset');
      cells[publishedDatasetCellKey(node, path)] = Object.freeze({
        kind: 'sql', sql: `SELECT * FROM "${name}" LIMIT 100;`, registerAs: '',
      });
    } else if ((node.type === 'sqlCell' || node.type === 'evidenceCell') && attrs.sourceKind === 'local-duckdb' && !attrs.hideOnPublish) {
      const sql = typeof attrs.sql === 'string' ? attrs.sql : '';
      if (sql.trim()) {
        const key = noteWasmCellKey(node, path);
        if (!Object.prototype.hasOwnProperty.call(cells, key)) {
          cells[key] = Object.freeze({
            kind: 'sql',
            sql,
            registerAs: attrs.queryName ? sanitizeIdent(attrs.queryName, '') : '',
          });
        }
      }
    } else if (node.type === 'pythonCell') {
      const code = typeof attrs.code === 'string' ? attrs.code : '';
      if (code.trim()) {
        const key = noteWasmCellKey(node, path);
        if (!Object.prototype.hasOwnProperty.call(cells, key)) {
          cells[key] = Object.freeze({
            kind: 'python',
            code,
          });
        }
      }
    }
    if (Array.isArray(node.content)) {
      node.content.forEach((child, idx) => visit(child, `${path}-${idx}`));
    }
  };
  visit(doc, '0');
  return Object.freeze(cells);
}

export function extractSeedTablesFromDocument(doc) {
  const tables = new Map();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'datasetCard' && node.attrs) {
      const name = sanitizeIdent(node.attrs.tableName || node.attrs.fileName || 'dataset');
      const cols = Array.isArray(node.attrs.profile) ? node.attrs.profile.map((c) => c?.name).filter(Boolean) : [];
      const rows = Array.isArray(node.attrs.sampleRows) ? node.attrs.sampleRows : [];
      const publication = getPublishedDataset(node.attrs);
      if (publication) {
        tables.set(name, { name, source: 'dataset', publication });
      } else if (cols.length > 0 && rows.length > 0 && !tables.has(name)) {
        tables.set(name, { name, source: 'dataset', columns: cols, rows });
      }
    }
    if ((node.type === 'sqlCell' || node.type === 'evidenceCell') && node.attrs) {
      const qName = node.attrs.queryName ? sanitizeIdent(node.attrs.queryName, '') : '';
      const cols = Array.isArray(node.attrs.columns) ? node.attrs.columns : [];
      const rows = Array.isArray(node.attrs.rows) ? node.attrs.rows : [];
      if (qName && cols.length > 0 && rows.length > 0) {
        const existing = tables.get(qName);
        if (!existing || existing.source !== 'dataset') {
          tables.set(qName, { name: qName, source: 'sql', columns: cols, rows });
        }
      }
    }
    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
    }
  };
  visit(doc);
  return Array.from(tables.values());
}

async function fetchPublishedDataset({ url, byteSize, external }, signal) {
  if (external) {
    let response;
    try {
      response = await fetch(url, { signal, credentials: 'omit', redirect: 'follow', cache: 'no-store' });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error('Could not fetch the external dataset URL (check network or remote CORS settings).');
    }
    if (!response.ok) throw new Error(`External dataset host returned HTTP ${response.status}.`);
    const declared = Number(response.headers.get('Content-Length') || 0);
    if (declared > EXTERNAL_DATASET_MAX_BYTES) {
      await response.body?.cancel().catch(() => {});
      throw new Error('The external dataset exceeds the 32 MiB browser sandbox limit.');
    }
    const reader = response.body?.getReader();
    if (!reader) {
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength === 0 || buffer.byteLength > EXTERNAL_DATASET_MAX_BYTES) {
        throw new Error('The external dataset is empty or exceeds the 32 MiB browser sandbox limit.');
      }
      return buffer;
    }
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > EXTERNAL_DATASET_MAX_BYTES) {
            throw new Error('The external dataset exceeds the 32 MiB browser sandbox limit.');
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    if (total === 0) throw new Error('The external dataset URL returned an empty file.');
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined.buffer;
  }
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!response.ok || Number(response.headers.get('Content-Length')) !== byteSize) {
    throw new Error('Could not retrieve the full published dataset.');
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== byteSize) throw new Error('The published dataset download was incomplete.');
  return buffer;
}

function buildPyWorkerSource() {
  return `
const PYTHON_HARNESS_SOURCE = ${JSON.stringify(PYTHON_HARNESS_SOURCE)};
const PACKAGE_ALIASES = ${JSON.stringify(PACKAGE_ALIASES)};

const formatCleanTraceback = (${formatCleanTraceback.toString()});

let pyodide = null;
let userGlobals = null;
let executionCount = 0;
const pendingSqlRequests = new Map();
const pendingExportRequests = new Map();
let pendingExports = [];
let runQueue = Promise.resolve();

function fetchSqlForBridge(queryOrTable) {
  const flush = pendingExports.length > 0 ? Promise.all(pendingExports) : Promise.resolve();
  return flush.then(() => {
    const id = 'pysql_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    return new Promise((resolve, reject) => {
      pendingSqlRequests.set(id, { resolve, reject });
      self.postMessage({ type: 'bridge_sql', id, queryOrTable });
    });
  });
}

function analyzeCell(code) {
  if (!pyodide) return { allImports: [], missingImports: [], syncSqlTargets: [] };
  const analyzeFn = pyodide.globals.get('_memolab_analyze_cell');
  let rawPy = null;
  try {
    rawPy = analyzeFn(code);
    const parsed = rawPy.toJs({ dict_converter: Object.fromEntries });
    return {
      allImports: Array.from(parsed.allImports || []),
      missingImports: Array.from(parsed.missingImports || []),
      syncSqlTargets: Array.from(parsed.syncSqlTargets || []),
    };
  } finally {
    rawPy?.destroy?.();
    analyzeFn?.destroy?.();
  }
}

async function ensurePackagesForCell(analysis) {
  if (!pyodide) return [];
  const allPackages = analysis.allImports.map((mod) => PACKAGE_ALIASES[mod] || mod);
  const toInstall = analysis.missingImports.map((mod) => PACKAGE_ALIASES[mod] || mod);
  if (toInstall.length === 0) return allPackages;

  const lockPackages = (pyodide._api && pyodide._api.lockfile_packages) || {};
  const lockNormalized = new Map();
  for (const key of Object.keys(lockPackages)) {
    lockNormalized.set(key.toLowerCase(), key);
  }

  const pyodidePkgs = [];
  const micropipPkgs = [];
  for (const pkg of toInstall) {
    const match = lockNormalized.get(pkg.toLowerCase());
    if (match) pyodidePkgs.push(match);
    else micropipPkgs.push(pkg);
  }

  if (pyodidePkgs.length > 0) {
    await pyodide.loadPackage(pyodidePkgs);
  }
  if (micropipPkgs.length > 0) {
    await pyodide.loadPackage(['micropip']);
    const micropip = pyodide.pyimport('micropip');
    try {
      await micropip.install(micropipPkgs);
    } finally {
      micropip.destroy?.();
    }
  }
  return allPackages;
}

async function executeRun(msg) {
  const { id, code, theme } = msg;
  const started = performance.now();
  const source = String(code || '');
  const resolvedTheme = theme === 'dark' ? 'dark' : 'light';
  const stdoutChunks = [];
  const stderrChunks = [];
  let exitCode = 0;
  let tableOutput = null;
  let packages = [];

  try {
    const analysis = analyzeCell(source);
    packages = await ensurePackagesForCell(analysis);

    const cacheMap = pyodide.globals.get('_memolab_table_cache');
    try {
      cacheMap.clear();
      for (const target of analysis.syncSqlTargets) {
        try {
          const data = await fetchSqlForBridge(target);
          const pyData = pyodide.toPy(data);
          try {
            cacheMap.set(target, pyData);
          } finally {
            pyData.destroy?.();
          }
        } catch {
          // Missing tables raise a clean Python error if invoked at runtime
        }
      }
    } finally {
      cacheMap.destroy?.();
    }

    pendingExports = [];
    const preImportMpl = packages.some((p) => ['matplotlib', 'seaborn'].includes(p.toLowerCase()));
    await pyodide.runPythonAsync(
      '_memolab_exported_in_run.clear()\\n' +
      '_memolab_captured_images.clear()\\n' +
      (preImportMpl ? 'import matplotlib\\n' : '') +
      '_memolab_configure_matplotlib(' + JSON.stringify(resolvedTheme) + ')\\n'
    );

    pyodide.setStdout({ batched: (line) => stdoutChunks.push(line) });
    pyodide.setStderr({ batched: (line) => stderrChunks.push(line) });

    const execCellFn = pyodide.globals.get('_memolab_exec_cell');
    try {
      await execCellFn(source, userGlobals, resolvedTheme);

      const extractTableFn = pyodide.globals.get('_memolab_extract_table_output');
      const lastExpr = userGlobals.get('__memolab_last_expr__');
      try {
        const extractedTable = extractTableFn(lastExpr);
        try {
          if (extractedTable && typeof extractedTable.toJs === 'function') {
            tableOutput = extractedTable.toJs({ dict_converter: Object.fromEntries });
          } else if (lastExpr !== null && lastExpr !== undefined && stdoutChunks.length === 0) {
            const reprStr = await pyodide.runPythonAsync('repr(__memolab_last_expr__) if __memolab_last_expr__ is not None else ""', { globals: userGlobals });
            if (reprStr) stdoutChunks.push(String(reprStr));
          }
        } finally {
          extractedTable?.destroy?.();
        }
      } finally {
        extractTableFn?.destroy?.();
        lastExpr?.destroy?.();
      }
    } finally {
      execCellFn?.destroy?.();
      const cacheToClear = pyodide.globals.get('_memolab_table_cache');
      try {
        cacheToClear.clear();
      } finally {
        cacheToClear?.destroy?.();
      }
    }
  } catch (pyErr) {
    exitCode = 1;
    stderrChunks.push(formatCleanTraceback(pyErr));
  }

  const exportOutcomes = pendingExports.length > 0 ? await Promise.all(pendingExports) : [];
  pendingExports = [];
  const exportedTables = [];
  for (const outcome of exportOutcomes) {
    if (outcome.ok) {
      exportedTables.push({
        name: outcome.tableName,
        rowCount: outcome.rowCount,
        columns: (outcome.columns || []).map((c) => ({ name: c, type: 'unknown', duckType: 'ARROW' })),
      });
    } else {
      exitCode = 1;
      stderrChunks.push(outcome.error);
    }
  }

  const imagesPy = pyodide.globals.get('_memolab_captured_images');
  let images = [];
  try {
    images = Array.from(imagesPy.toJs());
  } finally {
    imagesPy?.destroy?.();
  }

  executionCount += 1;
  self.postMessage({
    type: 'reply',
    id,
    ok: true,
    result: {
      stdout: stdoutChunks.join('\\n'),
      stderr: stderrChunks.join('\\n'),
      exitCode,
      executionTime: Math.max(1, Math.round(performance.now() - started)),
      executionCount,
      images,
      packages,
      tableOutput,
      exportedTables,
    },
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'bridge_sql_reply') {
    const pending = pendingSqlRequests.get(msg.id);
    if (!pending) return;
    pendingSqlRequests.delete(msg.id);
    if (msg.ok) pending.resolve(msg.data);
    else pending.reject(new Error(msg.error || 'DuckDB query failed'));
    return;
  }

  if (msg.type === 'bridge_export_reply') {
    const pending = pendingExportRequests.get(msg.id);
    if (!pending) return;
    pendingExportRequests.delete(msg.id);
    if (msg.ok) pending.resolve(String(msg.table || ''));
    else pending.reject(new Error(msg.error || 'DuckDB export failed'));
    return;
  }

  const { id, action } = msg;
  try {
    if (action === 'init') {
      const { loadPyodide } = await import('https://cdn.jsdelivr.net/pyodide/v0.29.5/full/pyodide.mjs');
      pyodide = await loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/' });

      pyodide.globals.set('_memolab_js_sql', async (queryOrTable) => {
        const result = await fetchSqlForBridge(String(queryOrTable || ''));
        return pyodide.toPy(result);
      });

      pyodide.globals.set('_memolab_js_export', (tableName, colsPy, arraysPy, rowCount) => {
        const columns = colsPy.toJs();
        const columnArrays = arraysPy.toJs();
        colsPy?.destroy?.();
        arraysPy?.destroy?.();
        if (!columns.length) {
          throw new Error('Cannot export a table with no columns');
        }
        const expId = 'pyexp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const ack = new Promise((resolve) => {
          pendingExportRequests.set(expId, {
            resolve: (resolvedTableName) => resolve({ ok: true, tableName: resolvedTableName || tableName, rowCount, columns }),
            reject: (err) => resolve({ ok: false, error: err && err.message ? err.message : String(err) }),
          });
        });
        pendingExports.push(ack);
        self.postMessage({ type: 'bridge_export', id: expId, tableName, columns, columnArrays, rowCount });
      });

      await pyodide.runPythonAsync(PYTHON_HARNESS_SOURCE);
      userGlobals = pyodide.runPython("dict(note=note, __name__='__main__')");
      self.postMessage({ type: 'reply', id, ok: true });
      return;
    }

    if (action === 'run') {
      const task = runQueue.then(() => executeRun(msg));
      runQueue = task.catch(() => {});
      await task;
    }
  } catch (err) {
    self.postMessage({ type: 'reply', id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
`;
}

function serializeSandboxHelpers(helpers) {
  const entries = Object.entries(helpers);
  // Keep the bundled function names in scope for calls between helpers.
  return `const { ${Object.keys(helpers).join(', ')} } = (() => {
    ${entries.map(([, fn]) => fn.toString()).join('\n')}
    return { ${entries.map(([name, fn]) => name + ': ' + fn.name).join(', ')} };
  })();`;
}

function buildPublishedSandboxSrcDoc(nonce, savedCells, seedTables) {
  const safeNonce = serializeForInlineScript(nonce);
  const safeCells = serializeForInlineScript(savedCells);
  const safeSeedTables = serializeForInlineScript(seedTables);
  const safePyWorkerSource = serializeForInlineScript(buildPyWorkerSource());

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net blob:; worker-src blob:; connect-src https://cdn.jsdelivr.net https://extensions.duckdb.org https://pypi.org https://files.pythonhosted.org;" />
</head>
<body>
<script type="module">
const EXPECTED_NONCE = ${safeNonce};
const SAVED_CELLS = Object.freeze(${safeCells});
for (const entry of Object.values(SAVED_CELLS)) Object.freeze(entry);
const SEED_TABLES = Object.freeze(${safeSeedTables});
const DATASET_TABLES = new Set(SEED_TABLES.filter((t) => t && t.source === 'dataset').map((t) => t.name));
const SHARED_TABLES = SEED_TABLES.filter((t) => t?.publication);
const PY_WORKER_SOURCE = ${safePyWorkerSource};

let arrowMod = null;
let duckdbMod = null;
let db = null;
let conn = null;
let duckReadyPromise = null;
let pyWorker = null;
let pyReadyPromise = null;
let pyExecSeq = 0;
const pyPending = new Map();
const tableSources = new Map();
let rpcQueue = Promise.resolve();

function reply(id, result, error) {
  window.parent.postMessage({ __notePubWasm: true, nonce: EXPECTED_NONCE, id, result, error }, '*');
}

${serializeSandboxHelpers({
  sanitizeIdent: sanitizeWasmTableIdent,
  disambiguateColumnNames,
  normalizeArrowValueForPy,
  escapeSqlString,
  sanitizeFilterParams,
  formatSqlParamLiteral,
  applySqlParameters,
})}

function quoteIdent(ident) {
  return '"' + String(ident).replace(/"/g, '""') + '"';
}

function buildArrowIpcFromColumnar(columns, columnArrays) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error('Cannot export a table with no columns');
  }
  const safeColumns = disambiguateColumnNames(columns);
  const vectors = {};
  for (let c = 0; c < safeColumns.length; c++) {
    const colName = safeColumns[c];
    const vals = Array.isArray(columnArrays[c]) ? columnArrays[c] : [];
    let hasNum = false;
    let hasBool = false;
    let hasStr = false;
    for (const v of vals) {
      if (v === null || v === undefined) continue;
      if (typeof v === 'boolean') hasBool = true;
      else if (typeof v === 'number') {
        if (Number.isFinite(v)) hasNum = true;
      } else {
        hasStr = true;
        break;
      }
    }
    if (hasStr || (!hasNum && !hasBool)) {
      vectors[colName] = arrowMod.vectorFromArray(
        vals.map((v) => {
          if (v === null || v === undefined) return null;
          if (v instanceof Date) return v.toISOString();
          if (typeof v === 'object') return JSON.stringify(v);
          return String(v);
        }),
        new arrowMod.Utf8(),
      );
    } else if (hasBool && !hasNum) {
      vectors[colName] = arrowMod.vectorFromArray(vals.map((v) => (v === null || v === undefined ? null : Boolean(v))), new arrowMod.Bool());
    } else {
      vectors[colName] = arrowMod.vectorFromArray(
        vals.map((v) => {
          if (v === null || v === undefined) return null;
          const num = Number(v);
          return Number.isFinite(num) ? num : null;
        }),
        new arrowMod.Float64(),
      );
    }
  }
  const table = new arrowMod.Table(vectors);
  return arrowMod.tableToIPC(table, 'stream');
}

function buildArrowIpc(columns, rows) {
  const columnArrays = columns.map((_, c) => rows.map((r) => (r && r[c] !== undefined ? r[c] : null)));
  return buildArrowIpcFromColumnar(columns, columnArrays);
}

function scalarToJs(val, fieldType, forPython = false) {
  if (val === null || val === undefined) return forPython ? undefined : null;
  if (fieldType && arrowMod.DataType.isDecimal(fieldType)) {
    const scale = fieldType.scale || 0;
    const raw = typeof val === 'object' && val.toString ? val.toString() : String(val);
    const num = Number(raw) / (10 ** scale);
    return Number.isFinite(num) ? num : raw;
  }
  if (typeof val === 'bigint') {
    return val >= BigInt(Number.MIN_SAFE_INTEGER) && val <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(val) : val.toString();
  }
  if (val instanceof Date) return val.toISOString();
  if (fieldType && arrowMod.DataType.isDate(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : val;
  }
  if (fieldType && arrowMod.DataType.isTimestamp(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString() : val;
  }
  if (typeof val === 'object') {
    const normalized = typeof val.toJSON === 'function'
      ? val.toJSON()
      : (ArrayBuffer.isView(val) ? Array.from(val) : val);
    return forPython ? normalizeArrowValueForPy(normalized) : normalized;
  }
  return val;
}

function arrowTableToColumnar(tbl) {
  const fields = tbl.schema.fields || [];
  const columns = fields.map((f) => f.name);
  const columnArrays = new Array(columns.length);
  for (let c = 0; c < columns.length; c++) {
    const vec = tbl.getChildAt(c);
    const arr = new Array(tbl.numRows);
    for (let r = 0; r < tbl.numRows; r++) {
      arr[r] = vec ? scalarToJs(vec.get(r), fields[c].type, true) : undefined;
    }
    columnArrays[c] = arr;
  }
  return { columns, columnArrays, rowCount: tbl.numRows };
}

async function ensureDuckDb(datasetBuffers = []) {
  if (conn) return;
  if (duckReadyPromise) return duckReadyPromise;
  duckReadyPromise = (async () => {
    let worker;
    let workerUrl;
    try {
      if (!Array.isArray(datasetBuffers) || datasetBuffers.length !== SHARED_TABLES.length) {
        throw new Error('The full published dataset is unavailable.');
      }
      const [duck, arrow] = await Promise.all([
        import('https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.32.0/+esm'),
        import('https://cdn.jsdelivr.net/npm/apache-arrow@17.0.0/+esm'),
      ]);
      duckdbMod = duck;
      arrowMod = arrow;
      const bundles = duckdbMod.getJsDelivrBundles();
      const bundle = await duckdbMod.selectBundle(bundles);
      workerUrl = URL.createObjectURL(new Blob(['importScripts("' + bundle.mainWorker + '");'], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
      db = new duckdbMod.AsyncDuckDB(new duckdbMod.VoidLogger(), worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      await db.open({ query: { castBigIntToDouble: true } });
      const connection = await db.connect();
      // Import only the published buffers before locking down reader SQL.
      for (const [index, table] of SHARED_TABLES.entries()) {
        const { format, byteSize, external } = table.publication;
        const bytes = datasetBuffers[index];
        const invalidSize = external
          ? (bytes.byteLength === 0 || bytes.byteLength > 32 * 1024 * 1024)
          : (bytes.byteLength !== byteSize);
        if (!(bytes instanceof ArrayBuffer) || invalidSize) throw new Error('The published dataset file is incomplete.');
        const file = 'published_dataset_' + index + '.' + format;
        const input = escapeSqlString(file);
        const read = format === 'parquet' ? 'read_parquet(' + input + ')' :
          'read_csv_auto(' + input + (format === 'tsv' ? ', delim=' + escapeSqlString(String.fromCharCode(9)) : '') + ')';
        await db.registerFileBuffer(file, new Uint8Array(bytes));
        try {
          await connection.query('CREATE TABLE ' + quoteIdent(table.name) + ' AS SELECT * FROM ' + read);
          tableSources.set(table.name, 'dataset');
        } finally {
          await db.dropFile(file);
        }
      }
      await connection.query('SET enable_external_access = false; SET lock_configuration = true;');
      conn = connection;
    } catch (err) {
      worker?.terminate();
      duckReadyPromise = null;
      throw err;
    } finally {
      if (workerUrl) URL.revokeObjectURL(workerUrl);
    }
  })();
  return duckReadyPromise;
}

async function replaceTableFromArrowIpc(tableName, ipcBytes) {
  const staging = '_stage_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  try {
    await conn.insertArrowFromIPCStream(ipcBytes, { name: staging, schema: 'main', create: true });
    await conn.query('CREATE OR REPLACE TABLE ' + quoteIdent(tableName) + ' AS SELECT * FROM ' + quoteIdent(staging));
  } finally {
    await conn.query('DROP TABLE IF EXISTS ' + quoteIdent(staging)).catch(() => {});
  }
}

async function runDuckQuery(sql, maxRows = 1000, registerAs = '', params = null) {
  await ensureDuckDb();
  const prepared = applySqlParameters(String(sql || ''), params);
  const t0 = performance.now();
  const tbl = await conn.query(prepared);
  const executionTime = Math.max(1, Math.round(performance.now() - t0));
  const clean = registerAs ? sanitizeIdent(registerAs, '') : '';
  const fields = tbl.schema.fields || [];
  if (clean && tableSources.get(clean) !== 'dataset' && !DATASET_TABLES.has(clean) && fields.length > 0) {
    await replaceTableFromArrowIpc(clean, arrowMod.tableToIPC(tbl, 'stream'));
    tableSources.set(clean, 'sql');
  }
  const columns = fields.map((f) => f.name);
  const limit = Math.min(tbl.numRows, maxRows);
  const rows = [];
  const cols = columns.map((_, idx) => tbl.getChildAt(idx));
  for (let r = 0; r < limit; r++) {
    rows.push(cols.map((vec, c) => (vec ? scalarToJs(vec.get(r), fields[c].type, false) : null)));
  }
  return { columns, rows, rowCount: tbl.numRows, truncated: tbl.numRows > maxRows, executionTime };
}

async function ensurePyWorker() {
  if (pyReadyPromise) return pyReadyPromise;
  const blobUrl = URL.createObjectURL(new Blob([PY_WORKER_SOURCE], { type: 'text/javascript' }));
  let worker;
  try {
    // Module workers can fail to load from a blob URL in the iframe's opaque origin.
    worker = new Worker(blobUrl);
    pyWorker = worker;
  } catch (error) {
    URL.revokeObjectURL(blobUrl);
    throw error;
  }

  worker.addEventListener('message', async (ev) => {
    const data = ev.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'bridge_sql') {
      try {
        await ensureDuckDb();
        const target = String(data.queryOrTable || '').trim();
        const isIdent = /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(target);
        let sql = target;
        if (isIdent) {
          const sanitized = sanitizeIdent(target, '');
          const resolved = tableSources.has(target)
            ? target
            : (sanitized && tableSources.has(sanitized) ? sanitized : target);
          sql = 'SELECT * FROM ' + quoteIdent(resolved);
        }
        const tbl = await conn.query(sql);
        const columnar = arrowTableToColumnar(tbl);
        if (worker === pyWorker) {
          worker.postMessage({ type: 'bridge_sql_reply', id: data.id, ok: true, data: columnar });
        }
      } catch (err) {
        if (worker === pyWorker) {
          worker.postMessage({ type: 'bridge_sql_reply', id: data.id, ok: false, error: err && err.message ? err.message : String(err) });
        }
      }
      return;
    }

    if (data.type === 'bridge_export') {
      try {
        await ensureDuckDb();
        const safeName = sanitizeIdent(data.tableName, '');
        if (!safeName) throw new Error('Invalid export table name');
        if (tableSources.get(safeName) === 'dataset' || DATASET_TABLES.has(safeName)) {
          throw new Error('Cannot overwrite read-only dataset table "' + safeName + '"');
        }
        const ipc = buildArrowIpcFromColumnar(data.columns || [], data.columnArrays || []);
        await replaceTableFromArrowIpc(safeName, ipc);
        tableSources.set(safeName, 'python');
        if (worker === pyWorker) {
          worker.postMessage({ type: 'bridge_export_reply', id: data.id, ok: true, table: safeName });
        }
      } catch (err) {
        if (worker === pyWorker) {
          worker.postMessage({ type: 'bridge_export_reply', id: data.id, ok: false, error: err && err.message ? err.message : String(err) });
        }
      }
      return;
    }

    if (data.type === 'reply') {
      const pending = pyPending.get(data.id);
      if (!pending) return;
      pyPending.delete(data.id);
      if (data.ok) pending.resolve(data.result);
      else pending.reject(new Error(data.error || 'Python execution failed'));
    }
  });

  pyReadyPromise = new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      URL.revokeObjectURL(blobUrl);
      worker.removeEventListener('error', onError);
      if (error) {
        worker.terminate();
        pyWorker = null;
        pyReadyPromise = null;
        for (const [, p] of pyPending) p.reject(error);
        pyPending.clear();
        reject(error);
      } else {
        resolve();
      }
    };
    const onError = (event) => finish(new Error(event.message || 'Could not start the Python worker'));
    const timer = setTimeout(() => finish(new Error('Python runtime initialization timed out')), 60000);
    pyPending.set('init', { resolve: () => finish(null), reject: (err) => finish(err) });
    worker.addEventListener('error', onError);
    worker.postMessage({ id: 'init', action: 'init' });
  });
  return pyReadyPromise;
}

async function handleRpcMessage(msg) {
  try {
    if (msg.action === 'boot') {
      await ensureDuckDb(msg.datasetBuffers);
      let seeded = 0;
      for (const tbl of SEED_TABLES) {
        if (!tbl || !Array.isArray(tbl.columns) || !tbl.columns.length) continue;
        const ipc = buildArrowIpc(tbl.columns, tbl.rows || []);
        const clean = sanitizeIdent(tbl.name || 'dataset');
        await replaceTableFromArrowIpc(clean, ipc);
        tableSources.set(clean, tbl.source === 'dataset' ? 'dataset' : 'sql');
        seeded++;
      }
      reply(msg.id, { ready: true, seeded });
      return;
    }

    if (msg.action === 'run_sql') {
      const key = typeof msg.cellKey === 'string' ? msg.cellKey : '';
      const spec = Object.prototype.hasOwnProperty.call(SAVED_CELLS, key) ? SAVED_CELLS[key] : null;
      if (!spec || spec.kind !== 'sql') throw new Error('Unknown SQL cell');
      const sqlToRun = typeof msg.sql === 'string' ? msg.sql : spec.sql;
      const safeParams = sanitizeFilterParams(msg.params);
      const res = await runDuckQuery(sqlToRun, 1000, spec.registerAs, safeParams);
      reply(msg.id, res);
      return;
    }

    if (msg.action === 'run_python') {
      const key = typeof msg.cellKey === 'string' ? msg.cellKey : '';
      const spec = Object.prototype.hasOwnProperty.call(SAVED_CELLS, key) ? SAVED_CELLS[key] : null;
      if (!spec || spec.kind !== 'python') throw new Error('Unknown Python cell');
      const codeToRun = typeof msg.code === 'string' ? msg.code : spec.code;
      await ensurePyWorker();
      const callId = 'py_' + (++pyExecSeq);
      const out = await new Promise((resolve, reject) => {
        pyPending.set(callId, { resolve, reject });
        pyWorker.postMessage({
          id: callId,
          action: 'run',
          code: codeToRun,
          theme: msg.theme === 'dark' ? 'dark' : 'light',
        });
      });
      reply(msg.id, out);
      return;
    }

    if (msg.action === 'interrupt_python') {
      if (pyWorker) {
        pyWorker.terminate();
        pyWorker = null;
      }
      pyReadyPromise = null;
      for (const [, p] of pyPending) p.reject(new Error('Execution stopped'));
      pyPending.clear();
      reply(msg.id, { stopped: true });
      return;
    }

    throw new Error('Unsupported sandbox action');
  } catch (err) {
    reply(msg.id, null, err && err.message ? err.message : String(err));
  }
}

window.addEventListener('message', (ev) => {
  if (ev.source !== window.parent) return;
  const msg = ev.data;
  if (!msg || typeof msg !== 'object' || !msg.__notePubWasm || msg.nonce !== EXPECTED_NONCE) return;
  // Interrupts must bypass the FIFO queue so they can terminate a busy Python worker immediately.
  if (msg.action === 'interrupt_python') {
    void handleRpcMessage(msg);
    return;
  }
  rpcQueue = rpcQueue.then(() => handleRpcMessage(msg)).catch(() => {});
});

window.parent.postMessage({ __notePubWasm: true, nonce: EXPECTED_NONCE, type: 'frame-ready' }, '*');
</script>
</body>
</html>`;
}

export function NotePublishedSandboxProvider({ document, theme = 'light', children }) {
  const canonicalCells = useMemo(() => extractCanonicalWasmCells(document), [document]);
  const seedTables = useMemo(() => extractSeedTablesFromDocument(document), [document]);
  const hasCompute = useMemo(
    () => documentHasWasmCells(document) && Object.keys(canonicalCells).length > 0,
    [document, canonicalCells],
  );
  const [mounted, setMounted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [runtime, setRuntime] = useState(null);
  const iframeRef = useRef(null);
  const bootedWindowRef = useRef(null);
  const pendingRef = useRef(new Map());
  const docSeqRef = useRef({ doc: null, seq: 0 });
  if (docSeqRef.current.doc !== document) {
    docSeqRef.current = { doc: document, seq: docSeqRef.current.seq + 1 };
  }
  const iframeKey = `${docSeqRef.current.seq}-${attempt}`;

  useEffect(() => {
    setMounted(true);
  }, []);

  const activeRuntime = runtime?.document === document && runtime.attempt === attempt ? runtime : null;
  const { nonce, status = 'booting', errorMessage = '', sqlOverrides, pythonOverrides } = activeRuntime || {};

  const sendRpc = useCallback((action, payload = {}) => {
    return new Promise((resolve, reject) => {
      const active = bootedWindowRef.current;
      if (!active || !active.win || active.nonce !== nonce) {
        reject(new Error('Sandbox session ended'));
        return;
      }
      const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      pendingRef.current.set(id, { resolve, reject });
      active.win.postMessage({ __notePubWasm: true, nonce, id, action, ...payload }, '*');
    });
  }, [nonce]);

  useEffect(() => {
    if (!mounted || !hasCompute) return;
    const frame = iframeRef.current;
    if (!frame) return;

    const sessionNonce = window.crypto?.randomUUID ? window.crypto.randomUUID() : String(Math.random()).slice(2);
    const initialSrcDoc = buildPublishedSandboxSrcDoc(sessionNonce, canonicalCells, seedTables);
    const pending = pendingRef.current;

    let bootedWindow = null;
    let bootAccepted = false;
    let bootFinished = false;
    let invalidated = false;
    let initialLoadDone = false;
    let timer;
    const downloads = new AbortController();

    bootedWindowRef.current = null;

    function rejectAllPending(reason) {
      pending.forEach(({ reject }) => reject(new Error(reason)));
      pending.clear();
    }

    function invalidateSession(reason) {
      if (invalidated) return;
      invalidated = true;
      downloads.abort();
      bootFinished = true;
      bootedWindow = null;
      clearTimeout(timer);
      if (bootedWindowRef.current?.nonce === sessionNonce) {
        bootedWindowRef.current = null;
      }
      rejectAllPending(reason);
      setRuntime((current) => ({
        document,
        attempt,
        nonce: sessionNonce,
        status: 'error',
        errorMessage: reason,
        sqlOverrides: current?.document === document ? current.sqlOverrides : undefined,
        pythonOverrides: current?.document === document ? current.pythonOverrides : undefined,
      }));
    }

    function finishBoot(result, errMsg) {
      if (bootFinished || invalidated) return;
      bootFinished = true;
      clearTimeout(timer);
      downloads.abort();
      if (result?.ready) {
        setRuntime((current) => ({
          document,
          attempt,
          nonce: sessionNonce,
          status: 'ready',
          errorMessage: '',
          sqlOverrides: current?.document === document ? current.sqlOverrides : undefined,
          pythonOverrides: current?.document === document ? current.pythonOverrides : undefined,
        }));
      } else {
        if (bootedWindowRef.current?.nonce === sessionNonce) {
          bootedWindowRef.current = null;
        }
        bootedWindow = null;
        setRuntime((current) => ({
          document,
          attempt,
          nonce: sessionNonce,
          status: 'error',
          errorMessage: errMsg || 'Could not start the sandbox. Saved results are still visible.',
          sqlOverrides: current?.document === document ? current.sqlOverrides : undefined,
          pythonOverrides: current?.document === document ? current.pythonOverrides : undefined,
        }));
      }
    }

    const onMessage = (ev) => {
      if (invalidated) return;
      const data = ev.data;
      if (!data || typeof data !== 'object' || !data.__notePubWasm || data.nonce !== sessionNonce) return;

      if (data.type === 'frame-ready') {
        if (bootAccepted || bootFinished) {
          invalidateSession('Sandbox session was reset.');
          return;
        }
        const win = frame.contentWindow;
        if (!win || ev.source !== win) return;
        bootAccepted = true;
        bootedWindow = win;
        bootedWindowRef.current = { nonce: sessionNonce, win };
        clearTimeout(timer);
        const files = seedTables.flatMap(table => table.publication ? [table.publication] : []);
        timer = setTimeout(() => finishBoot(null, 'Sandbox startup timed out.'), files.length ? 120000 : 25000);
        void Promise.all(files.map(file => fetchPublishedDataset(file, downloads.signal))).then(datasetBuffers => {
          if (bootFinished || invalidated) return;
          win.postMessage({ __notePubWasm: true, nonce: sessionNonce, id: 'boot', action: 'boot', datasetBuffers }, '*', datasetBuffers);
        }).catch(error => finishBoot(null, error.message));
        return;
      }

      if (!bootAccepted || !bootedWindow || ev.source !== bootedWindow) return;

      if (data.id === 'boot') {
        finishBoot(data.result, data.error);
        return;
      }

      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.error) entry.reject(new Error(data.error));
      else entry.resolve(data.result);
    };

    const onLoad = () => {
      if (invalidated || !bootAccepted) return;
      if (initialLoadDone) {
        invalidateSession('Sandbox session was reset.');
        return;
      }
      initialLoadDone = true;
    };

    window.addEventListener('message', onMessage);
    frame.addEventListener('load', onLoad);
    timer = setTimeout(() => finishBoot(null, 'Sandbox startup timed out.'), 20000);
    setRuntime((current) => ({
      document,
      attempt,
      nonce: sessionNonce,
      status: 'booting',
      errorMessage: '',
      sqlOverrides: current?.document === document ? current.sqlOverrides : undefined,
      pythonOverrides: current?.document === document ? current.pythonOverrides : undefined,
    }));

    frame.srcdoc = initialSrcDoc;

    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
        invalidateSession('Sandbox session was reset.');
      })
      : null;
    observer?.observe(frame, { attributes: true, attributeFilter: ['srcdoc', 'src', 'sandbox'] });

    return () => {
      invalidated = true;
      downloads.abort();
      clearTimeout(timer);
      observer?.disconnect();
      frame.removeEventListener('load', onLoad);
      window.removeEventListener('message', onMessage);
      if (bootedWindowRef.current?.nonce === sessionNonce) {
        bootedWindowRef.current = null;
      }
      rejectAllPending('Sandbox session ended');
    };
  }, [mounted, hasCompute, document, attempt, canonicalCells, seedTables]);

  const retrySandbox = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const getCanonicalCell = useCallback(
    (cellKey) => (Object.prototype.hasOwnProperty.call(canonicalCells, cellKey) ? canonicalCells[cellKey] : null),
    [canonicalCells],
  );

  const runPublishedSql = useCallback(async (cellKey, filterParams, customSql) => {
    const spec = Object.prototype.hasOwnProperty.call(canonicalCells, cellKey) ? canonicalCells[cellKey] : null;
    if (!spec || spec.kind !== 'sql') {
      throw new Error('Unknown SQL cell');
    }
    const sqlToRun = typeof customSql === 'string' ? customSql : spec.sql;
    const res = await sendRpc('run_sql', {
      cellKey,
      sql: sqlToRun,
      params: filterParams || null,
    });
    const nextSource = noteCellSourceVersion('sqlCell', { sourceKind: 'local-duckdb', sql: sqlToRun });
    const override = {
      sql: sqlToRun,
      columns: res.columns || [],
      rows: res.rows || [],
      rowCount: res.rowCount ?? 0,
      executionTime: res.executionTime ?? null,
      run: { source: nextSource, truncated: Boolean(res.truncated) },
    };
    setRuntime((current) => (current?.nonce === nonce ? {
      ...current,
      sqlOverrides: { ...current.sqlOverrides, [cellKey]: override },
    } : current));
    return res;
  }, [canonicalCells, nonce, sendRpc]);

  const runPublishedPython = useCallback(async (cellKey, customCode) => {
    const spec = Object.prototype.hasOwnProperty.call(canonicalCells, cellKey) ? canonicalCells[cellKey] : null;
    if (!spec || spec.kind !== 'python') {
      throw new Error('Unknown Python cell');
    }
    const codeToRun = typeof customCode === 'string' ? customCode : spec.code;
    const res = await sendRpc('run_python', { cellKey, code: codeToRun, theme });
    const exitCode = res.exitCode ?? 0;
    const override = {
      code: codeToRun,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      exitCode,
      executionTime: res.executionTime ?? null,
      executionCount: res.executionCount ?? null,
      images: res.images || [],
      tableOutput: res.tableOutput || null,
      exportedTables: res.exportedTables || [],
      packages: res.packages || [],
      run: {
        source: noteCellSourceVersion('pythonCell', { code: codeToRun }),
        ...(exitCode !== 0 && { diagnostic: (res.stderr || 'Python exited with an error.').slice(0, 2000) }),
      },
    };
    setRuntime((current) => (current?.nonce === nonce ? {
      ...current,
      pythonOverrides: { ...current.pythonOverrides, [cellKey]: override },
    } : current));
    return res;
  }, [canonicalCells, nonce, sendRpc, theme]);

  const interruptPublishedPython = useCallback(async () => {
    try {
      await sendRpc('interrupt_python');
    } catch {
      // Ignore if session already ended
    }
  }, [sendRpc]);

  const resetPublishedCell = useCallback((cellKey) => {
    setRuntime((current) => {
      if (!current) return current;
      const nextSql = current.sqlOverrides && Object.prototype.hasOwnProperty.call(current.sqlOverrides, cellKey)
        ? Object.fromEntries(Object.entries(current.sqlOverrides).filter(([k]) => k !== cellKey))
        : current.sqlOverrides;
      const nextPy = current.pythonOverrides && Object.prototype.hasOwnProperty.call(current.pythonOverrides, cellKey)
        ? Object.fromEntries(Object.entries(current.pythonOverrides).filter(([k]) => k !== cellKey))
        : current.pythonOverrides;
      return {
        ...current,
        sqlOverrides: nextSql && Object.keys(nextSql).length ? nextSql : undefined,
        pythonOverrides: nextPy && Object.keys(nextPy).length ? nextPy : undefined,
      };
    });
  }, []);

  // Apply interactive SQL/Python overrides to the document tree so linked Chart/KPI/Filter blocks react live
  const effectiveDocument = useMemo(() => {
    if (!sqlOverrides && !pythonOverrides) return document;
    const visit = (node, path = '0') => {
      if (!node || typeof node !== 'object') return node;
      const cellKey = noteWasmCellKey(node, path);
      let next = node;
      if ((node.type === 'sqlCell' || node.type === 'evidenceCell') && sqlOverrides?.[cellKey]) {
        next = { ...node, attrs: { ...node.attrs, ...sqlOverrides[cellKey] } };
      } else if (node.type === 'pythonCell' && pythonOverrides?.[cellKey]) {
        next = { ...node, attrs: { ...node.attrs, ...pythonOverrides[cellKey] } };
      }
      if (Array.isArray(next.content)) {
        next = { ...next, content: next.content.map((child, idx) => visit(child, `${path}-${idx}`)) };
      }
      return next;
    };
    return visit(document, '0');
  }, [document, sqlOverrides, pythonOverrides]);

  const contextValue = useMemo(() => ({
    status,
    errorMessage,
    retrySandbox,
    getCanonicalCell,
    runPublishedSql,
    getSqlOverride: key => sqlOverrides?.[key],
    runPublishedPython,
    interruptPublishedPython,
    resetPublishedCell,
  }), [status, errorMessage, retrySandbox, getCanonicalCell, runPublishedSql, sqlOverrides, runPublishedPython, interruptPublishedPython, resetPublishedCell]);

  return (
    <NotePublishedSandboxContext.Provider value={contextValue}>
      {mounted && hasCompute && (
        <iframe
          key={iframeKey}
          ref={iframeRef}
          title="Published Memo WASM sandbox"
          sandbox="allow-scripts"
          style={{ display: 'none' }}
          aria-hidden="true"
        />
      )}
      {children(effectiveDocument)}
    </NotePublishedSandboxContext.Provider>
  );
}
