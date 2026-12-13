import { NoteSandboxRuntime } from './noteSandboxRuntime';
import { isPythonCheckpoint, pythonCheckpointStore, type PythonCheckpointStore } from './pythonCheckpoint';
import type {
  PythonExecutionResult,
  PythonVariableSummary,
  RuntimeStatus,
  SqlExecutionResult,
  TableCatalogEntry,
} from './sandboxProtocol';

export class NoteKernelCapacityError extends Error {
  constructor(capacity: number) {
    super(`All ${capacity} compute sessions contain live state or are busy. Open the kernel inspector and end a session to continue.`);
  }
}

export type PythonDelivery = {
  id: number;
  source: string;
  result?: PythonExecutionResult;
  error?: string;
};

export type SqlDelivery = {
  id: number;
  source: string;
  result?: SqlExecutionResult;
  error?: string;
};

export interface KernelSnapshot {
  duckdbStatus: RuntimeStatus;
  duckdbDetail?: string;
  pyodideStatus: RuntimeStatus;
  pyodideDetail?: string;
  liveTables: TableCatalogEntry[];
  pythonVars: PythonVariableSummary[];
  executionCount: number;
  recoverableAt: number | null;
  recoveryIssue?: string;
  liveOnlyNames: string[];
  missingNames: string[];
  resetting: boolean;
  runningBlockIds: Set<string>;
  pythonDeliveries: Map<string, PythonDelivery>;
  sqlDeliveries: Map<string, SqlDelivery>;
}

export const emptyKernelSnapshot: KernelSnapshot = {
  duckdbStatus: 'unloaded',
  pyodideStatus: 'unloaded',
  liveTables: [],
  pythonVars: [],
  executionCount: 0,
  recoverableAt: null,
  liveOnlyNames: [],
  missingNames: [],
  resetting: false,
  runningBlockIds: new Set(),
  pythonDeliveries: new Map(),
  sqlDeliveries: new Map(),
};

type Runtime = Pick<NoteSandboxRuntime, 'setListeners' | 'setTheme' | 'ensureDuckDb' |
  'registerParquet' | 'runPython' | 'resetPython' | 'ingestDataset' |
  'dropTable' | 'exportParquet' | 'runSql' | 'destroy'>;

export class NoteKernelSession {
  readonly runtime: Runtime;
  snapshot = emptyKernelSnapshot;
  readonly registeredDatasets = new Map<string, { tableName: string; durable: boolean }>();
  datasetReferences = new Set<string>();
  readonly blockRunEpoch = new Map<string, number>();
  readonly tableUpdatedEpoch = new Map<string, number>();
  readonly dirtySourceBlocks = new Set<string>();
  readonly sourceRevisions = new Map<string, number>();
  hydration: Promise<void> = Promise.resolve();
  epoch = 1;
  // Arbitrary SQL can change temporary tables and state outside the catalog.
  duckDbMayHaveChanges = false;
  disposed = false;

  private pythonComplete = true;
  private checkpointRevision: number | undefined;
  private restoreOnNextRun = true;
  private pythonTail: Promise<unknown> = Promise.resolve();
  private resetBarrier: Promise<void> = Promise.resolve();
  private generationController = new AbortController();
  private pending = new Set<Promise<unknown>>();
  private runningPython = new Map<string, number>();
  private runningSql = new Map<string, number>();
  private nextRunId = 0;
  private latestRuns = new Map<string, number>();
  private latestSqlRuns = new Map<string, number>();

  constructor(
    readonly noteId: string,
    createRuntime: () => Runtime,
    private checkpoints: PythonCheckpointStore,
    private notify: () => void,
  ) {
    this.runtime = createRuntime();
    this.runtime.setListeners({
      onDuckDbStatus: (duckdbStatus, duckdbDetail) => this.update({ duckdbStatus, duckdbDetail }),
      onPyodideStatus: (pyodideStatus, pyodideDetail) => {
        if (pyodideStatus === 'error') {
          this.restoreOnNextRun = true;
          this.update({ pyodideStatus, pyodideDetail, executionCount: 0, pythonVars: [], liveOnlyNames: [] });
        } else {
          this.update({ pyodideStatus, pyodideDetail });
        }
      },
      onCatalogUpdated: liveTables => this.update({ liveTables }),
      onDuckDbSqlBridgeUsed: () => { this.duckDbMayHaveChanges = true; },
    });
  }

  get signal() { return this.generationController.signal; }
  get busy() { return this.pending.size > 0 || this.snapshot.resetting; }

  get canReclaim() {
    return !this.busy && this.snapshot.runningBlockIds.size === 0 && this.pythonComplete && !this.duckDbMayHaveChanges &&
      [...this.registeredDatasets].every(([key, entry]) => entry.durable && this.datasetReferences.has(key)) &&
      this.snapshot.liveTables.every(table => table.source === 'dataset' &&
        [...this.registeredDatasets.values()].some(entry => entry.tableName === table.name)) &&
      this.snapshot.pythonDeliveries.size === 0 &&
      this.snapshot.sqlDeliveries.size === 0;
  }

  update(changes: Partial<KernelSnapshot> = {}) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...changes };
    this.notify();
  }

  async withWork<T>(action: () => Promise<T>): Promise<T> {
    if (this.disposed) throw new Error('Compute session ended');
    const work = Promise.resolve().then(action);
    this.pending.add(work);
    this.notify();
    try {
      return await work;
    } finally {
      this.pending.delete(work);
      this.notify();
    }
  }

  private setRunning(running: Map<string, number>, blockId: string, change: number) {
    const count = (running.get(blockId) || 0) + change;
    if (count > 0) running.set(blockId, count);
    else running.delete(blockId);
    this.update({ runningBlockIds: new Set([...this.runningSql.keys(), ...this.runningPython.keys()]) });
  }

  async runSql<T>(
    blockId: string,
    action: (session: NoteKernelSession) => Promise<T>,
    deliverySource?: string,
  ): Promise<T> {
    const id = deliverySource !== undefined ? ++this.nextRunId : 0;
    const revision = this.sourceRevisions.get(blockId) || 0;
    if (deliverySource !== undefined) {
      this.latestSqlRuns.set(blockId, id);
      const previous = this.snapshot.sqlDeliveries.get(blockId);
      if (previous) this.acknowledgeSql(blockId, previous.id);
    }
    const deliver = (payload: Pick<SqlDelivery, 'result' | 'error'>) => {
      if (
        deliverySource === undefined ||
        this.disposed ||
        revision !== (this.sourceRevisions.get(blockId) || 0) ||
        this.latestSqlRuns.get(blockId) !== id
      ) {
        return;
      }
      const sqlDeliveries = new Map(this.snapshot.sqlDeliveries);
      sqlDeliveries.set(blockId, { id, source: deliverySource, ...payload });
      this.update({ sqlDeliveries });
    };
    this.setRunning(this.runningSql, blockId, 1);
    try {
      const result = await this.withWork(() => action(this));
      if (deliverySource !== undefined) {
        deliver({ result: result as SqlExecutionResult });
      }
      return result;
    } catch (error) {
      if (deliverySource !== undefined) {
        deliver({ error: error instanceof Error ? error.message : String(error) });
      }
      throw error;
    } finally {
      this.setRunning(this.runningSql, blockId, -1);
    }
  }

  invalidateCell(blockId: string) {
    this.sourceRevisions.set(blockId, (this.sourceRevisions.get(blockId) || 0) + 1);
    const pythonDeliveries = new Map(this.snapshot.pythonDeliveries);
    const sqlDeliveries = new Map(this.snapshot.sqlDeliveries);
    pythonDeliveries.delete(blockId);
    sqlDeliveries.delete(blockId);
    this.update({ pythonDeliveries, sqlDeliveries });
  }

  acknowledge(blockId: string, id: number): boolean {
    if (this.snapshot.pythonDeliveries.get(blockId)?.id !== id) return false;
    const pythonDeliveries = new Map(this.snapshot.pythonDeliveries);
    pythonDeliveries.delete(blockId);
    this.update({ pythonDeliveries });
    return true;
  }

  acknowledgeSql(blockId: string, id: number): boolean {
    if (this.snapshot.sqlDeliveries.get(blockId)?.id !== id) return false;
    const sqlDeliveries = new Map(this.snapshot.sqlDeliveries);
    sqlDeliveries.delete(blockId);
    this.update({ sqlDeliveries });
    return true;
  }

  private async readCheckpoint(signal: AbortSignal) {
    if (!this.restoreOnNextRun) return undefined;
    try {
      const record = await this.checkpoints.read(this.noteId);
      if (signal.aborted) return undefined;
      this.checkpointRevision = record?.revision ?? 0;
      if (record?.checkpoint == null) return undefined;
      if (isPythonCheckpoint(record.checkpoint)) {
        this.update({ recoverableAt: record.savedAt });
        return record.checkpoint;
      }
      this.update({ recoveryIssue: 'The saved Python checkpoint is incompatible.' });
    } catch {
      if (!signal.aborted) this.update({ recoveryIssue: 'Could not read the local Python checkpoint.' });
    }
  }

  private async saveCheckpoint(result: PythonExecutionResult, signal: AbortSignal) {
    const checkpoint = result.checkpoint;
    this.pythonComplete = false;
    this.update({
      executionCount: result.executionCount,
      pythonVars: result.variables,
      liveOnlyNames: checkpoint?.liveOnly ?? [],
      missingNames: result.missingNames ?? [],
    });
    if (!isPythonCheckpoint(checkpoint)) {
      this.update({ recoveryIssue: 'This run could not be checkpointed.' });
      return;
    }
    if (this.checkpointRevision === undefined) return;
    try {
      const record = await this.checkpoints.save(this.noteId, this.checkpointRevision, checkpoint);
      if (signal.aborted) return;
      if (!record) {
        const newest = await this.checkpoints.read(this.noteId).catch(() => undefined);
        if (!signal.aborted) {
          this.update({
            ...(newest && { recoverableAt: newest.savedAt }),
            recoveryIssue: newest?.deleted
              ? 'This memo was deleted. Its checkpoint has been cleared.'
              : 'Another tab changed the checkpoint. End this session and run Python again to recover the latest checkpoint.',
          });
        }
        return;
      }
      this.checkpointRevision = record.revision;
      this.pythonComplete = result.checkpointComplete === true;
      this.update({ recoverableAt: record.savedAt, recoveryIssue: undefined });
    } catch {
      if (!signal.aborted) this.update({ recoveryIssue: 'This run is live, but saving its checkpoint failed.' });
    }
  }

  runPython(
    blockId: string,
    code: string,
    source: string,
    prepare: (session: NoteKernelSession) => Promise<void>,
    complete: (result: PythonExecutionResult, sameSource: boolean) => void,
  ): Promise<void> {
    const signal = this.signal;
    const barrier = this.resetBarrier;
    const id = ++this.nextRunId;
    this.latestRuns.set(blockId, id);
    const revision = this.sourceRevisions.get(blockId) || 0;
    const previous = this.snapshot.pythonDeliveries.get(blockId);
    if (previous) this.acknowledge(blockId, previous.id);
    this.setRunning(this.runningPython, blockId, 1);

    const sameSource = () => revision === (this.sourceRevisions.get(blockId) || 0);
    const deliver = (payload: Pick<PythonDelivery, 'result' | 'error'>) => {
      if (signal.aborted || !sameSource() || this.latestRuns.get(blockId) !== id) return;
      const pythonDeliveries = new Map(this.snapshot.pythonDeliveries);
      pythonDeliveries.set(blockId, { id, source, ...payload });
      this.update({ pythonDeliveries });
    };

    const task = this.pythonTail.then(async () => {
      if (signal.aborted) return;
      await this.withWork(async () => {
        try {
          await barrier;
          if (signal.aborted) return;
          await prepare(this);
          if (signal.aborted) return;
          const checkpoint = await this.readCheckpoint(signal);
          if (signal.aborted) return;
          const result = await this.runtime.runPython(code, checkpoint);
          if (signal.aborted) return;
          this.restoreOnNextRun = false;
          complete(result, sameSource());
          await this.saveCheckpoint(result, signal);
          deliver({ result });
        } catch (error) {
          if (!signal.aborted) deliver({ error: error instanceof Error ? error.message : String(error) });
        }
      });
    }).finally(() => {
      if (!signal.aborted) this.setRunning(this.runningPython, blockId, -1);
    });
    this.pythonTail = task.catch(() => {});
    return task;
  }

  resetPython(interrupt: boolean): Promise<void> {
    if (this.snapshot.resetting) return this.resetBarrier;
    this.generationController.abort();
    this.generationController = new AbortController();
    this.pythonTail = Promise.resolve();
    // Only the Python queue is cancelled; SQL that already started remains tracked.
    this.runningPython.clear();
    this.pythonComplete = false;
    this.restoreOnNextRun = false;
    this.checkpointRevision = undefined;
    this.update({
      pyodideStatus: 'unloaded', pyodideDetail: undefined, pythonVars: [],
      executionCount: 0, liveOnlyNames: [], missingNames: [], resetting: true,
      pythonDeliveries: new Map(), runningBlockIds: new Set(this.runningSql.keys()),
    });
    this.resetBarrier = (async () => {
      const [runtime, checkpoint] = await Promise.allSettled([
        this.runtime.resetPython(interrupt),
        this.checkpoints.reset(this.noteId),
      ]);
      if (checkpoint.status === 'fulfilled') {
        this.checkpointRevision = checkpoint.value.revision;
        this.pythonComplete = true;
        this.update({ recoverableAt: null, recoveryIssue: undefined });
      } else {
        this.update({ recoveryIssue: 'The Python reset could not be saved locally.' });
      }
      if (runtime.status === 'rejected') {
        this.update({ pyodideStatus: 'error', pyodideDetail: String(runtime.reason) });
      }
      this.update({ resetting: false });
    })();
    return this.resetBarrier;
  }

  async dispose() {
    this.disposed = true;
    this.generationController.abort();
    this.runtime.destroy();
    await Promise.allSettled([...this.pending, this.resetBarrier]);
  }
}

export class NoteKernelRegistry {
  private entries = new Map<string, NoteKernelSession>();
  private mounted = new Map<string, number>();
  private titles = new Map<string, string>();
  private listeners = new Set<() => void>();
  private version = 0;
  private ending = new Map<string, Promise<void>>();
  private deleted = new Set<string>();

  constructor(
    readonly capacity = 3,
    private createRuntime: () => Runtime = () => new NoteSandboxRuntime(),
    private checkpoints: PythonCheckpointStore = pythonCheckpointStore,
  ) {}

  private notify = () => {
    this.version += 1;
    this.listeners.forEach(listener => listener());
  };

  getVersion = () => this.version;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  attach(noteId: string) {
    this.mounted.set(noteId, (this.mounted.get(noteId) || 0) + 1);
    return () => {
      const count = this.mounted.get(noteId) || 0;
      if (count > 1) this.mounted.set(noteId, count - 1);
      else this.mounted.delete(noteId);
    };
  }

  setTitle(noteId: string, title: string) {
    if (this.titles.get(noteId) === title) return;
    this.titles.set(noteId, title);
    this.notify();
  }

  get(noteId: string) { return this.entries.get(noteId); }

  list() {
    return [...this.entries.values()].map(session => ({
      noteId: session.noteId,
      title: this.titles.get(session.noteId) || 'Untitled memo',
      busy: session.busy || session.snapshot.runningBlockIds.size > 0,
    }));
  }

  acquire(noteId: string) {
    if (this.deleted.has(noteId) || this.ending.has(noteId)) throw new Error('Compute session is closing');
    const existing = this.entries.get(noteId);
    if (existing) {
      this.entries.delete(noteId);
      this.entries.set(noteId, existing);
      return existing;
    }
    if (this.entries.size >= this.capacity) {
      const candidate = [...this.entries.values()].find(session => !this.mounted.has(session.noteId) && session.canReclaim);
      if (!candidate) throw new NoteKernelCapacityError(this.capacity);
      void this.end(candidate.noteId);
    }
    const session = new NoteKernelSession(noteId, this.createRuntime, this.checkpoints, this.notify);
    this.entries.set(noteId, session);
    this.notify();
    return session;
  }

  end(noteId: string): Promise<void> {
    const ending = this.ending.get(noteId);
    if (ending) return ending;
    const session = this.entries.get(noteId);
    if (!session) return Promise.resolve();
    this.entries.delete(noteId);
    const done = session.dispose().finally(() => {
      this.ending.delete(noteId);
      this.notify();
    });
    this.ending.set(noteId, done);
    this.notify();
    return done;
  }

  async delete(noteId: string) {
    this.deleted.add(noteId);
    this.titles.delete(noteId);
    await this.end(noteId);
    await this.checkpoints.reset(noteId, true);
  }

  destroy() {
    for (const noteId of this.entries.keys()) void this.end(noteId);
  }
}
