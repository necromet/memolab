import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPyodide } from 'pyodide';
import { PYTHON_CHECKPOINT_SOURCE } from '../../lib/notes/wasm/pythonCheckpointHarness';
import { isPythonCheckpoint, PYTHON_CHECKPOINT_LIMIT } from '../../lib/notes/wasm/pythonCheckpoint';

test('checkpoint encoding preserves exact Python values and excludes cycles, aliases and unsupported objects', async () => {
  const python = await loadPyodide();
  const checkpoint = JSON.parse(await python.runPythonAsync(`
import json
${PYTHON_CHECKPOINT_SOURCE}
def function(): pass
class Child(list): pass
shared = []
cycle = []
cycle.append(cycle)
ns = dict(
    big=900719925474099312345678,
    scalar=[None, True, 1, 1.0, -0.0, "🐍", {"key": [3]}],
    a=shared, b={"inside": shared}, cycle=cycle, subclass=Child([1]),
    function=function, nested=[[shared]], infinite=float('inf'),
    oversized='a'*_memolab_checkpoint_limit,
    note='private harness name',
)
ns['deleted'] = 1
del ns['deleted']
_memolab_checkpoint(ns, ['missing_function'])
`));
  assert.equal(checkpoint.complete, false);
  assert.deepEqual(checkpoint.liveOnly, ['a', 'b', 'cycle', 'function', 'infinite', 'missing_function', 'nested', 'oversized', 'subclass']);
  assert.deepEqual(checkpoint.missingNames, ['missing_function']);
  assert.match(checkpoint.bindings, /900719925474099312345678/);
  assert.ok(isPythonCheckpoint({ ...checkpoint, version: 1, executionCount: 3 }));
  python.globals.set('checkpoint_json', checkpoint.bindings);
  assert.equal(await python.runPythonAsync(`
import math
recovered = {}
_memolab_restore_checkpoint(recovered, checkpoint_json)
value = recovered['scalar']
set(recovered) == {'big', 'scalar'} and recovered['big'] == 900719925474099312345678 and (
    type(value[1]) is bool and type(value[2]) is int and type(value[3]) is float and (
        math.copysign(1, value[4]) < 0 and value[5] == '🐍' and value[6] == {'key': [3]}
    )
)
`), true);
});

test('checkpoint validation rejects invalid versions, shapes and oversized data', () => {
  const checkpoint = { version: 1, bindings: '{}', liveOnly: [], executionCount: 0 };
  assert.equal(isPythonCheckpoint(checkpoint), true);
  assert.equal(isPythonCheckpoint({ ...checkpoint, version: 42 }), false);
  assert.equal(isPythonCheckpoint({ ...checkpoint, bindings: 'null' }), false);
  assert.equal(isPythonCheckpoint({ ...checkpoint, bindings: '{"x":' }), false);
  assert.equal(isPythonCheckpoint({ ...checkpoint, bindings: JSON.stringify({ unicode: '🐍'.repeat(PYTHON_CHECKPOINT_LIMIT) }) }), false);
});
