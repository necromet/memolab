export const PYTHON_CHECKPOINT_LIMIT = 256 * 1024;

export interface PythonCheckpoint {
  version: 1;
  bindings: string;
  liveOnly: string[];
  executionCount: number;
}

export interface PythonCheckpointRecord {
  revision: number;
  savedAt: number | null;
  checkpoint: unknown;
  deleted?: boolean;
}

export interface PythonCheckpointStore {
  read(noteId: string): Promise<PythonCheckpointRecord | undefined>;
  save(noteId: string, revision: number, checkpoint: PythonCheckpoint): Promise<PythonCheckpointRecord | null>;
  reset(noteId: string, deleted?: boolean): Promise<PythonCheckpointRecord>;
}

export function isPythonCheckpoint(value: unknown): value is PythonCheckpoint {
  if (!value || typeof value !== 'object') return false;
  const checkpoint = value as PythonCheckpoint;
  if (checkpoint.version !== 1 || typeof checkpoint.bindings !== 'string' ||
    !Array.isArray(checkpoint.liveOnly) || checkpoint.liveOnly.length > 1024 ||
    !checkpoint.liveOnly.every(name => typeof name === 'string' && name.length <= 256) ||
    !Number.isSafeInteger(checkpoint.executionCount) || checkpoint.executionCount < 0 ||
    new TextEncoder().encode(checkpoint.bindings).length > PYTHON_CHECKPOINT_LIMIT) return false;
  try {
    const bindings = JSON.parse(checkpoint.bindings);
    return bindings !== null && typeof bindings === 'object' && !Array.isArray(bindings);
  } catch {
    return false;
  }
}

function openCheckpointDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('memolab_notes_python_checkpoints', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('notes');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function checkpointTransaction<T>(
  noteId: string,
  mode: IDBTransactionMode,
  apply: (record: PythonCheckpointRecord | undefined, store: IDBObjectStore) => T,
): Promise<T> {
  const database = await openCheckpointDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('notes', mode);
      const store = transaction.objectStore('notes');
      const request = store.get(noteId);
      let result: T;
      request.onsuccess = () => { result = apply(request.result, store); };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error || new Error('Checkpoint transaction aborted'));
    });
  } finally {
    database.close();
  }
}

export const pythonCheckpointStore: PythonCheckpointStore = {
  read: noteId => checkpointTransaction(noteId, 'readonly', record => record),
  save: (noteId, revision, checkpoint) => checkpointTransaction(noteId, 'readwrite', (record, store) => {
    if (record?.deleted || (record?.revision ?? 0) !== revision) return null;
    const next = { revision: revision + 1, savedAt: Date.now(), checkpoint };
    store.put(next, noteId);
    return next;
  }),
  reset: (noteId, deleted) => checkpointTransaction(noteId, 'readwrite', (record, store) => {
    // Keep a tombstone so a delayed write using the old revision cannot recreate the checkpoint.
    const next = {
      revision: (record?.revision ?? 0) + 1,
      savedAt: null,
      checkpoint: null,
      ...(deleted || record?.deleted ? { deleted: true } : {}),
    };
    store.put(next, noteId);
    return next;
  }),
};
