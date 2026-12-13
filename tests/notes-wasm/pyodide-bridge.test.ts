import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPyodide } from 'pyodide';
import {
  PYTHON_HARNESS_SOURCE,
  disambiguateColumnNames,
  formatCleanTraceback,
  normalizeArrowValueForPy,
} from '@memolab/ui/note-wasm-shared';
import { PYTHON_CHECKPOINT_SOURCE } from '../../lib/notes/wasm/pythonCheckpointHarness';

async function bootHarness() {
  const py = await loadPyodide();
  await py.runPythonAsync(PYTHON_HARNESS_SOURCE + PYTHON_CHECKPOINT_SOURCE);
  return py;
}

test('Pyodide bridge normalizes JS null and nested nulls so JsNull never reaches Python or checkpoints', async () => {
  const py = await bootHarness();

  // 1. JS normalizeArrowValueForPy turns null (top-level and nested) into undefined -> Python None
  const normalized = normalizeArrowValueForPy({
    columns: ['val', 'nested'],
    columnArrays: [
      [1.5, null, 2.5],
      [{ x: null, y: [1, null] }, null, { x: 3, y: [] }],
    ],
    rowCount: 3,
  });
  py.globals.set('normalized_payload', py.toPy(normalized));

  // 2. Even if raw JS null slips into toPy -> JsNull, _memolab_arrow_dict_to_df normalizes it to None
  const rawWithJsNull = {
    columns: ['id', 'id'],
    columnArrays: [
      [1.5, null, 2.5],
      [10.0, 20.0, null],
    ],
    rowCount: 3,
  };
  py.globals.set('raw_payload', py.toPy(rawWithJsNull));

  const res = await py.runPythonAsync(`
import json, sys, types
from pyodide.ffi import jsnull

# Check normalized_payload via as_dicts=True
rows = _memolab_arrow_dict_to_df(normalized_payload, as_dicts=True)
assert rows[1]['val'] is None, f"expected None, got {type(rows[1]['val'])}"
assert rows[0]['nested']['x'] is None
assert rows[0]['nested']['y'][1] is None
assert rows[1]['nested'] is None

# JSON serialization and checkpointing must succeed without JsNull errors
dumped = json.dumps(rows)
cp = json.loads(_memolab_checkpoint({'rows': rows}, []))
assert cp['complete'] is True, f"expected complete checkpoint, got {cp}"

# Inject a minimal pandas stub to verify DataFrame construction preserves duplicate columns & converts JsNull -> None
class FakeRangeIndex:
    def __init__(self, n, name=None, start=0, step=1):
        self.n = n
        self.name = name
        self.start = start
        self.step = step

class FakeDataFrame:
    def __init__(self, data=None):
        self._data = dict(data or {})
        self.columns = list(self._data.keys())
        self.iloc = self
        self.index = FakeRangeIndex(len(next(iter(self._data.values()), [])))

class FakeSeries:
    def __init__(self, name='s'):
        self.name = name
    def to_frame(self, name=None):
        return FakeDataFrame({name or 'value': [1, 2]})

fake_pd = types.ModuleType('pandas')
fake_pd.DataFrame = FakeDataFrame
fake_pd.Series = FakeSeries
fake_pd.RangeIndex = FakeRangeIndex
fake_pd.isna = lambda v: False
sys.modules['pandas'] = fake_pd

df = _memolab_arrow_dict_to_df(raw_payload, as_dicts=False)
col0 = df._data[0]
col1 = df._data[1]
assert df.columns == ['id', 'id']
assert col0[1] is None and (col0[0] + col0[2]) == 4.0
assert col1[2] is None and (col1[0] + col1[1]) == 30.0
assert all(x is not jsnull for x in col0 + col1)
(len(rows), json.loads(dumped)[1]['val'] is None)
`);
  assert.deepEqual(res.toJs(), [3, true]);
});

test('_memolab_to_jsonable handles JsNull, NA/NaT, NaN/Inf, Decimal, and oversized ints safely', async () => {
  const py = await bootHarness();
  const out = await py.runPythonAsync(`
import datetime, decimal, json
from pyodide.ffi import jsnull

class NAType:
    pass

class NaTType:
    def isoformat(self):
        raise ValueError("NaTType does not support isoformat")

class ScalarItem:
    ndim = 0
    def item(self):
        return None

results = [
    _memolab_to_jsonable(jsnull),
    _memolab_to_jsonable(NAType()),
    _memolab_to_jsonable(NaTType()),
    _memolab_to_jsonable(ScalarItem()),
    _memolab_to_jsonable(float('nan')),
    _memolab_to_jsonable(float('inf')),
    _memolab_to_jsonable(decimal.Decimal('NaN')),
    _memolab_to_jsonable(decimal.Decimal('12.50')),
    _memolab_to_jsonable(9007199254740993),
    _memolab_to_jsonable(datetime.date(2026, 12, 9)),
    _memolab_to_jsonable({'k': [jsnull, float('nan'), 42]}),
]
json.dumps(results)
`);
  const arr = JSON.parse(out);
  assert.deepEqual(arr, [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    12.5,
    '9007199254740993',
    '2026-12-09',
    { k: [null, null, 42] },
  ]);
});

test('_memolab_analyze_cell detects Python 3.13 stdlib, sync-only SQL pre-fetches, and pandas necessity', async () => {
  const py = await bootHarness();
  py.globals.set('test_code', `
import zoneinfo
import contextvars
import ipaddress
import graphlib
from datetime import datetime

top_df = note.sql("top_table")
dicts = note.sql("dict_table", as_dicts=True)
async_df = await note.asql("async_table")

def helper():
    return note.sql("sync_fn_table")
`);
  const analysis = (await py.runPythonAsync(`_memolab_analyze_cell(test_code)`)).toJs({
    dict_converter: Object.fromEntries,
  });
  assert.deepEqual(analysis.allImports, ['pandas']);
  assert.deepEqual(analysis.syncSqlTargets, ['sync_fn_table']);
  assert.equal(analysis.needsPandas, true);

  py.globals.set('dicts_only_code', `
import zoneinfo
rows = note.sql("dict_only", as_dicts=True)
`);
  const dictsOnly = (await py.runPythonAsync(`_memolab_analyze_cell(dicts_only_code)`)).toJs({
    dict_converter: Object.fromEntries,
  });
  assert.deepEqual(dictsOnly.allImports, []);
  assert.equal(dictsOnly.needsPandas, false);
});

test('_memolab_exec_cell preserves <cell> line numbers, avoids double-await, and cleans tracebacks', async () => {
  const py = await bootHarness();
  await py.runPythonAsync(`
async def _mock_js_sql(q):
    return {'columns': ['x'], 'columnArrays': [[42]], 'rowCount': 1}
_memolab_js_sql = _mock_js_sql
import sys, types
class FakeDF:
    def __init__(self, data=None):
        self.data = dict(data or {})
        self.columns = list(self.data.keys())
    def first_val(self):
        return self.data[0][0]
fake_pd = types.ModuleType('pandas')
fake_pd.DataFrame = FakeDF
fake_pd.Series = type('Series', (), {})
fake_pd.RangeIndex = type('RangeIndex', (), {})
sys.modules['pandas'] = fake_pd
`);
  const execFn = py.globals.get('_memolab_exec_cell');
  const ns = py.runPython("dict(note=note, __name__='__main__')");

  // 1. Explicit await note.sql(...) should not double-await; generator expression should stay sync
  await py.runPythonAsync(`_memolab_table_cache['cached_t'] = {'columns': ['x'], 'columnArrays': [[7]], 'rowCount': 1}`);
  await execFn(`
a = await note.sql("t1")
b = list(note.sql(name) for name in ["cached_t"])
(a.first_val(), b[0].first_val())
`, ns, 'dark');
  const lastExpr = ns.get('__memolab_last_expr__');
  assert.deepEqual(lastExpr.toJs(), [42, 7]);
  lastExpr.destroy?.();

  // 2. Runtime error preserves exact line number and <cell> frame
  let runtimeErr: unknown = null;
  try {
    await execFn('# comment 1\n# comment 2\nx = 10\ny = x / 0\n', ns, 'dark');
  } catch (err) {
    runtimeErr = err;
  }
  assert.ok(runtimeErr);
  const cleanTb = formatCleanTraceback(runtimeErr);
  assert.match(cleanTb, /File "<cell>", line 4, in <module>/);
  assert.match(cleanTb, /ZeroDivisionError/);
  assert.doesNotMatch(cleanTb, /_pyodide/);

  // 3. SyntaxError preserves <cell> line number
  let syntaxErr: unknown = null;
  try {
    await execFn('# ok\n# ok\nx = (\n', ns, 'dark');
  } catch (err) {
    syntaxErr = err;
  }
  assert.ok(syntaxErr);
  const cleanSyntaxTb = formatCleanTraceback(syntaxErr);
  assert.match(cleanSyntaxTb, /File "<cell>", line 3/);
  assert.match(cleanSyntaxTb, /SyntaxError/);

  execFn.destroy?.();
  ns.destroy?.();
});

test('disambiguateColumnNames makes duplicate column names unique deterministically', () => {
  assert.deepEqual(disambiguateColumnNames(['id', 'id', 'id_2', 'name']), ['id', 'id_2', 'id_2_2', 'name']);
  assert.deepEqual(disambiguateColumnNames(['', null, 'col_1']), ['col_1', 'col_2', 'col_1_2']);
});

test('_memolab_extract_table_output preserves non-default indexes, Series, and MultiIndex column names', async () => {
  const py = await bootHarness();
  const out = await py.runPythonAsync(`
import sys, types
from pyodide.ffi import jsnull

class FakeRangeIndex:
    def __init__(self, n, name=None, start=0, step=1):
        self.n = n
        self.name = name
        self.start = start
        self.step = step

class FakeNamedIndex:
    def __init__(self, values, name='group'):
        self.values = values
        self.name = name

class FakeIloc:
    def __init__(self, df):
        self._df = df
    def __getitem__(self, s):
        return self._df

class FakeDF:
    def __init__(self, cols, rows, index):
        self.columns = cols
        self._rows = rows
        self.index = index
        self.iloc = FakeIloc(self)
    def __len__(self):
        return len(self._rows)
    def reset_index(self):
        idx_name = self.index.name or 'index'
        new_cols = [idx_name] + list(self.columns)
        new_rows = [[self.index.values[i]] + list(self._rows[i]) for i in range(len(self._rows))]
        return FakeDF(new_cols, new_rows, FakeRangeIndex(len(new_rows)))
    def itertuples(self, index=False, name=None):
        return iter(self._rows)

class FakeSeries:
    def __init__(self, name='counts'):
        self.name = name
    def to_frame(self, name=None):
        return FakeDF([name or 'value'], [[3], [5]], FakeNamedIndex(['A', 'B'], name='cat'))

fake_pd = types.ModuleType('pandas')
fake_pd.RangeIndex = FakeRangeIndex
fake_pd.Series = FakeSeries
fake_pd.isna = lambda v: False
sys.modules['pandas'] = fake_pd

df_tbl = _memolab_extract_table_output(FakeDF([('sales', 'mean')], [[10.5], [jsnull]], FakeNamedIndex(['North', 'South'], name='region')))
ser_tbl = _memolab_extract_table_output(FakeSeries('cnt'))
(df_tbl, ser_tbl)
`);
  const [dfTbl, serTbl] = out.toJs({ dict_converter: Object.fromEntries });
  assert.deepEqual(dfTbl, {
    columns: ['region', 'sales / mean'],
    rows: [['North', 10.5], ['South', undefined]],
    rowCount: 2,
  });
  assert.deepEqual(serTbl, {
    columns: ['cat', 'cnt'],
    rows: [['A', 3], ['B', 5]],
    rowCount: 2,
  });
});

test('worker harness defines all required _memolab_* symbols and _memolab_collect_variables summarizes user globals', async () => {
  const py = await bootHarness();
  const requiredGlobals = [
    '_memolab_analyze_cell',
    '_memolab_collect_variables',
    '_memolab_checkpoint',
    '_memolab_restore_checkpoint',
    '_memolab_table_cache',
    '_memolab_exported_in_run',
    '_memolab_captured_images',
    '_memolab_configure_matplotlib',
    '_memolab_exec_cell',
    '_memolab_extract_table_output',
  ];
  for (const name of requiredGlobals) {
    const val = py.globals.get(name);
    assert.notEqual(val, undefined, `Expected ${name} to be defined in Pyodide globals`);
    val?.destroy?.();
  }

  const userGlobals = py.runPython("dict(note=note, __name__='__main__')");
  const execCellFn = py.globals.get('_memolab_exec_cell');
  const collectVariables = py.globals.get('_memolab_collect_variables');
  try {
    await execCellFn(
      `class Shaped:\n    shape = (10, 3)\nx = 42\nitems = [1, 2, 3]\ntbl = Shaped()\n"done"`,
      userGlobals,
      'dark',
    );
    const summaryPy = collectVariables(userGlobals);
    let summary: Array<{ name: string; type: string; preview: string; shape?: string }> = [];
    try {
      summary = summaryPy.toJs({ dict_converter: Object.fromEntries });
    } finally {
      summaryPy?.destroy?.();
    }
    const byName = new Map(summary.map((entry) => [entry.name, entry]));
    assert.equal(byName.has('note'), false);
    assert.equal(byName.has('__name__'), false);
    assert.equal(byName.has('__memolab_last_expr__'), false);
    assert.deepEqual(byName.get('x'), { name: 'x', type: 'int', preview: '42' });
    assert.deepEqual(byName.get('items'), { name: 'items', type: 'list', preview: '[1, 2, 3]', shape: '3 items' });
    assert.equal(byName.get('tbl')?.type, 'Shaped');
    assert.equal(byName.get('tbl')?.shape, '10 x 3');
  } finally {
    collectVariables?.destroy?.();
    execCellFn?.destroy?.();
    userGlobals?.destroy?.();
  }
});
