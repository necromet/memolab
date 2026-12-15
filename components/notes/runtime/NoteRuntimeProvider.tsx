import { revealNoteTarget } from '@memolab/ui/note-tabs';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/react';
import { buildNoteSqlFilterParams, useNoteBiContext } from '@memolab/ui/note-bi-context';
import {
  datasetSourceCacheVersion,
  externalDatasetCacheVersion,
  fetchExternalDatasetFile,
  isDatasetStorageSource,
  isExternalDatasetSource,
  type DatasetStorageSource,
  type ExternalDatasetSource,
} from '../../../lib/notes/datasetStorage';
import { fetchDatasetOriginal } from '../../../services/noteArtifactImports';
import {
  buildNoteDependencyGraph,
  computeStaleBlocks,
  getTopologicalRunOrder,
  sanitizeTableIdentifier,
  type NoteDependencyGraph,
} from '../../../lib/notes/wasm/noteDag';
import {
  findAttachableDatasetArtifacts,
  findMissingReferencedTables,
  type AttachableDatasetArtifact,
} from '../../../lib/notes/wasm/duckDbDiagnostics';
import {
  createDatasetSourceVersion,
  deleteLocalDatasetBytes,
  deleteLocalDatasetVersion,
  hasLocalDatasetBytes,
  loadLocalDatasetBytes,
  loadLocalDatasetSource,
  normalizeDatasetFileForIngest,
  saveLocalDatasetBytes,
  saveLocalDatasetSource,
} from '../../../lib/notes/wasm/noteDatasetStore';
import {
  emptyKernelSnapshot,
  NoteKernelCapacityError,
  NoteKernelRegistry,
  type NoteKernelSession,
  type KernelSnapshot,
} from '../../../lib/notes/wasm/noteKernelRegistry';
import type {
  DatasetMetadata,
  SqlExecutionResult,
  SqlParamValue,
  TableCatalogEntry,
} from '../../../lib/notes/wasm/sandboxProtocol';

export interface NoteRuntimeContextValue extends Omit<KernelSnapshot, 'liveTables'> {
  noteId: string;
  tables: TableCatalogEntry[];
  capacityIssue: string;
  sessions: ReturnType<NoteKernelRegistry['list']>;
  endSession: (id: string) => Promise<void>;
  acknowledgePython: (blockId: string, id: number) => boolean;
  acknowledgeSql: (blockId: string, id: number) => boolean;
  invalidatePython: (blockId: string) => void;
  inspectorTrigger: React.RefObject<HTMLButtonElement | null>;
  dag: NoteDependencyGraph;
  staleBlockIds: Set<string>;
  readerMode: boolean;
  setReaderMode: (next: boolean) => void;
  inspectorOpen: boolean;
  setInspectorOpen: (next: boolean) => void;
  missingLocalDatasets: Set<string>;
  missingReferencedTables: Map<string, string[]>;
  attachableDatasetArtifacts: AttachableDatasetArtifact[];
  hasComputeBlocks: boolean;
  paused: boolean;
  observeChart: (blockId: string) => () => void;
  chartPreparation: (blockId: string) => 'loading' | 'failed' | undefined;
  ingestDatasetFile: (file: File, apply: ApplyDataset, options?: DatasetIngestOptions) => Promise<VersionedDataset>;
  replaceDatasetFile: (ref: DatasetIdentity, file: File, apply: ApplyDataset, options?: DatasetIngestOptions) => Promise<VersionedDataset>;
  dropDataset: (datasetId: string, tableName: string) => Promise<void>;
  renameDatasetTable: (fromTableName: string, toTableName: string) => Promise<boolean>;
  loadArtifactAsDataset: (artifact: AttachableDatasetArtifact, preferredTableName?: string) => Promise<boolean>;
  getDistinctColumnValues: (tableOrQueryName: string, column: string, limit?: number) => Promise<string[]>;
  runDependentCellsForTable: (tableName: string) => Promise<void>;
  runSqlCell: (
    blockId: string,
    sql: string,
    options?: { registerAs?: string; maxRows?: number; params?: Record<string, SqlParamValue>; source?: string },
  ) => Promise<SqlExecutionResult>;
  runPythonCell: (blockId: string, code: string, source: string) => Promise<void>;
  interruptPython: () => Promise<void>;
  restartPython: () => Promise<void>;
  registerCellRunner: (blockId: string, fn: () => Promise<void>) => () => void;
  runAllCells: () => Promise<void>;
  runStaleCells: () => Promise<void>;
  markBlockEdited: (blockId: string) => void;
  focusBlock: (blockId: string) => void;
  getFilterParams: () => Record<string, SqlParamValue>;
}

const NoteRuntimeContext = createContext<NoteRuntimeContextValue | null>(null);

export function useNoteRuntime(): NoteRuntimeContextValue | null {
  return useContext(NoteRuntimeContext);
}

interface DatasetIdentity {
  datasetId: string;
  tableName: string;
  sourceVersion?: string;
  storageSource?: DatasetStorageSource;
  externalSource?: ExternalDatasetSource;
}
type DatasetIngestOptions = {
  storageSource?: DatasetStorageSource;
  externalSource?: ExternalDatasetSource;
  signal?: AbortSignal;
  tableName?: string;
};
type VersionedDataset = DatasetMetadata & {
  sourceVersion: string;
  storageSource: DatasetStorageSource | null;
  externalSource: ExternalDatasetSource | null;
  shareExternalSource?: boolean;
};
type ApplyDataset = (metadata: VersionedDataset) => boolean;

interface DatasetRef extends DatasetIdentity {
  blockId: string;
  fileName: string;
  byteSize: number;
  profile: Array<{ name: string; type: any; duckType: string }>;
  rowCount: number;
}

const datasetIdentityKey = ({ datasetId, tableName, sourceVersion, storageSource, externalSource }: DatasetIdentity) =>
  JSON.stringify([datasetId, tableName, sourceVersion, storageSource?.artifactId, storageSource?.versionId, externalSource?.url]);

function chartDatasetKeys(dag: NoteDependencyGraph, datasets: Map<string, string>, blockId: string) {
  const keys = new Set<string>();
  const visited = new Set<string>();
  const pending = [blockId];
  for (const id of pending) {
    if (visited.has(id)) continue;
    visited.add(id);
    const key = datasets.get(id);
    if (key) keys.add(key);
    for (const dependency of dag.dependenciesByBlock.get(id) ?? []) pending.push(dependency);
  }
  return [...keys];
}

function unregisterDatasetTable(session: NoteKernelSession, tableName: string) {
  for (const [key, dataset] of session.registeredDatasets) {
    if (dataset.tableName === tableName) session.registeredDatasets.delete(key);
  }
}

function queueDatasetWork<T>(session: NoteKernelSession, action: () => Promise<T>) {
  const result = session.hydration.catch(() => {}).then(action);
  session.hydration = result.then(() => {}, () => {});
  return result;
}

function extractDatasetRefs(doc: any): DatasetRef[] {
  const refs: DatasetRef[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'datasetCard' && node.attrs?.datasetId && node.attrs?.tableName) {
      refs.push({
        datasetId: String(node.attrs.datasetId),
        tableName: String(node.attrs.tableName),
        sourceVersion: typeof node.attrs.sourceVersion === 'string' ? node.attrs.sourceVersion : undefined,
        storageSource: isDatasetStorageSource(node.attrs.storageSource) ? node.attrs.storageSource : undefined,
        externalSource: isExternalDatasetSource(node.attrs.externalSource) ? node.attrs.externalSource : undefined,
        blockId: String(node.attrs.blockId || ''),
        fileName: String(node.attrs.fileName || 'dataset.csv'),
        byteSize: Number(node.attrs.byteSize || 0),
        profile: Array.isArray(node.attrs.profile) ? node.attrs.profile : [],
        rowCount: Number(node.attrs.rowCount || 0),
      });
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return refs;
}

function documentHasComputeBlocks(doc: any): boolean {
  let found = false;
  const visit = (node: any) => {
    if (found || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (['datasetCard', 'sqlCell', 'evidenceCell', 'pythonCell'].includes(node.type)) {
      found = true;
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return found;
}

export const NoteRuntimeProvider: React.FC<{
  noteId: string;
  registry: NoteKernelRegistry;
  noteTitle: string;
  editor: Editor | null;
  document: any;
  paused?: boolean;
  children: React.ReactNode;
}> = ({ noteId, registry, noteTitle, editor, document: doc, paused = false, children }) => {
  const isPaused = Boolean(paused);
  const biContext = useNoteBiContext();
  const runnersRef = useRef(new Map<string, () => Promise<void>>());
  const distinctCacheRef = useRef(new Map<string, string[]>());
  const distinctInFlightRef = useRef(new Map<string, Promise<string[]>>());
  const activeAutoDepsRef = useRef(new Set<string>());
  const inspectorTrigger = useRef<HTMLButtonElement>(null);
  const backgroundPreparation = useRef<AbortController | null>(null);
  const failedPreparation = useRef(new Set<string>());
  const [preparationFailures, setPreparationFailures] = useState<ReadonlySet<string>>(failedPreparation.current);
  const [preparingDataset, setPreparingDataset] = useState<string>();
  const [visibleCharts, setVisibleCharts] = useState<ReadonlySet<string>>(() => new Set());
  const [missingLocalDatasets, setMissingLocalDatasets] = useState<Set<string>>(() => new Set());
  const [readerMode, setReaderMode] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [capacityIssue, setCapacityIssue] = useState('');
  const version = useSyncExternalStore(registry.subscribe, registry.getVersion, registry.getVersion);
  const session = registry.get(noteId);
  const snapshot = session?.snapshot ?? emptyKernelSnapshot;
  const { liveTables } = snapshot;

  useEffect(() => registry.attach(noteId), [registry, noteId]);
  useEffect(() => { registry.setTitle(noteId, noteTitle); }, [registry, noteId, noteTitle]);

  const getSession = useCallback(() => {
    backgroundPreparation.current?.abort();
    try {
      const current = registry.acquire(noteId);
      setCapacityIssue('');
      current.runtime.setTheme(globalThis.document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      return current;
    } catch (error) {
      if (error instanceof NoteKernelCapacityError) {
        setCapacityIssue(error.message);
        setInspectorOpen(true);
      }
      throw error;
    }
  }, [registry, noteId]);

  const datasetRefs = useMemo(() => extractDatasetRefs(doc), [doc]);
  const latestDatasetRefs = useRef(datasetRefs);
  latestDatasetRefs.current = datasetRefs;
  const hasComputeBlocks = useMemo(() => documentHasComputeBlocks(doc), [doc]);
  const dag = useMemo(() => buildNoteDependencyGraph(doc), [doc]);
  const chartDatasets = useMemo(() => {
    const datasets = new Map(datasetRefs.map(ref => [ref.blockId, datasetIdentityKey(ref)]));
    return new Map([...visibleCharts].map(blockId => [blockId, chartDatasetKeys(dag, datasets, blockId)]));
  }, [dag, datasetRefs, visibleCharts]);
  // Keep the queue stable when an unrelated editor transaction recreates the document.
  const visibleDatasetKeys = JSON.stringify([...new Set([...chartDatasets.values()].flat())].sort());
  const observeChart = useCallback((blockId: string) => {
    setVisibleCharts(previous => new Set([...previous, blockId]));
    return () => setVisibleCharts(previous => {
      const next = new Set(previous);
      next.delete(blockId);
      return next;
    });
  }, []);
  const chartPreparation = (blockId: string) => {
    const keys = chartDatasets.get(blockId);
    if (keys?.some(key => preparationFailures.has(key))) return 'failed';
    if (preparingDataset && keys?.includes(preparingDataset)) return 'loading';
    return undefined;
  };

  // Merge live DuckDB tables with static document metadata so autocomplete works even before DuckDB boots
  const tables = useMemo<TableCatalogEntry[]>(() => {
    const byName = new Map<string, TableCatalogEntry>();
    for (const ref of datasetRefs) {
      byName.set(ref.tableName, {
        name: ref.tableName,
        source: 'dataset',
        blockId: ref.blockId,
        rowCount: ref.rowCount,
        columns: ref.profile.map((c) => ({
          name: c.name,
          type: c.type || 'unknown',
          duckType: c.duckType || 'VARCHAR',
        })),
      });
    }
    for (const entry of biContext.namedQueries.values()) {
      if (entry.queryName && !byName.has(entry.queryName)) {
        byName.set(entry.queryName, {
          name: entry.queryName,
          source: 'sql',
          blockId: entry.blockId || undefined,
          rowCount: entry.rowCount ?? null,
          columns: (entry.columns || []).map((c: string) => ({ name: c, type: 'unknown', duckType: 'ANY' })),
        });
      }
    }
    for (const live of liveTables) {
      const existing = byName.get(live.name);
      byName.set(live.name, {
        ...live,
        blockId: existing?.blockId || live.blockId,
      });
    }
    return Array.from(byName.values());
  }, [datasetRefs, biContext.namedQueries, liveTables]);

  const missingReferencedTables = useMemo(() => {
    const known = new Set<string>();
    for (const tbl of tables) known.add(tbl.name.toLowerCase());
    for (const tblName of dag.producersByTable.keys()) known.add(tblName.toLowerCase());
    return findMissingReferencedTables(doc, known);
  }, [doc, tables, dag]);

  const attachableDatasetArtifacts = useMemo(
    () => findAttachableDatasetArtifacts(doc),
    [doc],
  );

  const staleBlockIds = useMemo(
    () => computeStaleBlocks(dag, {
      blockRunEpoch: session?.blockRunEpoch ?? new Map(),
      tableUpdatedEpoch: session?.tableUpdatedEpoch ?? new Map(),
      dirtySourceBlocks: session?.dirtySourceBlocks ?? new Set(),
    }),
    [dag, session, version],
  );

  const datasetReferences = useMemo(() => new Set(datasetRefs.map(datasetIdentityKey)), [datasetRefs]);
  useEffect(() => {
    if (session) session.datasetReferences = datasetReferences;
  }, [session, datasetReferences]);

  const hydrateDatasets = useCallback((current: NoteKernelSession, keys?: ReadonlySet<string>) => queueDatasetWork(current, async () => {
    const missing = new Set<string>();
    // A queued query can start after a replacement has updated the editor.
    const refs = editor && !editor.isDestroyed ? extractDatasetRefs(editor.getJSON()) : latestDatasetRefs.current;
    const activeTableNames = new Set(refs.map((r) => r.tableName.toLowerCase()));
    for (const [registeredKey, entry] of [...current.registeredDatasets.entries()]) {
      if (!activeTableNames.has(entry.tableName.toLowerCase())) {
        current.registeredDatasets.delete(registeredKey);
        await current.runtime.dropTable(entry.tableName).catch(() => {});
      }
    }
    for (const ref of refs) {
      const key = datasetIdentityKey(ref);
      if ((keys && !keys.has(key)) || current.registeredDatasets.has(key)) continue;
      const isCurrent = () => !editor || (!editor.isDestroyed && extractDatasetRefs(editor.getJSON()).some(candidate => datasetIdentityKey(candidate) === key));
      const assertCurrent = () => {
        if (!isCurrent()) throw new Error('The dataset changed while loading. Run the cell again.');
      };
      assertCurrent();
      const cached = await loadLocalDatasetBytes(noteId, ref.datasetId, ref.sourceVersion);
      let bytes: Uint8Array | undefined = cached?.bytes;
      let durable = Boolean(cached && cached.storage !== 'memory');
      assertCurrent();
      if (!bytes && (ref.storageSource || ref.externalSource)) {
        const version = ref.storageSource
          ? datasetSourceCacheVersion(ref.storageSource)
          : externalDatasetCacheVersion(ref.externalSource!);
        const controller = new AbortController();
        const abortStaleRead = () => { if (!isCurrent()) controller.abort(); };
        const abortRead = () => controller.abort();
        editor?.on('update', abortStaleRead);
        editor?.on('destroy', abortRead);
        try {
          const cachedSource = await loadLocalDatasetSource(noteId, ref.datasetId, version);
          assertCurrent();
          const file = ref.storageSource
            ? (cachedSource?.file.size === ref.byteSize
                ? cachedSource.file
                : await fetchDatasetOriginal(noteId, ref.storageSource, ref.fileName, ref.byteSize, controller.signal))
            : (cachedSource?.file
                ? cachedSource.file
                : await fetchExternalDatasetFile(ref.externalSource!, undefined, controller.signal));
          assertCurrent();
          const normalized = await normalizeDatasetFileForIngest(file);
          assertCurrent();
          const staged = await current.runtime.ingestDataset({ tableName: ref.tableName, ...normalized, stageOnly: true });
          assertCurrent();
          bytes = staged.parquetBytes;
          durable = await saveLocalDatasetBytes(noteId, ref.datasetId, bytes, ref.sourceVersion) !== 'memory';
          if (durable && cachedSource) void deleteLocalDatasetVersion(noteId, ref.datasetId, version).catch(() => {});
        } catch (error) {
          assertCurrent();
          throw error;
        } finally {
          editor?.off('update', abortStaleRead);
          editor?.off('destroy', abortRead);
        }
      }
      if (!bytes) {
        missing.add(ref.datasetId);
        const stale = [...current.registeredDatasets.values()].some(dataset => dataset.tableName === ref.tableName);
        if (stale) {
          await current.runtime.dropTable(ref.tableName);
          unregisterDatasetTable(current, ref.tableName);
        }
        continue;
      }
      assertCurrent();
      await current.runtime.registerParquet(ref.tableName, bytes);
      unregisterDatasetTable(current, ref.tableName);
      if (!isCurrent()) {
        await current.runtime.dropTable(ref.tableName);
        assertCurrent();
      }
      current.registeredDatasets.set(key, { tableName: ref.tableName, durable });
      if (failedPreparation.current.has(key)) {
        failedPreparation.current.delete(key);
        setPreparationFailures(new Set(failedPreparation.current));
      }
    }
    setMissingLocalDatasets(previous => {
      if (!keys) return missing;
      const next = new Set(previous);
      for (const ref of refs) {
        if (!keys.has(datasetIdentityKey(ref))) continue;
        if (missing.has(ref.datasetId)) next.add(ref.datasetId);
        else next.delete(ref.datasetId);
      }
      return next;
    });
  }), [editor, noteId]);

  const foregroundBusy = session?.busy ?? false;
  useEffect(() => {
    if (!editor || isPaused || foregroundBusy) return;
    const keys: string[] = JSON.parse(visibleDatasetKeys);
    if (!keys.length) return;

    const controller = new AbortController();
    backgroundPreparation.current = controller;
    const prepare = async () => {
      for (const key of keys) {
        if (controller.signal.aborted) return;
        if (failedPreparation.current.has(key)) continue;
        const ref = latestDatasetRefs.current.find(dataset => datasetIdentityKey(dataset) === key);
        if (!ref?.storageSource) continue;
        const version = datasetSourceCacheVersion(ref.storageSource);
        try {
          if (await hasLocalDatasetBytes(noteId, ref.datasetId, ref.sourceVersion)) continue;
          const cachedSource = await loadLocalDatasetSource(noteId, ref.datasetId, version);
          if (cachedSource?.file.size === ref.byteSize) continue;
          controller.signal.throwIfAborted();
          setPreparingDataset(key);
          const file = await fetchDatasetOriginal(noteId, ref.storageSource, ref.fileName, ref.byteSize, controller.signal);
          controller.signal.throwIfAborted();
          await saveLocalDatasetSource(noteId, ref.datasetId, version, file);
        } catch {
          if (!controller.signal.aborted) {
            failedPreparation.current.add(key);
            setPreparationFailures(new Set(failedPreparation.current));
          }
        } finally {
          setPreparingDataset(previous => previous === key ? undefined : previous);
        }
      }
    };
    // Yield to the initial memo paint, and to an explicit Run started in that frame.
    const timer = window.setTimeout(() => void prepare(), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (backgroundPreparation.current === controller) backgroundPreparation.current = null;
    };
  }, [editor, foregroundBusy, isPaused, noteId, visibleDatasetKeys]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const missing = new Set<string>();
      for (const ref of datasetRefs) {
        if (ref.storageSource || ref.externalSource) continue;
        if (!await hasLocalDatasetBytes(noteId, ref.datasetId, ref.sourceVersion)) missing.add(ref.datasetId);
      }
      if (!cancelled) setMissingLocalDatasets(missing);
    })();
    return () => { cancelled = true; };
  }, [datasetRefs, noteId]);

  const commitDataset = useCallback(async (current: NoteKernelSession, tableName: string, file: File, apply: ApplyDataset, previous?: DatasetIdentity, options?: DatasetIngestOptions) => {
    const { storageSource = null, externalSource = null, signal } = options ?? {};
    signal?.throwIfAborted();
    const sourceVersion = createDatasetSourceVersion();
    const normalized = await normalizeDatasetFileForIngest(file);
    signal?.throwIfAborted();
    const { metadata, parquetBytes } = await current.runtime.ingestDataset({ tableName, ...normalized, stageOnly: true });
    const next: VersionedDataset = {
      ...metadata,
      datasetId: previous?.datasetId ?? metadata.datasetId,
      sourceVersion,
      storageSource,
      externalSource,
      shareExternalSource: externalSource ? true : undefined,
      byteSize: file.size,
    };
    try {
      signal?.throwIfAborted();
      const [storage] = await Promise.all([
        saveLocalDatasetBytes(noteId, next.datasetId, parquetBytes, sourceVersion),
        storageSource || externalSource ? undefined : saveLocalDatasetSource(noteId, next.datasetId, sourceVersion, file),
      ]);
      if (!storageSource && previous && storage === 'memory') {
        const prior = await loadLocalDatasetBytes(noteId, previous.datasetId, previous.sourceVersion);
        if (prior && prior.storage !== 'memory') throw new Error('The replacement snapshot could not be saved on this device.');
      }

      const hasLiveTable = current.snapshot.liveTables.some(table => table.name === tableName);
      const backup = hasLiveTable ? await current.runtime.exportParquet(tableName) : null;
      signal?.throwIfAborted();
      await current.runtime.registerParquet(tableName, parquetBytes);
      try {
        signal?.throwIfAborted();
        if (!apply(next)) throw new Error('The dataset card changed. Try again from the current memo.');
      } catch (error) {
        if (backup) await current.runtime.registerParquet(tableName, backup);
        else await current.runtime.dropTable(tableName);
        throw error;
      }

      unregisterDatasetTable(current, tableName);
      current.registeredDatasets.set(datasetIdentityKey(next), { tableName, durable: storage !== 'memory' });
      current.tableUpdatedEpoch.set(tableName.toLowerCase(), ++current.epoch);
      current.update();
      return next;
    } catch (error) {
      await deleteLocalDatasetVersion(noteId, next.datasetId, sourceVersion).catch(() => {});
      throw error;
    }
  }, [noteId]);

  const ingestDatasetFile = useCallback((file: File, apply: ApplyDataset, options?: DatasetIngestOptions) => {
    const current = getSession();
    return current.withWork(() => queueDatasetWork(current, async () => {
      const activeRefs = editor && !editor.isDestroyed ? extractDatasetRefs(editor.getJSON()) : datasetRefs;
      const existingNames = new Set(activeRefs.map((ref) => ref.tableName.toLowerCase()));
      const preferred = options?.tableName ? sanitizeTableIdentifier(options.tableName, '') : '';
      let tableName = preferred || sanitizeTableIdentifier(file.name, 'dataset');
      if (existingNames.has(tableName.toLowerCase())) {
        let index = 2;
        while (existingNames.has(`${tableName}_${index}`.toLowerCase())) index += 1;
        tableName = `${tableName}_${index}`;
      }
      return commitDataset(current, tableName, file, apply, undefined, options);
    }));
  }, [getSession, commitDataset, datasetRefs, editor]);

  const replaceDatasetFile = useCallback((ref: DatasetIdentity, file: File, apply: ApplyDataset, options?: DatasetIngestOptions) => {
    const current = getSession();
    return current.withWork(() => queueDatasetWork(current, () => commitDataset(current, ref.tableName, file, apply, ref, options)));
  }, [getSession, commitDataset]);

  const dropDataset = useCallback(async (datasetId: string, tableName: string) => {
    const current = registry.get(noteId);
    const drop = async () => {
      await deleteLocalDatasetBytes(noteId, datasetId);
      if (current) {
        unregisterDatasetTable(current, tableName);
        await current.runtime.dropTable(tableName).catch(() => {});
      }
    };
    if (current) await current.withWork(() => queueDatasetWork(current, drop));
    else await drop();
  }, [registry, noteId]);

  const getFilterParams = useCallback(
    (): Record<string, SqlParamValue> => buildNoteSqlFilterParams(biContext.filters),
    [biContext.filters],
  );

  const runSqlCell = useCallback(async (
    blockId: string,
    sql: string,
    options?: { registerAs?: string; maxRows?: number; params?: Record<string, SqlParamValue>; source?: string },
  ) => {
    const current = getSession();
    if (blockId && !activeAutoDepsRef.current.has(blockId)) {
      const deps = dag.dependenciesByBlock.get(blockId) || [];
      const missingUpstream = deps.filter((depId) => {
        const depNode = dag.nodes.get(depId);
        if (!depNode || (depNode.kind !== 'sql' && depNode.kind !== 'python')) return false;
        return !current.blockRunEpoch.has(depId) && runnersRef.current.has(depId);
      });
      if (missingUpstream.length > 0) {
        activeAutoDepsRef.current.add(blockId);
        try {
          const orderedUpstream = getTopologicalRunOrder(dag, missingUpstream);
          for (const depId of orderedUpstream) {
            if (current.signal.aborted) break;
            if (!current.blockRunEpoch.has(depId)) {
              await runnersRef.current.get(depId)?.();
            }
          }
        } finally {
          activeAutoDepsRef.current.delete(blockId);
        }
      }
    }
    const params = options?.params ?? getFilterParams();
    const revision = current.sourceRevisions.get(blockId);
    return current.runSql(blockId, async () => {
      await hydrateDatasets(current);
      current.duckDbMayHaveChanges = true;
      const result = await current.runtime.runSql({ sql, ...options, maxRows: options?.maxRows ?? 1000, params });
      const epoch = ++current.epoch;
      if (revision === current.sourceRevisions.get(blockId)) {
        current.blockRunEpoch.set(blockId, epoch);
        current.dirtySourceBlocks.delete(blockId);
      }
      if (options?.registerAs) current.tableUpdatedEpoch.set(sanitizeTableIdentifier(options.registerAs).toLowerCase(), epoch);
      current.update();
      return result;
    }, options?.source);
  }, [dag, getSession, getFilterParams, hydrateDatasets]);

  const getDistinctColumnValues = useCallback(async (
    tableOrQueryName: string,
    column: string,
    limit = 500,
  ): Promise<string[]> => {
    const cleanTable = sanitizeTableIdentifier(tableOrQueryName, '');
    const cleanCol = String(column || '').trim();
    if (!cleanTable || !cleanCol) return [];
    const datasetKeys = new Set(datasetRefs.filter(ref => ref.tableName.toLowerCase() === cleanTable.toLowerCase()).map(datasetIdentityKey));
    const current = registry.get(noteId) ?? (datasetKeys.size ? getSession() : null);
    if (!current) return [];
    const tableEpoch = current.tableUpdatedEpoch.get(cleanTable.toLowerCase()) ?? 0;
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const cacheKey = JSON.stringify([noteId, cleanTable.toLowerCase(), cleanCol, tableEpoch, safeLimit, ...datasetKeys]);
    const cached = distinctCacheRef.current.get(cacheKey);
    if (cached) return cached;
    const inFlight = distinctInFlightRef.current.get(cacheKey);
    if (inFlight) return inFlight;

    const load = (async (): Promise<string[]> => {
      try {
        if (datasetKeys.size) {
          await current.withWork(() => hydrateDatasets(current, datasetKeys));
        }
        const isLive = current.snapshot.liveTables.some((t) => t.name.toLowerCase() === cleanTable.toLowerCase());
        if (!isLive) return [];
        const qTable = `"${cleanTable.replace(/"/g, '""')}"`;
        const qCol = `"${cleanCol.replace(/"/g, '""')}"`;
        const sql = `SELECT DISTINCT CAST(${qCol} AS VARCHAR) AS v FROM ${qTable} WHERE ${qCol} IS NOT NULL AND CAST(${qCol} AS VARCHAR) <> '' ORDER BY 1 LIMIT ${safeLimit}`;
        const res = await current.withWork(() => current.runtime.runSql({ sql, maxRows: safeLimit }));
        const values = (res.rows || [])
          .map((row) => (row?.[0] !== null && row?.[0] !== undefined ? String(row[0]) : ''))
          .filter(Boolean);
        distinctCacheRef.current.set(cacheKey, values);
        return values;
      } catch {
        return [];
      } finally {
        if (distinctInFlightRef.current.get(cacheKey) === load) {
          distinctInFlightRef.current.delete(cacheKey);
        }
      }
    })();

    distinctInFlightRef.current.set(cacheKey, load);
    return load;
  }, [datasetRefs, getSession, hydrateDatasets, noteId, registry]);

  const runPythonCell = useCallback(async (blockId: string, code: string, source: string) => {
    const current = getSession();
    return current.runPython(blockId, code, source, hydrateDatasets, (result, sameSource) => {
      const epoch = ++current.epoch;
      if (sameSource && result.exitCode === 0) {
        current.blockRunEpoch.set(blockId, epoch);
        current.dirtySourceBlocks.delete(blockId);
      }
      for (const table of result.exportedTables || []) {
        current.tableUpdatedEpoch.set(sanitizeTableIdentifier(table.name).toLowerCase(), epoch);
      }
    });
  }, [getSession, hydrateDatasets]);

  const interruptPython = useCallback(async () => { await registry.get(noteId)?.resetPython(true); }, [registry, noteId]);
  const restartPython = useCallback(async () => { await registry.get(noteId)?.resetPython(false); }, [registry, noteId]);
  const acknowledgePython = useCallback(
    (blockId: string, id: number) => registry.get(noteId)?.acknowledge(blockId, id) ?? false,
    [registry, noteId],
  );
  const acknowledgeSql = useCallback(
    (blockId: string, id: number) => registry.get(noteId)?.acknowledgeSql(blockId, id) ?? false,
    [registry, noteId],
  );
  const invalidatePython = useCallback((blockId: string) => registry.get(noteId)?.invalidateCell(blockId), [registry, noteId]);
  const endSession = useCallback(async (id: string) => {
    await registry.end(id);
    setCapacityIssue('');
  }, [registry]);

  const registerCellRunner = useCallback((blockId: string, fn: () => Promise<void>) => {
    runnersRef.current.set(blockId, fn);
    return () => {
      if (runnersRef.current.get(blockId) === fn) {
        runnersRef.current.delete(blockId);
      }
    };
  }, []);

  const runOrderedIds = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    let signal: AbortSignal;
    try {
      signal = getSession().signal;
    } catch (error) {
      if (error instanceof NoteKernelCapacityError) return;
      throw error;
    }
    for (const id of ids) {
      if (signal.aborted) break;
      await runnersRef.current.get(id)?.();
    }
  }, [getSession]);

  const runAllCells = useCallback(
    () => runOrderedIds(getTopologicalRunOrder(dag)),
    [dag, runOrderedIds],
  );
  const runStaleCells = useCallback(
    () => staleBlockIds.size ? runOrderedIds(getTopologicalRunOrder(dag, staleBlockIds)) : Promise.resolve(),
    [dag, runOrderedIds, staleBlockIds],
  );

  const runDependentCellsForTable = useCallback(async (tableName: string) => {
    const targetLower = sanitizeTableIdentifier(tableName, '').toLowerCase();
    if (!targetLower) return;
    const latestDoc = editor && !editor.isDestroyed ? editor.getJSON() : doc;
    const freshDag = buildNoteDependencyGraph(latestDoc);
    const affected = new Set<string>();
    for (const [id, info] of freshDag.nodes) {
      if ((info.kind === 'sql' || info.kind === 'python') && info.consumes.some((c) => c.toLowerCase() === targetLower)) {
        affected.add(id);
      }
    }
    if (affected.size === 0) return;
    await runOrderedIds(getTopologicalRunOrder(freshDag, affected));
  }, [doc, editor, runOrderedIds]);

  const renameDatasetTable = useCallback(async (fromTableName: string, toTableName: string): Promise<boolean> => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;
    const safeFrom = sanitizeTableIdentifier(fromTableName, '');
    const safeTo = sanitizeTableIdentifier(toTableName, '');
    if (!safeFrom || !safeTo || safeFrom.toLowerCase() === safeTo.toLowerCase()) return false;

    let cardPos: number | null = null;
    let cardNode: any = null;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'datasetCard' && String(node.attrs?.tableName || '').toLowerCase() === safeFrom.toLowerCase()) {
        cardPos = pos;
        cardNode = node;
        return false;
      }
      return true;
    });
    if (cardPos === null || !cardNode) return false;

    const current = getSession();
    await current.withWork(() => queueDatasetWork(current, async () => {
      await hydrateDatasets(current);
      const hasLive = current.snapshot.liveTables.some((t) => t.name.toLowerCase() === safeFrom.toLowerCase());
      if (hasLive) {
        const bytes = await current.runtime.exportParquet(safeFrom);
        await current.runtime.registerParquet(safeTo, bytes);
        await current.runtime.dropTable(safeFrom).catch(() => {});
        unregisterDatasetTable(current, safeFrom);
        unregisterDatasetTable(current, safeTo);
        const nextAttrs = { ...cardNode.attrs, tableName: safeTo };
        current.registeredDatasets.set(datasetIdentityKey(nextAttrs), { tableName: safeTo, durable: true });
        current.tableUpdatedEpoch.set(safeTo.toLowerCase(), ++current.epoch);
        current.update();
      }
    }));

    if (editor.isDestroyed) return false;
    const freshCard = editor.state.doc.nodeAt(cardPos);
    if (freshCard?.type.name !== 'datasetCard') return false;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(cardPos, undefined, { ...freshCard.attrs, tableName: safeTo }));
    await runDependentCellsForTable(safeTo);
    return true;
  }, [editor, getSession, hydrateDatasets, runDependentCellsForTable]);

  const loadArtifactAsDataset = useCallback(async (
    artifact: AttachableDatasetArtifact,
    preferredTableName?: string,
  ): Promise<boolean> => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;
    const storageSource: DatasetStorageSource = {
      artifactId: artifact.artifactId,
      versionId: artifact.versionId,
    };
    const file = await fetchDatasetOriginal(noteId, storageSource, artifact.fileName, artifact.byteSize);
    const targetName = preferredTableName ? sanitizeTableIdentifier(preferredTableName, artifact.tableName) : artifact.tableName;
    const meta = await ingestDatasetFile(
      file,
      (attrs) => {
        if (editor.isDestroyed || !editor.isEditable) return false;
        return editor.commands.insertContentAt(0, [{ type: 'datasetCard', attrs }, { type: 'paragraph' }]);
      },
      { storageSource, tableName: targetName },
    );
    await runDependentCellsForTable(meta.tableName);
    return true;
  }, [editor, ingestDatasetFile, noteId, runDependentCellsForTable]);

  const markBlockEdited = useCallback((blockId: string) => {
    const current = registry.get(noteId);
    if (!current) return;
    current.dirtySourceBlocks.add(blockId);
    current.invalidateCell(blockId);
  }, [registry, noteId]);

  const focusBlock = useCallback(
    (blockId: string) => {
      if (!blockId) return;
      const el = editor?.view.dom.querySelector<HTMLElement>(`[data-note-cell-id="${CSS.escape(blockId)}"]`);
      if (el) revealNoteTarget(el, element => {
        element.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
          block: 'center',
        });
        const focusable = element.querySelector<HTMLElement>('[contenteditable="true"], textarea, button');
        focusable?.focus({ preventScroll: true });
      });
      if (editor && !editor.isDestroyed) {
        editor.state.doc.descendants((node, pos) => {
          if (node.attrs?.blockId === blockId) {
            editor.chain().setMeta('skipTrailingNode', true).setNodeSelection(pos).run();
            return false;
          }
          return true;
        });
      }
    },
    [editor],
  );

  const value: NoteRuntimeContextValue = {
    ...snapshot,
    noteId,
    tables,
    sessions: registry.list(),
    capacityIssue,
    endSession,
    acknowledgePython,
    acknowledgeSql,
    invalidatePython,
    inspectorTrigger,
    dag,
    staleBlockIds,
    readerMode,
    setReaderMode,
    inspectorOpen,
    setInspectorOpen,
    missingLocalDatasets,
    missingReferencedTables,
    attachableDatasetArtifacts,
    hasComputeBlocks,
    paused: isPaused,
    observeChart,
    chartPreparation,
    ingestDatasetFile,
    replaceDatasetFile,
    dropDataset,
    renameDatasetTable,
    loadArtifactAsDataset,
    getDistinctColumnValues,
    runDependentCellsForTable,
    runSqlCell,
    runPythonCell,
    interruptPython,
    restartPython,
    registerCellRunner,
    runAllCells,
    runStaleCells,
    markBlockEdited,
    focusBlock,
    getFilterParams,
  };

  return <NoteRuntimeContext.Provider value={value}>{children}</NoteRuntimeContext.Provider>;
};
