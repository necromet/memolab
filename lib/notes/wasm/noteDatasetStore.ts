import type { DatasetSourceFormat } from './sandboxProtocol';
import { datasetSourceCacheVersion, isDatasetStorageSource } from '../datasetStorage';

const IDB_NAME = 'memolab_notes_wasm_store_v1';
const IDB_STORE = 'datasets';
const OPFS_ROOT_DIR = 'memolab-notes-datasets';

function safeSegment(value: string): string {
  return String(value || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'default';
}

type DatasetStorage = 'opfs' | 'indexeddb' | 'memory';
type DatasetRecord = Blob | Uint8Array | ArrayBuffer;
const volatileRecords = new Map<string, DatasetRecord>();

// The unversioned .bin path is still used for cards created before source retention.
function datasetKey(noteId: string, datasetId: string, version: string | undefined, kind: 'bin' | 'source') {
  const dataset = safeSegment(datasetId);
  const name = version ? `${dataset}/${safeSegment(version)}` : dataset;
  return `${safeSegment(noteId)}/${name}.${kind}`;
}

export const createDatasetSourceVersion = () => `${Date.now().toString(36)}-${crypto.randomUUID()}`;

export function downloadLocalDatasetFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function opfsRootDir(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
  } catch {
    return null;
  }
}

async function opfsEntry(root: FileSystemDirectoryHandle, key: string, create = false) {
  const parts = key.split('/');
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return { dir, name };
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdb(db: IDBDatabase, write: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    write(tx.objectStore(IDB_STORE));
  });
}

async function saveRecord(key: string, record: Blob | Uint8Array<ArrayBuffer>): Promise<DatasetStorage> {
  const opfs = await opfsRootDir();
  if (opfs) {
    try {
      const { dir, name } = await opfsEntry(opfs, key, true);
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(record);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
      return 'opfs';
    } catch {
      // IndexedDB can still be available when OPFS writes are blocked.
    }
  }
  const db = await openIdb();
  if (db) {
    try {
      await writeIdb(db, store => { store.put(record, key); });
      return 'indexeddb';
    } catch {
      // Hold the current import for as long as this page is open.
    } finally { db.close(); }
  }
  volatileRecords.set(key, record);
  return 'memory';
}

async function loadIdbRecord(key: string): Promise<DatasetRecord | null> {
  const db = await openIdb();
  if (!db) return null;
  try {
    return await new Promise<DatasetRecord | null>(resolve => {
      const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally { db.close(); }
}

async function loadRecord(key: string) {
  const volatile = volatileRecords.get(key);
  if (volatile) return { record: volatile, storage: 'memory' as const };
  const opfs = await opfsRootDir();
  if (opfs) {
    try {
      const { dir, name } = await opfsEntry(opfs, key);
      const record = await (await dir.getFileHandle(name)).getFile();
      // Creating a handle can leave an empty entry when a write aborts before close.
      if (record.size) return { record, storage: 'opfs' as const };
    } catch { /* Try IndexedDB. */ }
  }
  const record = await loadIdbRecord(key);
  return record && { record, storage: 'indexeddb' as const };
}

export function saveLocalDatasetBytes(noteId: string, datasetId: string, bytes: Uint8Array, version?: string) {
  return saveRecord(datasetKey(noteId, datasetId, version, 'bin'), new Uint8Array(bytes));
}

export async function hasLocalDatasetBytes(noteId: string, datasetId: string, version?: string) {
  return Boolean(await loadRecord(datasetKey(noteId, datasetId, version, 'bin')));
}

export async function loadLocalDatasetBytes(noteId: string, datasetId: string, version?: string) {
  const stored = await loadRecord(datasetKey(noteId, datasetId, version, 'bin'));
  if (!stored) return null;
  const { record, storage } = stored;
  try {
    const bytes = record instanceof Uint8Array ? record.slice()
      : new Uint8Array(record instanceof Blob ? await record.arrayBuffer() : record);
    return { bytes, storage };
  } catch { return null; }
}

export function saveLocalDatasetSource(noteId: string, datasetId: string, version: string, file: File) {
  const metadata = new TextEncoder().encode(JSON.stringify({ name: file.name, type: file.type }));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, metadata.length);
  return saveRecord(datasetKey(noteId, datasetId, version, 'source'), new Blob([length, metadata, file]));
}

export async function loadLocalDatasetSource(noteId: string, datasetId: string, version: string) {
  const stored = await loadRecord(datasetKey(noteId, datasetId, version, 'source'));
  if (!(stored?.record instanceof Blob)) return null;
  try {
    const { record, storage } = stored;
    const length = new DataView(await record.slice(0, 4).arrayBuffer()).getUint32(0);
    if (!length || length > record.size - 4) return null;
    const metadata = JSON.parse(await record.slice(4, 4 + length).text());
    if (typeof metadata.name !== 'string' || typeof metadata.type !== 'string') return null;
    return { file: new File([record.slice(4 + length)], metadata.name, { type: metadata.type }), storage };
  } catch { return null; }
}

async function deleteRecords(noteId: string, keys: string[], prefixes: string[] = []) {
  const segment = safeSegment(noteId);
  const qualified = keys.map(key => `${segment}/${key}`);
  const ranges = prefixes.map(prefix => `${segment}/${prefix}`);
  for (const key of volatileRecords.keys()) {
    if (qualified.includes(key) || ranges.some(prefix => key.startsWith(prefix))) volatileRecords.delete(key);
  }
  const root = await opfsRootDir();
  try {
    if (root) {
      for (const key of [...qualified, ...ranges]) {
        try {
          const { dir, name } = await opfsEntry(root, key.replace(/\/$/, ''));
          await dir.removeEntry(name, { recursive: ranges.includes(key) });
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
        }
      }
    }
  } finally {
    const db = await openIdb();
    if (db) {
      try {
        await writeIdb(db, store => {
          for (const key of qualified) store.delete(key);
          for (const prefix of ranges) store.delete(IDBKeyRange.bound(prefix, `${prefix}￿`));
        });
      } finally { db.close(); }
    }
  }
}

export function deleteLocalDatasetVersion(noteId: string, datasetId: string, version: string) {
  const base = `${safeSegment(datasetId)}/${safeSegment(version)}`;
  return deleteRecords(noteId, [`${base}.bin`, `${base}.source`]);
}

export function deleteLocalDatasetBytes(noteId: string, datasetId: string) {
  const dataset = safeSegment(datasetId);
  return deleteRecords(noteId, [`${dataset}.bin`], [`${dataset}/`]);
}

const localVersionRetentionMs = 7 * 24 * 60 * 60 * 1000;
const lastSweep = new Map<string, number>();
type DirectoryEntries = FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };

export async function collectLocalDatasetVersions(noteId: string, savedDocument: unknown) {
  const now = Date.now();
  if (now - (lastSweep.get(noteId) ?? 0) < 60 * 60 * 1000) return;
  lastSweep.set(noteId, now);
  const retained = new Set<string>();
  const recentlyUpdated = new Set<string>();
  const versionTime = (version: string) => Number.parseInt(version.split('-')[0], 36);
  const visit = (node: any) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    if (node.type === 'datasetCard' && node.attrs?.datasetId) {
      const dataset = safeSegment(node.attrs.datasetId);
      if (node.attrs.sourceVersion) {
        const version = safeSegment(node.attrs.sourceVersion);
        retained.add(`${dataset}/${version}`);
        if (now - versionTime(version) <= localVersionRetentionMs) recentlyUpdated.add(dataset);
      }
      if (isDatasetStorageSource(node.attrs.storageSource)) {
        retained.add(`${dataset}/${datasetSourceCacheVersion(node.attrs.storageSource)}`);
      }
    }
    visit(node.content);
  };
  visit(savedDocument);
  const segment = safeSegment(noteId);
  const prefix = `${segment}/`;
  const keys = new Set<string>();
  const consider = (key: string) => {
    if (/^[\w-]+\/storage-[a-f0-9-]{36}\.source$/.test(key)) {
      if (!retained.has(key.slice(0, -'.source'.length))) keys.add(key);
      return;
    }
    const match = key.match(/^(([\w-]+)\/([a-z0-9]+-[a-f0-9-]{36}))\.(?:bin|source)$/);
    if (!match || retained.has(match[1]) || recentlyUpdated.has(match[2])) return;
    if (now - versionTime(match[3]) > localVersionRetentionMs) keys.add(key);
  };
  for (const key of volatileRecords.keys()) if (key.startsWith(prefix)) consider(key.slice(prefix.length));
  const root = await opfsRootDir();
  if (root) {
    try {
      const noteDir = await root.getDirectoryHandle(segment) as DirectoryEntries;
      for await (const dataset of noteDir.keys()) {
        if (dataset.endsWith('.bin')) continue;
        const dir = await noteDir.getDirectoryHandle(dataset).catch(() => null) as DirectoryEntries | null;
        if (dir) for await (const name of dir.keys()) consider(`${dataset}/${name}`);
      }
    } catch { /* IndexedDB may still contain old versions. */ }
  }
  const db = await openIdb();
  if (db) {
    try {
      const names = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      for (const name of names) if (typeof name === 'string') consider(name.slice(prefix.length));
    } finally { db.close(); }
  }
  if (keys.size) await deleteRecords(noteId, [...keys]);
}

export async function deleteNoteDatasetBytes(noteId: string) {
  lastSweep.delete(noteId);
  const segment = safeSegment(noteId);
  for (const key of volatileRecords.keys()) if (key.startsWith(`${segment}/`)) volatileRecords.delete(key);
  const root = await opfsRootDir();
  try {
    await root?.removeEntry(segment, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
  } finally {
    const db = await openIdb();
    if (db) {
      try {
        await writeIdb(db, store => { store.delete(IDBKeyRange.bound(`${segment}/`, `${segment}/￿`)); });
      } finally { db.close(); }
    }
  }
}

export function detectDatasetFormat(fileName: string, mimeType = ''): DatasetSourceFormat | null {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.parquet') || lower.endsWith('.pq')) return 'parquet';
  if (lower.endsWith('.tsv') || mimeType === 'text/tab-separated-values') return 'tsv';
  if (lower.endsWith('.csv') || mimeType === 'text/csv') return 'csv';
  if (lower.endsWith('.json') || lower.endsWith('.jsonl') || lower.endsWith('.ndjson') || mimeType === 'application/json') return 'json';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  return null;
}

function jsonRecordsToCsv(rawText: string, fileName: string): string {
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    parsed = lines.map((l) => JSON.parse(l));
  }
  const rows: any[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.rows)
      ? parsed.rows
      : Array.isArray(parsed?.data)
        ? parsed.data
        : [parsed];
  if (rows.length === 0) throw new Error(`JSON dataset "${fileName}" has no records.`);
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      for (const k of Object.keys(r)) {
        if (!seen.has(k)) { seen.add(k); cols.push(k); }
      }
    }
  }
  if (cols.length === 0) throw new Error(`JSON dataset "${fileName}" must contain objects.`);
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    cols.map(esc).join(','),
    ...rows.map((r) => cols.map((c) => esc(r?.[c])).join(',')),
  ].join('\n');
}

export async function normalizeDatasetFileForIngest(
  file: File,
): Promise<{ format: DatasetSourceFormat; bytes: Uint8Array; fileName: string }> {
  const detected = detectDatasetFormat(file.name, file.type);
  if (!detected) {
    throw new Error(`Unsupported dataset format for "${file.name}". Use CSV, TSV, Parquet, JSON, or Excel (.xlsx).`);
  }
  const buffer = await file.arrayBuffer();
  if (detected === 'json') {
    const csvText = jsonRecordsToCsv(new TextDecoder().decode(buffer), file.name);
    return {
      format: 'csv',
      bytes: new TextEncoder().encode(csvText),
      fileName: file.name,
    };
  }
  if (detected !== 'xlsx') {
    return { format: detected, bytes: new Uint8Array(buffer), fileName: file.name };
  }
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`Excel workbook "${file.name}" has no sheets.`);
  }
  const csvText = XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName]);
  return {
    format: 'csv',
    bytes: new TextEncoder().encode(csvText),
    fileName: file.name,
  };
}
