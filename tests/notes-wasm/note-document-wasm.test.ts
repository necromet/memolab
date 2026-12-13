import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoteDocument } from '@memolab/ui/note-document';
import { getNoteDocumentInfo, noteWasmCellKey } from '@memolab/ui/note-document-data';
import { buildNoteSqlFilterParams } from '@memolab/ui/note-bi-context';
import { extractCanonicalWasmCells, extractSeedTablesFromDocument } from '@memolab/ui/note-sandbox';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument';

test('public datasets seed full tables and provide a reader SQL cell without a saved query', () => {
  const presentation = 'cbdd4470-8b4f-4ad4-846b-0e37ac0ae524';
  const attrs = {
    blockId: 'public-data', tableName: 'measurements', format: 'parquet', byteSize: 1024,
    profile: [{ name: 'value' }], sampleRows: [[1]],
  };
  const doc = (publicDatasetUrl: string) => ({
    type: 'doc',
    content: [{ type: 'datasetCard', attrs: { ...attrs, publicDatasetUrl } }],
  });
  for (const url of [
    `/api/public/notes/memo/artifacts/7/${presentation}/download`,
    `/api/public/notes/memo/linked/7/child/artifacts/${presentation}/download`,
  ]) {
    assert.deepEqual(extractSeedTablesFromDocument(doc(url)), [{
      name: 'measurements', source: 'dataset', publication: { url, format: 'parquet', byteSize: 1024 },
    }]);
    assert.deepEqual(extractCanonicalWasmCells(doc(url))['dataset-sql:id:public-data'], {
      kind: 'sql', sql: 'SELECT * FROM "measurements" LIMIT 100;', registerAs: '',
    });
  }
  const privateUrl = `/api/notes/memo/artifacts/presentations/${presentation}/download`;
  assert.deepEqual(Object.keys(extractCanonicalWasmCells(doc(privateUrl))), []);
});

test('validateNoteDocument accepts datasetCard, local-duckdb sqlCell, and rich pythonCell attributes', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { blockId: 'h1', level: 2 },
        content: [{ type: 'text', text: 'Quarterly Revenue Analysis' }],
      },
      {
        type: 'datasetCard',
        attrs: {
          blockId: 'ds1',
          datasetId: 'ds_abc',
          tableName: 'quarterly_sales',
          fileName: 'quarterly_sales.csv',
          format: 'csv',
          byteSize: 2048,
          rowCount: 120,
          columnCount: 2,
          profile: [
            { name: 'quarter', type: 'string', duckType: 'VARCHAR', nullCount: 0, nullPct: 0, distinctCount: 4 },
            { name: 'revenue', type: 'number', duckType: 'DOUBLE', nullCount: 0, nullPct: 0, distinctCount: 120, histogram: [2, 5, 10] },
          ],
          sampleRows: [['Q1', 42000]],
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          blockId: 'sql1',
          sourceKind: 'local-duckdb',
          queryName: 'rev_by_quarter',
          sql: 'SELECT quarter, SUM(revenue) AS total FROM quarterly_sales GROUP BY 1;',
          columns: ['quarter', 'total'],
          rows: [['Q1', 42000], ['Q2', 55000]],
          rowCount: 2,
          autoRun: true,
          resultSchema: [{ name: 'quarter', type: 'string', duckType: 'VARCHAR' }],
          viewMode: 'table',
        },
      },
      {
        type: 'pythonCell',
        attrs: {
          blockId: 'py1',
          code: 'df = note.sql("rev_by_quarter")\nprint(len(df))',
          stdout: '2',
          stderr: '',
          exitCode: 0,
          executionCount: 1,
          packages: ['pandas'],
          tableOutput: { columns: ['quarter', 'total'], rows: [['Q1', 42000]], rowCount: 1 },
          exportedTables: [{ name: 'py_summary', columns: [], rowCount: 2 }],
        },
      },
    ],
  };

  validateNoteDocument(doc);
  const info = getNoteDocumentInfo(doc);
  assert.equal(info.wordCount, 3);
});

test('validateNoteDocument rejects invalid sourceKind and oversized datasetCard sampleRows', () => {
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{
        type: 'datasetCard',
        attrs: {
          datasetId: 'ds1',
          tableName: 'bad',
          sampleRows: Array.from({ length: 55 }, (_, i) => [i]),
        },
      }],
    }),
    /Invalid datasetCard sampleRows/,
  );

  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{
        type: 'sqlCell',
        attrs: {
          sourceKind: 'arbitrary-shell',
        },
      }],
    }),
    /Invalid SQL cell sourceKind/,
  );
});

test('NoteDocument SSR renders Memolab-parity read-only blocks with zero injected banner, textarea, or iframe', () => {
  const html = renderToStaticMarkup(
    React.createElement(NoteDocument, {
      blocks: {
        type: 'doc',
        content: [
          {
            type: 'datasetCard',
            attrs: {
              blockId: 'ds_orders',
              tableName: 'orders',
              fileName: 'orders.csv',
              format: 'csv',
              byteSize: 4096,
              rowCount: 50,
              columnCount: 2,
              profile: [
                { name: 'region', type: 'string', duckType: 'VARCHAR', distinctCount: 4, nullPct: 0, min: 'East', max: 'West' },
                { name: 'total', type: 'number', duckType: 'DOUBLE', distinctCount: 42, nullPct: 2.5, min: 10, max: 900, histogram: [2, 5, 10, 4] },
              ],
              sampleRows: [['North', 900]],
            },
          },
          {
            type: 'sqlCell',
            attrs: {
              blockId: 'sql_open',
              sourceKind: 'local-duckdb',
              queryName: 'orders_summary',
              sql: 'SELECT region, SUM(total) AS total FROM orders GROUP BY 1;',
              isSqlCollapsed: false,
              viewMode: 'table',
              columns: ['region', 'total'],
              rows: [['North', 900]],
              rowCount: 1,
            },
          },
          {
            type: 'sqlCell',
            attrs: {
              blockId: 'sql_collapsed',
              sourceKind: 'local-duckdb',
              queryName: 'orders_collapsed',
              sql: 'SELECT COUNT(*) AS n FROM orders;',
              isSqlCollapsed: true,
              viewMode: 'table',
              columns: ['n'],
              rows: [[50]],
              rowCount: 1,
            },
          },
          {
            type: 'pythonCell',
            attrs: {
              blockId: 'py_open',
              code: 'print("OPEN_PY")',
              isCodeCollapsed: false,
              stdout: 'OPEN_PY',
              exitCode: 0,
              executionCount: 1,
              executionTime: 18,
              packages: ['pandas'],
              exportedTables: [{ name: 'py_out', rowCount: 1, columns: [] }],
            },
          },
          {
            type: 'pythonCell',
            attrs: {
              blockId: 'py_collapsed',
              code: 'print("HIDDEN_PY_CODE")',
              isCodeCollapsed: true,
              stdout: 'COLLAPSED_OUT',
              exitCode: 0,
            },
          },
          {
            type: 'noteLayout',
            attrs: { blockId: 'layout_bento', preset: 'bento' },
            content: [
              { type: 'noteLayoutSlot', attrs: { blockId: 's1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Lead tile' }] }] },
              { type: 'noteLayoutSlot', attrs: { blockId: 's2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tile 2' }] }] },
              { type: 'noteLayoutSlot', attrs: { blockId: 's3' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tile 3' }] }] },
            ],
          },
          {
            type: 'noteLayout',
            attrs: { blockId: 'layout_c2', preset: 'columns-2' },
            content: [
              { type: 'noteLayoutSlot', attrs: { blockId: 'c2_1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Col A' }] }] },
              { type: 'noteLayoutSlot', attrs: { blockId: 'c2_2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Col B' }] }] },
            ],
          },
          {
            type: 'noteLayout',
            attrs: { blockId: 'layout_c3', preset: 'columns-3' },
            content: [
              { type: 'noteLayoutSlot', attrs: { blockId: 'c3_1' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'T1' }] }] },
              { type: 'noteLayoutSlot', attrs: { blockId: 'c3_2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'T2' }] }] },
              { type: 'noteLayoutSlot', attrs: { blockId: 'c3_3' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'T3' }] }] },
            ],
          },
          {
            type: 'noteTabs',
            attrs: { blockId: 'tabs_1' },
            content: [
              { type: 'noteTabPanel', attrs: { blockId: 'tp_1', title: 'Summary' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Tab body' }] }] },
            ],
          },
        ],
      },
    }),
  );

  // Zero injected banner, mutable textarea, CSV upload, iframe, or DOM code attributes
  assert.doesNotMatch(html, /note-wasm-banner/);
  assert.doesNotMatch(html, /<textarea\b/i);
  assert.doesNotMatch(html, /Load CSV/);
  assert.doesNotMatch(html, /Editable in sandbox/);
  assert.doesNotMatch(html, /Launch Interactive Sandbox|Exit Sandbox/);
  assert.equal(/<iframe\b/i.test(html), false, 'Static SSR output must never auto-mount a WASM iframe');
  assert.doesNotMatch(html, /\bdata-sql=/i);
  assert.doesNotMatch(html, /\bdata-code=/i);

  // DatasetCard profile statistics, histograms, and Profile | Sample segmented toggle
  assert.match(html, /orders\.csv/);
  assert.match(html, /42 unique/);
  assert.match(html, /2\.5% null/);
  assert.match(html, /note-dataset-histogram/);
  assert.match(html, /Profile/);
  assert.match(html, /Sample/);

  // Saved outputs visible, collapsed flags respected, and opt-in Edit/Run controls present without textareas by default
  assert.match(html, /North/);
  assert.match(html, /<details open="" class="note-sql-query">/);
  assert.match(html, /<details class="note-sql-query">/);
  assert.match(html, /aria-pressed="false"[^>]*>.*Edit<\/span><\/button>/);
  assert.match(html, /OPEN_PY/);
  assert.match(html, /COLLAPSED_OUT/);
  assert.doesNotMatch(html, /HIDDEN_PY_CODE/);
  assert.match(html, /py_out/);
  assert.match(html, /data-layout-preset="bento"/);
  assert.match(html, /data-layout-preset="columns-2"/);
  assert.match(html, /data-layout-preset="columns-3"/);
  assert.match(html, /data-note-tabs/);
});

test('extractCanonicalWasmCells returns deep-frozen cell specs across nested tabs and layouts', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'sqlCell',
        attrs: { blockId: 'root_sql', sourceKind: 'local-duckdb', queryName: 'Main Query', sql: 'SELECT 1 AS a' },
      },
      {
        type: 'sqlCell',
        attrs: { blockId: 'hidden_sql', sourceKind: 'local-duckdb', queryName: 'Hidden', sql: 'SELECT 2', hideOnPublish: true },
      },
      {
        type: 'noteTabs',
        attrs: { blockId: 'tabs_a' },
        content: [
          {
            type: 'noteTabPanel',
            attrs: { blockId: 'panel_1', title: 'Analysis' },
            content: [
              {
                type: 'noteLayout',
                attrs: { blockId: 'lay_1', preset: 'columns-2' },
                content: [
                  {
                    type: 'noteLayoutSlot',
                    attrs: { blockId: 'slot_1' },
                    content: [
                      { type: 'sqlCell', attrs: { sourceKind: 'local-duckdb', sql: 'SELECT 3 AS nested_no_id' } },
                    ],
                  },
                  {
                    type: 'noteLayoutSlot',
                    attrs: { blockId: 'slot_2' },
                    content: [
                      { type: 'pythonCell', attrs: { blockId: 'nested_py', code: 'print(42)' } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const cells = extractCanonicalWasmCells(doc);
  assert.equal(Object.isFrozen(cells), true);
  assert.deepEqual(Object.keys(cells).sort(), [
    'id:nested_py',
    'id:root_sql',
    'path:0-2-0-0-0-0',
  ]);
  assert.equal(Object.isFrozen(cells['id:root_sql']), true);
  assert.deepEqual(cells['id:root_sql'], { kind: 'sql', sql: 'SELECT 1 AS a', registerAs: 'main_query' });
  assert.equal(Object.isFrozen(cells['id:nested_py']), true);
  assert.deepEqual(cells['id:nested_py'], { kind: 'python', code: 'print(42)' });
  assert.equal(Object.isFrozen(cells['path:0-2-0-0-0-0']), true);
  assert.deepEqual(cells['path:0-2-0-0-0-0'], { kind: 'sql', sql: 'SELECT 3 AS nested_no_id', registerAs: '' });
  assert.equal('id:hidden_sql' in cells, false);
  assert.equal(noteWasmCellKey({ type: 'sqlCell', attrs: { blockId: 'abc' } }, '0-1'), 'id:abc');
  assert.equal(noteWasmCellKey({ type: 'sqlCell', attrs: {} }, '0-1'), 'path:0-1');
});

test('buildNoteSqlFilterParams normalizes range objects, multi-select arrays, and empty/__all__ values', () => {
  const params = buildNoteSqlFilterParams({
    region: { value: '__all__' },
    empty: { value: '' },
    categories: { value: ['Books', 'Games'] },
    price: { value: { min: 10, max: 250 } },
    date_window: { value: { min: '2026-01-01', max: null } },
    active: { value: 'north' },
  });

  assert.deepEqual(params, {
    region: null,
    empty: null,
    categories: ['Books', 'Games'],
    price_min: 10,
    price_max: 250,
    date_window_min: '2026-01-01',
    date_window_max: null,
    active: 'north',
  });
});
