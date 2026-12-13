import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeTableIdentifier,
  extractSqlTableReferences,
  extractPythonNoteCalls,
  extractSqlParameters,
  buildNoteDependencyGraph,
  getTopologicalRunOrder,
  computeStaleBlocks,
} from '../../lib/notes/wasm/noteDag';

test('sanitizeTableIdentifier normalizes filenames and prefixes numeric starts', () => {
  assert.equal(sanitizeTableIdentifier('Sales-2025 Q4.parquet'), 'sales_2025_q4');
  assert.equal(sanitizeTableIdentifier('2024_metrics.csv'), 't_2024_metrics');
  assert.equal(sanitizeTableIdentifier('___'), 'dataset');
});

test('extractSqlTableReferences finds base tables and excludes CTEs, literals, and table functions', () => {
  const sql = `
    -- Comment referencing FROM fake_table
    WITH regional_totals AS (
      SELECT region, SUM(amount) AS total
      FROM "raw_orders"
      JOIN public.customers ON raw_orders.customer_id = customers.id
      GROUP BY region
    )
    SELECT *
    FROM regional_totals
    CROSS JOIN generate_series(1, 5) AS s(n)
    WHERE label <> 'FROM quoted_string_table';
  `;
  const refs = extractSqlTableReferences(sql);
  assert.deepEqual(refs, ['raw_orders', 'customers']);
});

test('extractPythonNoteCalls extracts note.sql table names, note.asql queries, and note.export targets', () => {
  const code = `
import pandas as pd
df = note.sql("raw_orders")
agg = await note.asql("SELECT * FROM regional_totals JOIN products ON regional_totals.pid = products.id")
note.export("enriched_orders", agg)
`;
  const { reads, writes } = extractPythonNoteCalls(code);
  assert.deepEqual(reads.sort(), ['products', 'raw_orders', 'regional_totals'].sort());
  assert.deepEqual(writes, ['enriched_orders']);
});

test('extractSqlParameters finds $param placeholders outside strings and comments', () => {
  const sql = `
    -- Filter by $ignored_comment
    SELECT * FROM sales
    WHERE region = $selected_region
      AND price >= $min_price
      AND note <> '$ignored_literal';
  `;
  assert.deepEqual(extractSqlParameters(sql), ['selected_region', 'min_price']);
});

test('DAG builder computes topological execution order and transitive staleness', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'sqlCell',
        attrs: {
          blockId: 'sql_downstream',
          sourceKind: 'local-duckdb',
          sql: 'SELECT * FROM enriched_orders WHERE category = $cat;',
        },
      },
      {
        type: 'pythonCell',
        attrs: {
          blockId: 'py_middle',
          code: 'df = note.sql("SELECT * FROM raw_sales")\nnote.export("enriched_orders", df)',
        },
      },
      {
        type: 'datasetCard',
        attrs: {
          blockId: 'ds_root',
          tableName: 'raw_sales',
        },
      },
    ],
  };

  const graph = buildNoteDependencyGraph(doc);
  const order = getTopologicalRunOrder(graph);
  assert.deepEqual(order, ['py_middle', 'sql_downstream']);

  const stale = computeStaleBlocks(graph, {
    blockRunEpoch: new Map([['py_middle', 1], ['sql_downstream', 1]]),
    tableUpdatedEpoch: new Map([['raw_sales', 2]]),
  });
  assert.equal(stale.has('py_middle'), true);
  assert.equal(stale.has('sql_downstream'), true);
});

test('datasets, SQL, and Python use the same dependency graph across tab panels', () => {
  const doc = { type: 'doc', content: [{ type: 'noteTabs', attrs: { blockId: 'tabs' }, content: [
    { type: 'noteTabPanel', attrs: { blockId: 'sources', title: 'Sources' }, content: [
      { type: 'datasetCard', attrs: { blockId: 'data', tableName: 'sales' } },
      { type: 'sqlCell', attrs: { blockId: 'query', sourceKind: 'local-duckdb', queryName: 'sales_summary', sql: 'SELECT * FROM sales WHERE region = $region' } },
    ] },
    { type: 'noteTabPanel', attrs: { blockId: 'results', title: 'Results' }, content: [
      { type: 'pythonCell', attrs: { blockId: 'python', code: 'frame = note.sql("sales_summary")' } },
      { type: 'noteFilter', attrs: { blockId: 'filter', filterName: 'region', sourceQueryName: 'sales_summary', column: 'region' } },
      { type: 'sqlCell', attrs: { blockId: 'chart', sourceKind: 'note-query', sourceQueryName: 'sales_summary', viewMode: 'chart' } },
    ] },
  ] }] };
  const dag = buildNoteDependencyGraph(doc);
  assert.ok(dag.dependenciesByBlock.get('python')?.includes('query'));
  assert.ok(dag.dependenciesByBlock.get('query')?.includes('data'));
  assert.ok(dag.dependenciesByBlock.get('chart')?.includes('query'));
  const order = getTopologicalRunOrder(dag);
  assert.ok(order.indexOf('query') < order.indexOf('python'));
});

test('extractPythonNoteCalls supports multiline triple-quoted SQL and ignores comments and outer strings', () => {
  const code = `
# note.sql("ignored_comment")
print('note.sql("ignored_string")')
df = note.sql("""
  SELECT *
  FROM "Sales-2025"
  JOIN regional_totals ON "Sales-2025".id = regional_totals.id
""")
note.export("Exported-Summary", df)
`;
  const { reads, writes } = extractPythonNoteCalls(code);
  assert.deepEqual(reads.sort(), ['regional_totals', 'sales_2025'].sort());
  assert.deepEqual(writes, ['exported_summary']);
});

test('buildNoteDependencyGraph normalizes dataset, SQL, and Python identifiers consistently', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'datasetCard', attrs: { blockId: 'ds', tableName: 'Sales-2025.csv' } },
      { type: 'sqlCell', attrs: { blockId: 'sql1', sourceKind: 'local-duckdb', queryName: 'Main-Summary', sql: 'SELECT * FROM "Sales-2025"' } },
      { type: 'pythonCell', attrs: { blockId: 'py1', code: 'df = note.sql("Main-Summary")' } },
    ],
  };
  const dag = buildNoteDependencyGraph(doc);
  assert.ok(dag.dependenciesByBlock.get('sql1')?.includes('ds'));
  assert.ok(dag.dependenciesByBlock.get('py1')?.includes('sql1'));
});
