const SQL_RESERVED_IDENTIFIERS = new Set([
  'select', 'from', 'where', 'join', 'inner', 'left', 'right', 'full', 'outer', 'cross',
  'on', 'using', 'group', 'by', 'order', 'having', 'limit', 'offset', 'union', 'all',
  'distinct', 'as', 'and', 'or', 'not', 'in', 'is', 'null', 'true', 'false', 'case',
  'when', 'then', 'else', 'end', 'with', 'recursive', 'values', 'unnest', 'lateral',
  'generate_series', 'range', 'read_csv', 'read_csv_auto', 'read_parquet', 'read_json',
]);

export function sanitizeTableIdentifier(raw: string, fallback = 'dataset'): string {
  const stem = String(raw || '')
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!stem) return fallback;
  const prefixed = /^[0-9]/.test(stem) ? `t_${stem}` : stem;
  return prefixed.slice(0, 63);
}

export function stripSqlCommentsAndStrings(sql: string): string {
  return String(sql || '')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");
}

function unquoteIdentifier(token: string): string {
  const trimmed = token.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

/**
 * Extracts referenced base table/query names from a DuckDB SQL statement,
 * excluding local CTE names declared in `WITH ...`.
 */
export function extractSqlTableReferences(sql: string): string[] {
  const cleaned = stripSqlCommentsAndStrings(sql);
  const cteNames = new Set<string>();
  const cteRegex = /\b(?:with(?:\s+recursive)?|,)\s*("[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)\s*(?:\([^)]*\))?\s+as\s*\(/gi;
  let cteMatch: RegExpExecArray | null;
  while ((cteMatch = cteRegex.exec(cleaned)) !== null) {
    cteNames.add(unquoteIdentifier(cteMatch[1]).toLowerCase());
  }

  const refs = new Set<string>();
  const tableClauseRegex = /\b(?:from|join)\s+((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*))?)/gi;
  let match: RegExpExecArray | null;
  while ((match = tableClauseRegex.exec(cleaned)) !== null) {
    const rawTarget = match[1].trim();
    // Ignore table-valued function calls like read_parquet(...) or generate_series(...)
    const afterMatch = cleaned.slice(match.index + match[0].length).trimStart();
    if (afterMatch.startsWith('(')) continue;
    const parts = rawTarget.split('.').map(unquoteIdentifier);
    const leaf = (parts[parts.length - 1] || '').trim();
    if (!leaf) continue;
    const lower = leaf.toLowerCase();
    if (SQL_RESERVED_IDENTIFIERS.has(lower) || cteNames.has(lower)) continue;
    refs.add(leaf);
  }
  return Array.from(refs);
}

function skipPythonString(src: string, start: number): { end: number; value: string } | null {
  const quote = src[start];
  if (quote !== "'" && quote !== '"') return null;
  const isTriple = src[start + 1] === quote && src[start + 2] === quote;
  const delimLen = isTriple ? 3 : 1;
  let i = start + delimLen;
  let value = '';
  while (i < src.length) {
    if (src[i] === '\\' && i + 1 < src.length) {
      value += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (isTriple) {
      if (src[i] === quote && src[i + 1] === quote && src[i + 2] === quote) {
        return { end: i + 3, value };
      }
      value += src[i];
      i += 1;
    } else {
      if (src[i] === '\n') return null;
      if (src[i] === quote) {
        return { end: i + 1, value };
      }
      value += src[i];
      i += 1;
    }
  }
  return null;
}

/**
 * Extracts static `note.sql("table_or_query")` / `note.asql(...)` reads and `note.export("table", ...)` writes
 * from Python code (ignoring `#` comments and outer strings, while supporting multiline triple-quoted SQL)
 * so the reactive DAG can track SQL ↔ Python dependencies.
 */
export function extractPythonNoteCalls(code: string): { reads: string[]; writes: string[] } {
  const reads = new Set<string>();
  const writes = new Set<string>();
  const src = String(code || '');
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === '#') {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const str = skipPythonString(src, i);
      i = str ? str.end : i + 1;
      continue;
    }
    if (
      (ch === 'r' || ch === 'R' || ch === 'f' || ch === 'F' || ch === 'u' || ch === 'U') &&
      (src[i + 1] === "'" || src[i + 1] === '"') &&
      (i === 0 || !/[a-zA-Z0-9_]/.test(src[i - 1]))
    ) {
      const str = skipPythonString(src, i + 1);
      i = str ? str.end : i + 1;
      continue;
    }
    if (
      ch === 'n' &&
      src.startsWith('note.', i) &&
      (i === 0 || !/[a-zA-Z0-9_.]/.test(src[i - 1]))
    ) {
      const rest = src.slice(i + 5);
      const callMatch = rest.match(/^(sql|asql|export)\s*\(\s*/);
      if (callMatch) {
        let argStart = i + 5 + callMatch[0].length;
        if ((src[argStart] === 'r' || src[argStart] === 'R') && (src[argStart + 1] === "'" || src[argStart + 1] === '"')) {
          argStart += 1;
        }
        const parsedArg = skipPythonString(src, argStart);
        if (parsedArg) {
          const arg = parsedArg.value.trim();
          if (callMatch[1] === 'export') {
            if (/^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/.test(arg)) {
              writes.add(sanitizeTableIdentifier(arg, arg));
            }
          } else if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(arg)) {
            reads.add(sanitizeTableIdentifier(arg, arg));
          } else {
            for (const ref of extractSqlTableReferences(arg)) {
              reads.add(sanitizeTableIdentifier(ref, ref));
            }
          }
          i = parsedArg.end;
          continue;
        }
      }
    }
    i += 1;
  }

  return { reads: Array.from(reads), writes: Array.from(writes) };
}

/**
 * Extracts `$param` / `:param` filter parameter names referenced in DuckDB SQL.
 */
export function extractSqlParameters(sql: string): string[] {
  const cleaned = stripSqlCommentsAndStrings(sql);
  const params = new Set<string>();
  const paramRegex = /(?:^|[^a-zA-Z0-9_])\$([a-zA-Z_][a-zA-Z0-9_-]*)\b/g;
  let m: RegExpExecArray | null;
  while ((m = paramRegex.exec(cleaned)) !== null) {
    params.add(m[1]);
  }
  return Array.from(params);
}

export interface DagNodeInfo {
  blockId: string;
  kind: 'dataset' | 'sql' | 'linked' | 'python';
  produces: string[];
  consumes: string[];
  params: string[];
  order: number;
}

export interface NoteDependencyGraph {
  nodes: Map<string, DagNodeInfo>;
  producersByTable: Map<string, string>;
  dependentsByBlock: Map<string, string[]>;
  dependenciesByBlock: Map<string, string[]>;
}

export function buildNoteDependencyGraph(doc: any): NoteDependencyGraph {
  const nodes = new Map<string, DagNodeInfo>();
  const producersByTable = new Map<string, string>();
  const dependentsByBlock = new Map<string, string[]>();
  const dependenciesByBlock = new Map<string, string[]>();
  let order = 0;

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const blockId = typeof node.attrs?.blockId === 'string' && node.attrs.blockId
      ? node.attrs.blockId
      : `anon_${order}`;
    if (node.type === 'datasetCard') {
      const rawTableName = String(node.attrs?.tableName || '').trim();
      const tableName = rawTableName ? sanitizeTableIdentifier(rawTableName, '') : '';
      const info: DagNodeInfo = {
        blockId,
        kind: 'dataset',
        produces: tableName ? [tableName] : [],
        consumes: [],
        params: [],
        order: order++,
      };
      nodes.set(blockId, info);
      if (tableName) producersByTable.set(tableName.toLowerCase(), blockId);
    } else if (node.type === 'sqlCell' || node.type === 'evidenceCell') {
      const attrs = node.attrs || {};
      const sourceKind = attrs.sourceKind || 'local-duckdb';
      if (sourceKind === 'note-query') {
        const rawTarget = String(attrs.sourceQueryName || '').trim();
        const target = rawTarget ? sanitizeTableIdentifier(rawTarget, '') : '';
        nodes.set(blockId, {
          blockId,
          kind: 'linked',
          produces: [],
          consumes: target ? [target] : [],
          params: [],
          order: order++,
        });
      } else {
        const rawQueryName = String(attrs.queryName || '').trim();
        const queryName = rawQueryName ? sanitizeTableIdentifier(rawQueryName, '') : '';
        const sql = String(attrs.sql || '');
        const info: DagNodeInfo = {
          blockId,
          kind: 'sql',
          produces: queryName ? [queryName] : [],
          consumes: extractSqlTableReferences(sql).map((ref) => sanitizeTableIdentifier(ref, ref)),
          params: extractSqlParameters(sql),
          order: order++,
        };
        nodes.set(blockId, info);
        if (queryName) producersByTable.set(queryName.toLowerCase(), blockId);
      }
    } else if (node.type === 'pythonCell') {
      const code = String(node.attrs?.code || '');
      const { reads, writes } = extractPythonNoteCalls(code);
      const info: DagNodeInfo = {
        blockId,
        kind: 'python',
        produces: writes,
        consumes: reads,
        params: [],
        order: order++,
      };
      nodes.set(blockId, info);
      for (const tbl of writes) {
        producersByTable.set(tbl.toLowerCase(), blockId);
      }
    }

    if (Array.isArray(node.content)) {
      node.content.forEach(visit);
    }
  };

  visit(doc);

  for (const [blockId, info] of nodes) {
    const deps = new Set<string>();
    for (const table of info.consumes) {
      const producerId = producersByTable.get(table.toLowerCase());
      if (producerId && producerId !== blockId) {
        deps.add(producerId);
        const list = dependentsByBlock.get(producerId) || [];
        if (!list.includes(blockId)) list.push(blockId);
        dependentsByBlock.set(producerId, list);
      }
    }
    dependenciesByBlock.set(blockId, Array.from(deps));
  }

  return { nodes, producersByTable, dependentsByBlock, dependenciesByBlock };
}

/**
 * Returns topological execution order for runnable cells (`sql` and `python`).
 * Breaks any accidental cycles deterministically by document order.
 */
export function getTopologicalRunOrder(
  graph: NoteDependencyGraph,
  targetBlockIds?: Iterable<string>,
): string[] {
  const filterSet = targetBlockIds ? new Set(targetBlockIds) : null;
  const runnable = Array.from(graph.nodes.values())
    .filter((n) => (n.kind === 'sql' || n.kind === 'python') && (!filterSet || filterSet.has(n.blockId)))
    .sort((a, b) => a.order - b.order);

  const inSet = new Set(runnable.map((n) => n.blockId));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: string[] = [];

  const dfs = (id: string) => {
    if (visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const deps = graph.dependenciesByBlock.get(id) || [];
    for (const dep of deps) {
      if (inSet.has(dep)) dfs(dep);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(id);
  };

  for (const node of runnable) {
    dfs(node.blockId);
  }
  return ordered;
}

/**
 * Computes which blocks are stale given a map of `blockId -> lastExecutedEpoch`
 * and `table -> lastUpdatedEpoch` (plus `blockId -> sourceChanged`).
 */
export function computeStaleBlocks(
  graph: NoteDependencyGraph,
  options: {
    blockRunEpoch: Map<string, number>;
    tableUpdatedEpoch: Map<string, number>;
    dirtySourceBlocks?: Set<string>;
  },
): Set<string> {
  const stale = new Set<string>(options.dirtySourceBlocks || []);

  const ordered = getTopologicalRunOrder(graph);
  for (const blockId of ordered) {
    const node = graph.nodes.get(blockId);
    if (!node) continue;
    const myEpoch = options.blockRunEpoch.get(blockId);
    if (myEpoch === undefined) continue;

    for (const table of node.consumes) {
      const tableEpoch = options.tableUpdatedEpoch.get(table.toLowerCase());
      if (tableEpoch !== undefined && tableEpoch > myEpoch) {
        stale.add(blockId);
        break;
      }
    }

    if (!stale.has(blockId)) {
      const deps = graph.dependenciesByBlock.get(blockId) || [];
      if (deps.some((d) => stale.has(d))) {
        stale.add(blockId);
      }
    }
  }

  return stale;
}
