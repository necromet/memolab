export const PACKAGE_ALIASES = {
  PIL: 'Pillow',
  sklearn: 'scikit-learn',
  yaml: 'PyYAML',
  bs4: 'beautifulsoup4',
  dateutil: 'python-dateutil',
  dotenv: 'python-dotenv',
  cv2: 'opencv-python',
  Bio: 'biopython',
  skimage: 'scikit-image',
  nx: 'networkx',
  altair: 'altair',
  statsmodels: 'statsmodels',
  plotly: 'plotly',
};

export const PYTHON_HARNESS_SOURCE = String.raw`
import ast
import base64
import decimal
import importlib
import importlib.util
import inspect
import io
import json
import math
import sys
import traceback
import types

try:
    from pyodide.ffi import jsnull as _EDW_JSNULL
except Exception:
    _EDW_JSNULL = object()

_memolab_table_cache = {}
_memolab_exported_in_run = []
_memolab_captured_images = []
_memolab_reserved_modules = frozenset(('__future__', 'note', 'js', 'pyodide', 'pyodide_js', 'micropip'))
_JS_MAX_SAFE_INT = 9007199254740991

def _memolab_normalize_py(v):
    if v is None or v is _EDW_JSNULL:
        return None
    if isinstance(v, list):
        return [_memolab_normalize_py(x) for x in v]
    if isinstance(v, tuple):
        return tuple(_memolab_normalize_py(x) for x in v)
    if isinstance(v, dict):
        return {_memolab_normalize_py(k): _memolab_normalize_py(val) for k, val in v.items()}
    return v

def _memolab_to_jsonable(v):
    if v is None or v is _EDW_JSNULL:
        return None
    if isinstance(v, bool):
        return v
    if isinstance(v, int):
        if v < -_JS_MAX_SAFE_INT or v > _JS_MAX_SAFE_INT:
            return str(v)
        return v
    if isinstance(v, float):
        if math.isnan(v) or math.isinf(v):
            return None
        return v
    if isinstance(v, str):
        return v
    tname = type(v).__name__
    if tname in ('NAType', 'NaTType'):
        return None
    if isinstance(v, decimal.Decimal):
        if not v.is_finite():
            return None
        f = float(v)
        return f if math.isfinite(f) else str(v)
    if hasattr(v, 'item') and not isinstance(v, (bytes, bytearray, dict, list, tuple)):
        if getattr(v, 'ndim', 0) == 0:
            try:
                unwrapped = v.item()
                if unwrapped is not v:
                    return _memolab_to_jsonable(unwrapped)
            except Exception:
                pass
    if hasattr(v, 'isoformat'):
        try:
            return v.isoformat()
        except ValueError:
            return None
        except Exception:
            pass
    pd_mod = sys.modules.get('pandas')
    if pd_mod is not None and not isinstance(v, (list, tuple, dict, set, bytes, bytearray)) and not hasattr(v, 'shape'):
        try:
            na = pd_mod.isna(v)
            if isinstance(na, bool) and na:
                return None
        except Exception:
            pass
    if isinstance(v, (list, tuple)):
        return [_memolab_to_jsonable(x) for x in v]
    if isinstance(v, dict):
        return {str(k): _memolab_to_jsonable(val) for k, val in v.items()}
    return str(v)

def _memolab_arrow_dict_to_df(payload, as_dicts=False):
    cols = [str(c) for c in payload['columns']]
    raw_arrays = payload['columnArrays']
    if isinstance(raw_arrays, dict):
        col_lists = [[_memolab_normalize_py(x) for x in raw_arrays.get(c, [])] for c in cols]
    else:
        col_lists = [[_memolab_normalize_py(x) for x in arr] for arr in raw_arrays]
    if as_dicts:
        n = int(payload['rowCount'])
        return [{cols[j]: col_lists[j][i] for j in range(len(cols))} for i in range(n)]
    import pandas as pd
    if not cols:
        return pd.DataFrame()
    df = pd.DataFrame({i: col_lists[i] for i in range(len(cols))})
    df.columns = cols
    return df

class _MemolabNoteBridge(types.ModuleType):
    def sql(self, query_or_table, as_dicts=False):
        key = str(query_or_table).strip()
        if key in _memolab_table_cache:
            return _memolab_arrow_dict_to_df(_memolab_table_cache[key], as_dicts=as_dicts)
        raise RuntimeError(
            "Inside a function, pre-fetch or use await note.asql(...): "
            f"table/query {key!r} was not pre-cached."
        )

    async def asql(self, query_or_table, as_dicts=False):
        payload = await _memolab_js_sql(str(query_or_table))
        return _memolab_arrow_dict_to_df(payload, as_dicts=as_dicts)

    async def _sql_async(self, query_or_table, as_dicts=False):
        return await self.asql(query_or_table, as_dicts=as_dicts)

    def export(self, table_name, data):
        name = str(table_name).strip()
        if not name:
            raise ValueError("Table name cannot be empty")
        cols = []
        col_arrays = []
        if hasattr(data, 'columns') and hasattr(data, 'iloc'):
            cols = [' / '.join(str(p) for p in c if str(p) != '') if isinstance(c, tuple) else str(c) for c in data.columns]
            if not cols:
                raise ValueError("Cannot export a DataFrame with no columns")
            for idx in range(len(cols)):
                series = data.iloc[:, idx].tolist()
                col_arrays.append([_memolab_to_jsonable(x) for x in series])
            row_count = int(len(data))
        elif isinstance(data, dict):
            cols = [str(k) for k in data.keys()]
            if not cols:
                raise ValueError("Cannot export a dict with no columns")
            row_count = max((len(v) for v in data.values()), default=0) if cols else 0
            for k in data.keys():
                col_arrays.append([_memolab_to_jsonable(x) for x in list(data[k])])
        elif isinstance(data, (list, tuple)) and (len(data) == 0 or isinstance(data[0], dict)):
            seen = []
            seen_set = set()
            for item in data:
                if isinstance(item, dict):
                    for k in item.keys():
                        ks = str(k)
                        if ks not in seen_set:
                            seen_set.add(ks)
                            seen.append(ks)
            cols = seen
            if not cols:
                raise ValueError("Cannot export an empty list with no columns")
            row_count = len(data)
            for k in cols:
                col_arrays.append([_memolab_to_jsonable(item.get(k) if isinstance(item, dict) else None) for item in data])
        else:
            raise TypeError("note.export() expects a pandas DataFrame, dict of columns, or list of dicts")

        _memolab_js_export(name, cols, col_arrays, row_count)
        _memolab_exported_in_run.append({'name': name, 'rowCount': row_count, 'columns': cols})
        return name

note = _MemolabNoteBridge('note')
sys.modules['note'] = note

def _memolab_is_note_call(node, attrs):
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and isinstance(node.func.value, ast.Name)
        and node.func.value.id == 'note'
        and node.func.attr in attrs
    )

def _memolab_analyze_cell(code_str):
    try:
        tree = ast.parse(code_str, filename='<cell>', mode='exec')
    except SyntaxError:
        return {'allImports': [], 'missingImports': [], 'needsPandas': False, 'syncSqlTargets': []}

    imports = []
    seen_imports = set()
    needs_pandas = False
    sync_sql_targets = []
    seen_targets = set()
    stdlib_names = getattr(sys, 'stdlib_module_names', frozenset())

    def walk(node, in_sync_scope):
        nonlocal needs_pandas
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split('.')[0]
                if top and top not in seen_imports:
                    seen_imports.add(top)
                    imports.append(top)
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            top = node.module.split('.')[0]
            if top and top not in seen_imports:
                seen_imports.add(top)
                imports.append(top)
        elif _memolab_is_note_call(node, ('sql', 'asql')):
            has_as_dicts_true = any(
                kw.arg == 'as_dicts' and isinstance(kw.value, ast.Constant) and kw.value.value is True
                for kw in node.keywords
            )
            if not has_as_dicts_true:
                needs_pandas = True
            if node.func.attr == 'sql' and in_sync_scope:
                if node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
                    target = node.args[0].value.strip()
                    if target and target not in seen_targets:
                        seen_targets.add(target)
                        sync_sql_targets.append(target)

        if isinstance(node, (ast.FunctionDef, ast.ClassDef, ast.Lambda, ast.GeneratorExp)):
            child_sync = True
        elif isinstance(node, ast.AsyncFunctionDef):
            child_sync = in_sync_scope
        else:
            child_sync = in_sync_scope

        for child in ast.iter_child_nodes(node):
            walk(child, child_sync)

    walk(tree, False)

    if needs_pandas and 'pandas' not in seen_imports:
        seen_imports.add('pandas')
        imports.append('pandas')

    all_imports = [
        mod for mod in imports
        if not mod.startswith('_') and mod not in _memolab_reserved_modules and mod not in stdlib_names
    ]

    importlib.invalidate_caches()
    missing_imports = []
    for mod in all_imports:
        if mod in sys.modules:
            continue
        try:
            if importlib.util.find_spec(mod) is not None:
                continue
        except Exception:
            pass
        missing_imports.append(mod)

    return {
        'allImports': all_imports,
        'missingImports': missing_imports,
        'needsPandas': needs_pandas,
        'syncSqlTargets': sync_sql_targets,
    }

def _memolab_extract_imports(code_str):
    return _memolab_analyze_cell(code_str)['allImports']

def _memolab_extract_sql_calls(code_str):
    return _memolab_analyze_cell(code_str)['syncSqlTargets']

class _NoteSqlAsyncRewriter(ast.NodeTransformer):
    def visit_FunctionDef(self, node):
        return node

    def visit_ClassDef(self, node):
        return node

    def visit_Lambda(self, node):
        return node

    def visit_GeneratorExp(self, node):
        return node

    def visit_Await(self, node):
        if _memolab_is_note_call(node.value, ('sql',)):
            call = node.value
            new_args = [self.visit(arg) for arg in call.args]
            new_kw = [self.visit(kw) for kw in call.keywords]
            new_call = ast.Call(
                func=ast.Attribute(value=ast.Name(id='note', ctx=ast.Load()), attr='_sql_async', ctx=ast.Load()),
                args=new_args,
                keywords=new_kw,
            )
            ast.copy_location(new_call, call)
            node.value = new_call
            return node
        self.generic_visit(node)
        return node

    def visit_Call(self, node):
        self.generic_visit(node)
        if _memolab_is_note_call(node, ('sql',)):
            new_call = ast.Call(
                func=ast.Attribute(value=ast.Name(id='note', ctx=ast.Load()), attr='_sql_async', ctx=ast.Load()),
                args=node.args,
                keywords=node.keywords,
            )
            ast.copy_location(new_call, node)
            await_node = ast.Await(value=new_call)
            ast.copy_location(await_node, node)
            return await_node
        return node

def _memolab_configure_matplotlib(theme='dark'):
    if 'matplotlib' not in sys.modules:
        return
    try:
        import matplotlib
        matplotlib.use('Agg', force=True)
        import matplotlib.pyplot as plt
        is_dark = (theme == 'dark')
        fg = '#e2e8f0' if is_dark else '#1e293b'
        grid = '#334155' if is_dark else '#e2e8f0'
        plt.rcParams.update({
            'figure.facecolor': 'none',
            'axes.facecolor': 'none',
            'savefig.facecolor': 'none',
            'savefig.edgecolor': 'none',
            'text.color': fg,
            'axes.labelcolor': fg,
            'axes.edgecolor': grid,
            'xtick.color': fg,
            'ytick.color': fg,
            'grid.color': grid,
            'axes.grid': True,
            'grid.alpha': 0.35,
            'legend.frameon': False,
        })

        def _capture_open_figs(*args, **kwargs):
            for num in list(plt.get_fignums()):
                fig = plt.figure(num)
                buf = io.BytesIO()
                fig.savefig(buf, format='png', dpi=140, bbox_inches='tight', transparent=True)
                b64 = base64.b64encode(buf.getvalue()).decode('ascii')
                _memolab_captured_images.append('data:image/png;base64,' + b64)
                plt.close(fig)

        plt.show = _capture_open_figs
        _memolab_flush_matplotlib_figs._fn = _capture_open_figs
        _memolab_flush_matplotlib_figs._theme = theme
    except Exception:
        pass

def _memolab_flush_matplotlib_figs(theme='dark'):
    fn = getattr(_memolab_flush_matplotlib_figs, '_fn', None)
    if fn is None and 'matplotlib.pyplot' in sys.modules:
        _memolab_configure_matplotlib(theme)
        fn = getattr(_memolab_flush_matplotlib_figs, '_fn', None)
    if fn is not None:
        fn()

def _memolab_close_matplotlib_figs():
    if 'matplotlib.pyplot' in sys.modules:
        try:
            import matplotlib.pyplot as plt
            plt.close('all')
        except Exception:
            pass

def _memolab_format_value_preview(v):
    try:
        t = type(v).__name__
        shape = None
        if hasattr(v, 'shape'):
            try:
                shape = ' x '.join(str(x) for x in v.shape)
            except Exception:
                shape = None
        elif isinstance(v, (list, tuple, dict, set)):
            shape = f'{len(v)} items'
        raw = repr(v)
        if len(raw) > 120:
            raw = raw[:117] + '...'
        return t, raw, shape
    except Exception:
        return 'object', '<object>', None

def _memolab_extract_table_output(val):
    if val is None or val is _EDW_JSNULL:
        return None
    pd_mod = sys.modules.get('pandas')
    if pd_mod is not None and isinstance(val, pd_mod.Series):
        col_name = str(val.name) if val.name is not None else 'value'
        val = val.to_frame(name=col_name)
    if hasattr(val, 'columns') and hasattr(val, 'iloc'):
        total = int(len(val))
        head = val.iloc[:500]
        try:
            idx = head.index
            is_default_range = (
                pd_mod is not None
                and isinstance(idx, pd_mod.RangeIndex)
                and idx.name is None
                and idx.start == 0
                and idx.step == 1
            )
            if not is_default_range:
                try:
                    head = head.reset_index()
                except ValueError:
                    pass
        except Exception:
            pass
        cols = [' / '.join(str(p) for p in c if str(p) != '') if isinstance(c, tuple) else str(c) for c in head.columns]
        rows = [[_memolab_to_jsonable(cell) for cell in row] for row in head.itertuples(index=False, name=None)]
        return {'columns': cols, 'rows': rows, 'rowCount': total}
    return None

def _memolab_compile_cell_tree(code_str):
    tree = ast.parse(code_str, filename='<cell>', mode='exec')
    tree = _NoteSqlAsyncRewriter().visit(tree)
    last_expr_node = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last_expr_node = tree.body.pop()
    if last_expr_node is not None:
        assign = ast.Assign(
            targets=[ast.Name(id='__memolab_last_expr__', ctx=ast.Store())],
            value=last_expr_node.value,
        )
        ast.copy_location(assign, last_expr_node)
        tree.body.append(assign)
    else:
        assign = ast.Assign(
            targets=[ast.Name(id='__memolab_last_expr__', ctx=ast.Store())],
            value=ast.Constant(value=None),
        )
        tree.body.append(assign)
    ast.fix_missing_locations(tree)
    return tree

def _memolab_compile_cell(code_str):
    return ast.unparse(_memolab_compile_cell_tree(code_str))

async def _memolab_exec_cell(code_str, ns, theme='dark'):
    try:
        tree = _memolab_compile_cell_tree(code_str)
        compiled = compile(tree, '<cell>', 'exec', flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        res = eval(compiled, ns, ns)
        if inspect.isawaitable(res):
            await res
        _memolab_flush_matplotlib_figs(theme)
    except Exception:
        _memolab_close_matplotlib_figs()
        raise
`;

export function formatCleanTraceback(err) {
  const raw = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
  const idx = raw.indexOf('File "<cell>"');
  if (idx >= 0) {
    return `Traceback (most recent call last):\n  ${raw.slice(idx).trim()}`;
  }
  const execIdx = raw.indexOf('File "<exec>"');
  if (execIdx >= 0) {
    return `Traceback (most recent call last):\n  ${raw.slice(execIdx).trim()}`;
  }
  return raw;
}

export function sanitizeWasmTableIdent(raw, fallback = 'dataset') {
  const stem = String(raw || '')
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!stem) return fallback;
  return (/^[0-9]/.test(stem) ? `t_${stem}` : stem).slice(0, 63);
}

export function disambiguateColumnNames(columns) {
  const seen = new Map();
  return (Array.isArray(columns) ? columns : []).map((raw, idx) => {
    const base = String(raw || `col_${idx + 1}`);
    const count = seen.get(base) || 0;
    if (count === 0) {
      seen.set(base, 1);
      return base;
    }
    let suffix = count + 1;
    let candidate = `${base}_${suffix}`;
    while (seen.has(candidate)) {
      suffix += 1;
      candidate = `${base}_${suffix}`;
    }
    seen.set(base, suffix);
    seen.set(candidate, 1);
    return candidate;
  });
}

export function normalizeArrowValueForPy(val) {
  if (val === null || val === undefined) return undefined;
  if (Array.isArray(val)) return val.map((item) => normalizeArrowValueForPy(item));
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    const proto = Object.getPrototypeOf(val);
    if (proto === Object.prototype || proto === null) {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = normalizeArrowValueForPy(v);
      }
      return out;
    }
  }
  return val;
}

export function escapeSqlString(val) {
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function formatSqlParamLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'NULL';
    return value
      .map((item) => (typeof item === 'number' && Number.isFinite(item) ? String(item) : escapeSqlString(String(item))))
      .join(', ');
  }
  if (typeof value === 'object') {
    if ('min' in value && value.min != null && value.min !== '') return formatSqlParamLiteral(value.min);
    if ('max' in value && value.max != null && value.max !== '') return formatSqlParamLiteral(value.max);
    return 'NULL';
  }
  return escapeSqlString(String(value));
}

export function applySqlParameters(sql, params) {
  if (!params || Object.keys(params).length === 0) return sql;
  const text = String(sql || '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '-' && text[i + 1] === '-') {
      const nl = text.indexOf('\n', i);
      const end = nl === -1 ? text.length : nl + 1;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "'" && text[j + 1] === "'") j += 2;
        else if (text[j] === "'") { j += 1; break; }
        else j += 1;
      }
      out += text.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '"' && text[j + 1] === '"') j += 2;
        else if (text[j] === '"') { j += 1; break; }
        else j += 1;
      }
      out += text.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '$') {
      const dollarTag = text.slice(i).match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)?\$/);
      if (dollarTag) {
        const tag = dollarTag[0];
        const close = text.indexOf(tag, i + tag.length);
        if (close !== -1) {
          out += text.slice(i, close + tag.length);
          i = close + tag.length;
          continue;
        }
      }
      const rest = text.slice(i + 1);
      const hyphenated = rest.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)/);
      if (hyphenated && Object.prototype.hasOwnProperty.call(params, hyphenated[1])) {
        out += formatSqlParamLiteral(params[hyphenated[1]]);
        i += 1 + hyphenated[1].length;
        continue;
      }
      const ident = rest.match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (ident && Object.prototype.hasOwnProperty.call(params, ident[1])) {
        out += formatSqlParamLiteral(params[ident[1]]);
        i += 1 + ident[1].length;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function sanitizeFilterParams(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clean = Object.create(null);
  let count = 0;
  for (const [key, val] of Object.entries(raw)) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(key)) continue;
    if (val === null || val === undefined) {
      clean[key] = null;
      count++;
    } else if (typeof val === 'boolean') {
      clean[key] = val;
      count++;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      clean[key] = val;
      count++;
    } else if (typeof val === 'string') {
      clean[key] = val.slice(0, 500);
      count++;
    } else if (Array.isArray(val)) {
      const arr = [];
      for (const item of val.slice(0, 100)) {
        if (typeof item === 'number' && Number.isFinite(item)) arr.push(item);
        else if (typeof item === 'string') arr.push(item.slice(0, 500));
      }
      clean[key] = arr;
      count++;
    } else if (typeof val === 'object') {
      const range = {};
      if ('min' in val) {
        if (val.min === null || val.min === undefined) range.min = null;
        else if (typeof val.min === 'number' && Number.isFinite(val.min)) range.min = val.min;
        else if (typeof val.min === 'string') range.min = val.min.slice(0, 500);
      }
      if ('max' in val) {
        if (val.max === null || val.max === undefined) range.max = null;
        else if (typeof val.max === 'number' && Number.isFinite(val.max)) range.max = val.max;
        else if (typeof val.max === 'string') range.max = val.max.slice(0, 500);
      }
      if ('min' in range || 'max' in range) {
        clean[key] = range;
        count++;
      }
    }
  }
  return count > 0 ? clean : null;
}
