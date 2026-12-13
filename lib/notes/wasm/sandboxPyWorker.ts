import { PYTHON_CHECKPOINT_SOURCE } from './pythonCheckpointHarness';
import { loadPyodide, type PyodideInterface } from 'pyodide';
import * as arrow from 'apache-arrow';
import {
  PYTHON_HARNESS_SOURCE,
  PACKAGE_ALIASES,
  formatCleanTraceback,
  disambiguateColumnNames,
  normalizeArrowValueForPy,
} from '@memolab/ui/note-wasm-shared';
import type { PythonTableOutput, PythonVariableSummary, PyodideAssetBundle } from './sandboxProtocol';

declare const self: typeof globalThis & {
  importScripts: (...urls: string[]) => void;
  postMessage: (message: any, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent) => void) | null;
};

const LOCAL_PYODIDE_ORIGIN = 'https://pyodide-local.invalid/';

type PendingExportOutcome =
  | { ok: true; tableName: string; rowCount: number; columns: string[] }
  | { ok: false; error: string };

let pyodide: PyodideInterface | null = null;
let bootPromise: Promise<void> | null = null;
let executionCount = 0;
let userGlobals: any;
let missingNames: string[] = [];
let pendingSqlRequests = new Map<string, { resolve: (val: any) => void; reject: (err: Error) => void }>();
let pendingExportRequests = new Map<string, { resolve: (val: string) => void; reject: (err: Error) => void }>();
let pendingExports: Array<Promise<PendingExportOutcome>> = [];
let runQueue: Promise<void> = Promise.resolve();

function arrowScalarToJs(val: any, fieldType?: arrow.DataType): any {
  if (val === null || val === undefined) return undefined;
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
  if (val instanceof Date) return val.toISOString();
  if (fieldType && arrow.DataType.isDate(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : val;
  }
  if (fieldType && arrow.DataType.isTimestamp(fieldType) && typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(val);
    return Number.isFinite(d.getTime()) ? d.toISOString() : val;
  }
  if (typeof val === 'object') {
    if (typeof val.toJSON === 'function') return normalizeArrowValueForPy(val.toJSON());
    if (ArrayBuffer.isView(val)) return normalizeArrowValueForPy(Array.from(val as any));
    return normalizeArrowValueForPy(val);
  }
  return val;
}

function arrowIpcToColumnar(ipcBytes: Uint8Array): { columns: string[]; columnArrays: any[][]; rowCount: number } {
  const table = arrow.tableFromIPC(ipcBytes);
  const fields = table.schema.fields;
  const columns = fields.map((f) => f.name);
  const columnArrays: any[][] = new Array(columns.length);
  for (let c = 0; c < columns.length; c++) {
    const col = table.getChildAt(c);
    const arr: any[] = new Array(table.numRows);
    for (let i = 0; i < table.numRows; i++) {
      arr[i] = col ? arrowScalarToJs(col.get(i), fields[c].type) : undefined;
    }
    columnArrays[c] = arr;
  }
  return { columns, columnArrays, rowCount: table.numRows };
}

function columnarToArrowIpc(columns: string[], columnArrays: any[][]): { ipcBytes: Uint8Array; columns: string[] } {
  if (!columns.length) {
    throw new Error('Cannot export a table with no columns');
  }
  const safeColumns = disambiguateColumnNames(columns);
  const vectors: Record<string, arrow.Vector> = {};
  for (let c = 0; c < safeColumns.length; c++) {
    const name = safeColumns[c];
    const values = columnArrays[c] || [];
    let hasString = false;
    let hasNumber = false;
    let hasBool = false;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v === null || v === undefined) continue;
      if (typeof v === 'boolean') hasBool = true;
      else if (typeof v === 'number') {
        if (Number.isFinite(v)) hasNumber = true;
      } else {
        hasString = true;
        break;
      }
    }
    if (hasString || (!hasNumber && !hasBool)) {
      const normalized = values.map((v) => {
        if (v === null || v === undefined) return null;
        if (v instanceof Date) return v.toISOString();
        if (typeof v === 'object') return JSON.stringify(v);
        return String(v);
      });
      vectors[name] = arrow.vectorFromArray(normalized, new arrow.Utf8());
    } else if (hasBool && !hasNumber) {
      const normalized = values.map((v) => (v === null || v === undefined ? null : Boolean(v)));
      vectors[name] = arrow.vectorFromArray(normalized, new arrow.Bool());
    } else {
      const normalized = values.map((v) => {
        if (v === null || v === undefined) return null;
        const num = Number(v);
        return Number.isFinite(num) ? num : null;
      });
      vectors[name] = arrow.vectorFromArray(normalized, new arrow.Float64());
    }
  }
  const table = new arrow.Table(vectors);
  return { ipcBytes: arrow.tableToIPC(table, 'stream'), columns: safeColumns };
}

function postStatus(status: 'booting' | 'installing' | 'ready' | 'running' | 'error', detail?: string) {
  self.postMessage({ type: 'status', status, detail });
}

interface CellAnalysis {
  allImports: string[];
  missingImports: string[];
  syncSqlTargets: string[];
}

function analyzeCell(code: string): CellAnalysis {
  if (!pyodide) return { allImports: [], missingImports: [], syncSqlTargets: [] };
  const analyzeFn = pyodide.globals.get('_memolab_analyze_cell');
  let rawPy: any = null;
  try {
    rawPy = analyzeFn(code);
    const parsed = rawPy.toJs({ dict_converter: Object.fromEntries }) as {
      allImports?: string[];
      missingImports?: string[];
      syncSqlTargets?: string[];
    };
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

async function ensurePackagesForCell(analysis: CellAnalysis): Promise<string[]> {
  if (!pyodide) return [];
  const allPackages = analysis.allImports.map((mod) => PACKAGE_ALIASES[mod] || mod);
  const toInstall = analysis.missingImports.map((mod) => PACKAGE_ALIASES[mod] || mod);
  if (toInstall.length === 0) return allPackages;

  const lockPackages = ((pyodide as any)._api?.lockfile_packages || {}) as Record<string, unknown>;
  const lockNormalized = new Map<string, string>();
  for (const key of Object.keys(lockPackages)) {
    lockNormalized.set(key.toLowerCase(), key);
  }

  const pyodidePkgs: string[] = [];
  const micropipPkgs: string[] = [];
  for (const pkg of toInstall) {
    const match = lockNormalized.get(pkg.toLowerCase());
    if (match) pyodidePkgs.push(match);
    else micropipPkgs.push(pkg);
  }

  if (pyodidePkgs.length > 0) {
    postStatus('installing', `Loading ${pyodidePkgs.join(', ')}…`);
    await pyodide.loadPackage(pyodidePkgs);
  }
  if (micropipPkgs.length > 0) {
    postStatus('installing', `Installing ${micropipPkgs.join(', ')}…`);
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

async function flushPendingExports() {
  if (pendingExports.length === 0) return;
  await Promise.all(pendingExports);
}

async function fetchSqlForBridge(queryOrTable: string): Promise<{ columns: string[]; columnArrays: any[][]; rowCount: number }> {
  await flushPendingExports();
  const id = `pysql_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const ipcBytes: Uint8Array = await new Promise((resolve, reject) => {
    pendingSqlRequests.set(id, { resolve, reject });
    self.postMessage({ type: 'bridge_sql', id, queryOrTable });
  });
  return arrowIpcToColumnar(ipcBytes);
}

function collectExecutionState(instance: PyodideInterface) {
  const collectVariables = instance.globals.get('_memolab_collect_variables');
  const collectCheckpoint = instance.globals.get('_memolab_checkpoint');
  let variables: PythonVariableSummary[] = [];
  try {
    if (typeof collectVariables === 'function') {
      const summary = collectVariables(userGlobals);
      try {
        variables = summary.toJs({ dict_converter: Object.fromEntries });
      } finally {
        summary?.destroy?.();
      }
    }
    if (typeof collectCheckpoint !== 'function') {
      return { variables, missingNames };
    }
    const { bindings, liveOnly, complete, missingNames: missing } = JSON.parse(
      collectCheckpoint(userGlobals, missingNames),
    );
    missingNames = missing;
    return {
      variables,
      checkpoint: { version: 1 as const, bindings, liveOnly, executionCount },
      checkpointComplete: complete,
      missingNames,
    };
  } catch {
    return { variables, missingNames };
  } finally {
    collectCheckpoint?.destroy?.();
    collectVariables?.destroy?.();
  }
}

async function executeRunPython(msg: any) {
  const start = performance.now();
  if (bootPromise) {
    await bootPromise.catch(() => {});
  }
  if (!pyodide) {
    self.postMessage({ type: 'reply', id: msg.id, ok: false, error: 'Python runtime is not initialized' });
    return;
  }

  const code = String(msg.code || '');
  const theme = msg.theme === 'light' ? 'light' : 'dark';
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  let packages: string[] = [];

  try {
    postStatus('running');
    if (msg.checkpoint) {
      const restore = pyodide.globals.get('_memolab_restore_checkpoint');
      try {
        restore?.(userGlobals, msg.checkpoint.bindings);
        missingNames = msg.checkpoint.liveOnly;
        executionCount = msg.checkpoint.executionCount;
      } finally {
        restore?.destroy?.();
      }
    }

    const analysis = analyzeCell(code);
    packages = await ensurePackagesForCell(analysis);
    postStatus('running');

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
          // Leave missing targets to raise a clean error if actually invoked at runtime
        }
      }
    } finally {
      cacheMap.destroy?.();
    }

    pendingExports = [];
    const preImportMpl = packages.some((p) => ['matplotlib', 'seaborn'].includes(p.toLowerCase()));
    await pyodide.runPythonAsync(`
_memolab_exported_in_run.clear()
_memolab_captured_images.clear()
${preImportMpl ? 'import matplotlib\n' : ''}_memolab_configure_matplotlib(${JSON.stringify(theme)})
`);

    pyodide.setStdout({ batched: (line: string) => stdoutChunks.push(line) });
    pyodide.setStderr({ batched: (line: string) => stderrChunks.push(line) });

    let exitCode = 0;
    let tableOutput: PythonTableOutput | null = null;
    const execCellFn = pyodide.globals.get('_memolab_exec_cell');
    try {
      await execCellFn(code, userGlobals, theme);

      const extractTableFn = pyodide.globals.get('_memolab_extract_table_output');
      const lastExpr = userGlobals.get('__memolab_last_expr__');
      try {
        const extractedTable = extractTableFn(lastExpr);
        try {
          if (extractedTable && typeof extractedTable.toJs === 'function') {
            tableOutput = extractedTable.toJs({ dict_converter: Object.fromEntries });
          } else if (lastExpr !== null && lastExpr !== undefined && stdoutChunks.length === 0) {
            const reprStr = await pyodide.runPythonAsync(
              'repr(__memolab_last_expr__) if __memolab_last_expr__ is not None else ""',
              { globals: userGlobals },
            );
            if (reprStr) stdoutChunks.push(String(reprStr));
          }
        } finally {
          extractedTable?.destroy?.();
        }
      } finally {
        extractTableFn?.destroy?.();
        lastExpr?.destroy?.();
      }
    } catch (pyErr: any) {
      exitCode = 1;
      stderrChunks.push(formatCleanTraceback(pyErr));
    } finally {
      execCellFn?.destroy?.();
      const cacheToClear = pyodide.globals.get('_memolab_table_cache');
      try {
        cacheToClear.clear();
      } finally {
        cacheToClear?.destroy?.();
      }
    }

    const exportOutcomes = pendingExports.length > 0 ? await Promise.all(pendingExports) : [];
    pendingExports = [];
    const exportedTables: Array<{ name: string; rowCount: number; columns: Array<{ name: string; type: string; duckType: string }> }> = [];
    for (const outcome of exportOutcomes) {
      if (outcome.ok) {
        exportedTables.push({
          name: outcome.tableName,
          rowCount: outcome.rowCount,
          columns: outcome.columns.map((c) => ({ name: c, type: 'unknown', duckType: 'ARROW' })),
        });
      } else if ('error' in outcome) {
        exitCode = 1;
        stderrChunks.push(outcome.error);
      }
    }

    const imagesPy = pyodide.globals.get('_memolab_captured_images');
    let images: string[] = [];
    try {
      images = imagesPy.toJs();
    } finally {
      imagesPy?.destroy?.();
    }

    executionCount += 1;
    const state = collectExecutionState(pyodide);
    postStatus('ready');
    self.postMessage({
      type: 'reply',
      id: msg.id,
      ok: true,
      data: {
        stdout: stdoutChunks.join('\n'),
        stderr: stderrChunks.join('\n'),
        exitCode,
        executionTime: Math.round(performance.now() - start),
        executionCount,
        images,
        packages,
        tableOutput,
        exportedTables,
        ...state,
      },
    });
  } catch (err: any) {
    pendingExports = [];
    executionCount += 1;
    const state = collectExecutionState(pyodide);
    postStatus('ready');
    self.postMessage({
      type: 'reply',
      id: msg.id,
      ok: true,
      data: {
        stdout: stdoutChunks.join('\n'),
        stderr: stderrChunks.concat(formatCleanTraceback(err)).join('\n'),
        exitCode: 1,
        executionTime: Math.round(performance.now() - start),
        executionCount,
        images: [],
        packages,
        tableOutput: null,
        exportedTables: [],
        ...state,
      },
    });
  }
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'bridge_sql_reply') {
    const pending = pendingSqlRequests.get(msg.id);
    if (!pending) return;
    pendingSqlRequests.delete(msg.id);
    if (msg.ok) pending.resolve(new Uint8Array(msg.ipcBytes));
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

  if (msg.type === 'boot') {
    bootPromise = (async () => {
      try {
        postStatus('booting', 'Starting Python WASM runtime…');
        const assets = msg.assets as PyodideAssetBundle;
        const isSelfHosted = assets.asmJsBytes && assets.asmJsBytes.byteLength > 0;
        let instance: PyodideInterface;
        if (isSelfHosted) {
          const asmBlobUrl = URL.createObjectURL(new Blob([assets.asmJsBytes], { type: 'application/javascript' }));
          self.importScripts(asmBlobUrl);
          URL.revokeObjectURL(asmBlobUrl);

          const wasmBlob = new Blob([assets.wasmBytes], { type: 'application/wasm' });
          const stdlibBlob = new Blob([assets.stdlibBytes], { type: 'application/zip' });
          const origFetch = self.fetch.bind(self);
          self.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (url === `${LOCAL_PYODIDE_ORIGIN}pyodide.asm.wasm`) {
              return Promise.resolve(new Response(wasmBlob, { status: 200, headers: { 'Content-Type': 'application/wasm' } }));
            }
            if (url === `${LOCAL_PYODIDE_ORIGIN}python_stdlib.zip`) {
              return Promise.resolve(new Response(stdlibBlob, { status: 200, headers: { 'Content-Type': 'application/zip' } }));
            }
            return origFetch(input, init);
          };

          instance = await loadPyodide({
            indexURL: LOCAL_PYODIDE_ORIGIN,
            stdLibURL: `${LOCAL_PYODIDE_ORIGIN}python_stdlib.zip`,
            lockFileContents: JSON.parse(assets.lockJsonText),
            packageBaseUrl: assets.packageBaseUrl,
          });
        } else {
          instance = await loadPyodide({
            indexURL: assets.packageBaseUrl,
            packageBaseUrl: assets.packageBaseUrl,
          });
        }

        // Wire JS bridge callbacks before running bootstrap
        (instance as any).globals.set('_memolab_js_sql', async (queryOrTable: string) => {
          const result = await fetchSqlForBridge(queryOrTable);
          return instance.toPy(result);
        });

        (instance as any).globals.set('_memolab_js_export', (tableName: string, colsPy: any, arraysPy: any, rowCount: number) => {
          const cols: string[] = colsPy.toJs();
          const arrays: any[][] = arraysPy.toJs();
          colsPy?.destroy?.();
          arraysPy?.destroy?.();
          const { ipcBytes, columns: safeColumns } = columnarToArrowIpc(cols, arrays);
          const id = `pyexp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const transfer = ipcBytes.slice().buffer;
          const ack = new Promise<PendingExportOutcome>((resolve) => {
            pendingExportRequests.set(id, {
              resolve: (resolvedTableName: string) =>
                resolve({ ok: true, tableName: resolvedTableName || tableName, rowCount, columns: safeColumns }),
              reject: (err: Error) => resolve({ ok: false, error: err.message || String(err) }),
            });
          });
          pendingExports.push(ack);
          self.postMessage({ type: 'bridge_export', id, tableName, rowCount, ipcBytes: transfer }, [transfer]);
        });

        await instance.runPythonAsync(PYTHON_HARNESS_SOURCE + PYTHON_CHECKPOINT_SOURCE);
        userGlobals = instance.runPython("dict(note=note, __name__='__main__')");
        pyodide = instance;
        postStatus('ready');
        self.postMessage({ type: 'reply', id: msg.id, ok: true, data: { ready: true } });
      } catch (err: any) {
        postStatus('error', err?.message || 'Pyodide boot failed');
        self.postMessage({ type: 'reply', id: msg.id, ok: false, error: err?.message || String(err) });
      }
    })();
    await bootPromise;
    return;
  }

  if (msg.type === 'run_python') {
    const task = runQueue.then(() =>
      executeRunPython(msg).catch((err: any) => {
        postStatus('ready');
        self.postMessage({
          type: 'reply',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err || 'Python worker execution failed'),
        });
      }),
    );
    runQueue = task.catch(() => {});
    await task;
  }
};
