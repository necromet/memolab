import assert from 'node:assert/strict';
import test from 'node:test';
import { NoteKernelCapacityError, NoteKernelRegistry } from '../../lib/notes/wasm/noteKernelRegistry';
import type { SandboxRuntimeListeners } from '../../lib/notes/wasm/noteSandboxRuntime';
import type { PythonCheckpoint, PythonCheckpointRecord, PythonCheckpointStore } from '../../lib/notes/wasm/pythonCheckpoint';
import type { PythonExecutionResult } from '../../lib/notes/wasm/sandboxProtocol';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function memoryCheckpoints() {
  const records = new Map<string, PythonCheckpointRecord>();
  const store: PythonCheckpointStore = {
    read: async noteId => records.get(noteId),
    save: async (noteId, revision, checkpoint) => {
      if (records.get(noteId)?.deleted || (records.get(noteId)?.revision ?? 0) !== revision) return null;
      const record = { revision: revision + 1, savedAt: revision + 1, checkpoint };
      records.set(noteId, record);
      return record;
    },
    reset: async (noteId, deleted) => {
      const previous = records.get(noteId);
      const record = { revision: (previous?.revision ?? 0) + 1, savedAt: null, checkpoint: null, deleted: deleted || previous?.deleted };
      records.set(noteId, record);
      return record;
    },
  };
  return store;
}

function result(code: string, checkpointComplete = true): PythonExecutionResult {
  return {
    stdout: code, stderr: '', exitCode: 0, executionTime: 1, executionCount: 1,
    images: [], packages: [], tableOutput: null, exportedTables: [],
    variables: [{ name: 'value', type: 'str', preview: code }],
    checkpoint: { version: 1, bindings: JSON.stringify({ value: code }), liveOnly: checkpointComplete ? [] : ['frame'], executionCount: 1 },
    checkpointComplete,
  };
}

type Run = (code: string, checkpoint?: PythonCheckpoint) => Promise<PythonExecutionResult>;

function stubRuntime(run: Run = async code => result(code)) {
  let listeners: SandboxRuntimeListeners = {};
  return {
    destroyed: false,
    setTheme() {},
    setListeners(next: SandboxRuntimeListeners) { listeners = next; },
    runPython: run,
    resetPython: async () => { listeners.onPyodideStatus?.('unloaded'); },
    ensureDuckDb: async () => {},
    destroy() { this.destroyed = true; },
    useSqlBridge: () => listeners.onDuckDbSqlBridgeUsed?.(),
    ingestDataset: async () => assert.fail('Unexpected dataset import'),
    registerParquet: async () => assert.fail('Unexpected dataset registration'),
    dropTable: async () => assert.fail('Unexpected table removal'),
    exportParquet: async () => assert.fail('Unexpected export'),
    runSql: async () => assert.fail('Unexpected SQL execution'),
  };
}

const noPrepare = async () => {};
const ignoreResult = () => {};

test('serializes submission order per note while another note runs and keeps results with the originating note', async () => {
  const first = deferred<PythonExecutionResult>();
  const started = deferred();
  const calls: string[] = [];
  const registry = new NoteKernelRegistry(3, () => stubRuntime(async code => {
    calls.push(code);
    if (code === 'slow') {
      started.resolve();
      return first.promise;
    }
    return result(code);
  }), memoryCheckpoints());
  const detach = registry.attach('a');
  const a = registry.acquire('a');
  const slow = a.runPython('cell-1', 'slow', 'v1', noPrepare, ignoreResult);
  const later = a.runPython('cell-2', 'later', 'v1', noPrepare, ignoreResult);
  await started.promise;
  detach();

  const b = registry.acquire('b');
  await b.runPython('cell-1', 'B', 'v1', noPrepare, ignoreResult);
  assert.deepEqual(calls, ['slow', 'B']);
  assert.equal(b.snapshot.pythonDeliveries.get('cell-1')?.result?.stdout, 'B');

  first.resolve(result('A'));
  await Promise.all([slow, later]);
  assert.equal(registry.acquire('a'), a);
  assert.equal(a.snapshot.pythonDeliveries.get('cell-1')?.result?.stdout, 'A');
  assert.equal(a.snapshot.pythonDeliveries.get('cell-2')?.result?.stdout, 'later');
  assert.deepEqual(calls, ['slow', 'B', 'later']);
});

test('drops superseded or edited cell output without rolling back Python state', async () => {
  const resultPending = deferred<PythonExecutionResult>();
  const started = deferred();
  const registry = new NoteKernelRegistry(3, () => stubRuntime(async code => {
    if (code === 'before') { started.resolve(); return resultPending.promise; }
    return result(code);
  }), memoryCheckpoints());
  const a = registry.acquire('a');
  const earlier = a.runPython('same-cell', 'before', 'v1', noPrepare, ignoreResult);
  await started.promise;
  a.invalidateCell('same-cell');
  const next = a.runPython('same-cell', 'after', 'v2', noPrepare, ignoreResult);
  resultPending.resolve(result('before'));
  await Promise.all([earlier, next]);
  assert.equal(a.snapshot.pythonDeliveries.get('same-cell')?.source, 'v2');
  assert.equal(a.snapshot.pythonVars[0].preview, 'after');
});

test('reclaims only idle recoverable sessions and lets authors end a live-only session explicitly', async () => {
  const checkpoints = memoryCheckpoints();
  const registry = new NoteKernelRegistry(1, () => stubRuntime(async code => result(code, code !== 'frame')), checkpoints);
  const a = registry.acquire('a');
  await a.runPython('cell', 'scalar', 'v1', noPrepare, ignoreResult);
  a.acknowledge('cell', a.snapshot.pythonDeliveries.get('cell')!.id);
  const b = registry.acquire('b');
  assert.equal(a.disposed, true);
  assert.ok((await checkpoints.read('a'))?.checkpoint);
  await b.runPython('cell', 'frame', 'v1', noPrepare, ignoreResult);
  b.acknowledge('cell', b.snapshot.pythonDeliveries.get('cell')!.id);
  assert.throws(() => registry.acquire('a'), NoteKernelCapacityError);
  await registry.end('b');
  assert.notEqual(registry.acquire('a'), a);
  registry.destroy();
  assert.equal(registry.get('a'), undefined);
});

test('reset invalidates delayed checkpoint writes and queued runs, preserves unrelated SQL and notes', async () => {
  const store = memoryCheckpoints();
  const saving = deferred();
  const write = deferred();
  const save = store.save;
  store.save = async (id, revision, checkpoint) => {
    if (id === 'a') {
      saving.resolve();
      await write.promise;
    }
    return save(id, revision, checkpoint);
  };
  const calls: string[] = [];
  const registry = new NoteKernelRegistry(3, () => stubRuntime(async code => {
    calls.push(code);
    return result(code);
  }), store);
  const a = registry.acquire('a');
  const b = registry.acquire('b');
  await b.runPython('cell', 'B', 'v1', noPrepare, ignoreResult);
  const old = a.runPython('cell', 'complete before reset', 'v1', noPrepare, ignoreResult);
  const queued = a.runPython('queued', 'cancelled', 'v2', noPrepare, ignoreResult);
  const sql = deferred();
  const sqlRun = a.runSql('sql', () => sql.promise);
  await saving.promise;
  await a.resetPython(true);
  assert.deepEqual([...a.snapshot.runningBlockIds], ['sql']);
  assert.equal(a.snapshot.executionCount, 0);
  write.resolve();
  sql.resolve();
  await Promise.all([old, queued, sqlRun]);
  assert.deepEqual(calls, ['B', 'complete before reset']);
  assert.equal((await store.read('a'))?.checkpoint, null);
  assert.equal(a.snapshot.pythonDeliveries.size, 0);
  assert.equal(b.snapshot.pythonVars[0].preview, 'B');
  assert.equal(b.snapshot.executionCount, 1);
});

test('a failed write keeps the last recovery point and a competing tab cannot overwrite it', async () => {
  const store = memoryCheckpoints();
  const createRegistry = () => new NoteKernelRegistry(3, () => stubRuntime(), store);
  const a = createRegistry().acquire('shared');
  const b = createRegistry().acquire('shared');
  await a.runPython('cell', 'first', 'v1', noPrepare, ignoreResult);
  await b.runPython('cell', 'other tab', 'v1', noPrepare, ignoreResult);
  await a.runPython('cell', 'conflict', 'v2', noPrepare, ignoreResult);
  assert.match(a.snapshot.recoveryIssue || '', /Another tab/);
  assert.equal(a.snapshot.recoverableAt, (await store.read('shared'))?.savedAt);
  store.save = async () => { throw new Error('Quota exceeded'); };
  const savedAt = b.snapshot.recoverableAt;
  await b.runPython('cell', 'still live', 'v2', noPrepare, ignoreResult);
  assert.match(b.snapshot.recoveryIssue || '', /saving its checkpoint failed/);
  assert.equal(b.snapshot.recoverableAt, savedAt);
  assert.equal(b.snapshot.pythonVars[0].preview, 'still live');
});

test('incompatible bindings stay out of Python and deletion clears the checkpoint and runtime', async () => {
  const store = memoryCheckpoints();
  const originalRead = store.read;
  const storeCheckpoint = { version: 99, bindings: '{}' };
  store.read = async () => ({ revision: 5, savedAt: 10, checkpoint: storeCheckpoint });
  const registry = new NoteKernelRegistry(3, () => stubRuntime(async (code, checkpoint) => {
    assert.equal(checkpoint, undefined);
    return result(code);
  }), store);
  const a = registry.acquire('note');
  await a.runPython('cell', 'clean', 'v1', noPrepare, ignoreResult);
  assert.equal(a.snapshot.pythonVars[0].preview, 'clean');
  store.read = originalRead;
  await registry.delete('note');
  const deleted = await store.read('note');
  assert.equal(deleted?.checkpoint, null);
  assert.equal(await store.save('note', deleted!.revision, result('late tab').checkpoint!), null);
  assert.equal(a.disposed, true);
  assert.throws(() => registry.acquire('note'), /closing/);
});

test('SQL deliveries rebind once across remounts and drop invalidated runs', async () => {
  const checkpoints = memoryCheckpoints();
  const registry = new NoteKernelRegistry(3, () => stubRuntime(), checkpoints);
  const session = registry.acquire('sql-note');
  const firstRun = { columns: ['n'], columnTypes: ['INTEGER'], rows: [[1]], rowCount: 1, executionTime: 2 };

  const res = await session.runSql('sql-cell-1', async () => firstRun as any, 'v1');
  assert.deepEqual(res, firstRun);
  const delivered = session.snapshot.sqlDeliveries.get('sql-cell-1');
  assert.equal(delivered?.source, 'v1');
  assert.deepEqual(delivered?.result, firstRun);
  assert.equal(session.acknowledgeSql('sql-cell-1', delivered!.id), true);
  assert.equal(session.acknowledgeSql('sql-cell-1', delivered!.id), false);
  assert.equal(session.snapshot.sqlDeliveries.size, 0);

  // Source invalidation mid-flight drops stale SQL completion
  let resolveSlow!: () => void;
  const slowDone = new Promise<void>(resolve => { resolveSlow = resolve; });
  const staleRun = session.runSql('sql-cell-1', async () => {
    await slowDone;
    return firstRun as any;
  }, 'v1');
  session.invalidateCell('sql-cell-1');
  resolveSlow();
  await staleRun;
  assert.equal(session.snapshot.sqlDeliveries.get('sql-cell-1'), undefined);
});
