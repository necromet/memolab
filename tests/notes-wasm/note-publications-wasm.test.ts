import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATA_PROJECTS_ENABLED = 'false';

const {
  prepareManagedSqlCellsForPublication,
  projectPublicLocalDuckDbSqlCellAttrs,
} = await import('../../server/services/notePublications');
const { noteCellSourceVersion } = await import('@memolab/ui/note-document-data');

test('prepareManagedSqlCellsForPublication publishes datasetCard, local-duckdb sqlCell, linked view, and pythonCell with DATA_PROJECTS_ENABLED=false', async () => {
  const sqlText = 'SELECT category, SUM(revenue) AS rev FROM retail GROUP BY category;';
  const localSqlSource = noteCellSourceVersion('sqlCell', { sourceKind: 'local-duckdb', sql: sqlText });

  const inputDoc = {
    type: 'doc',
    content: [
      {
        type: 'datasetCard',
        attrs: {
          datasetId: 'ds_1',
          tableName: 'retail',
          fileName: 'retail.csv',
          format: 'csv',
          rowCount: 2,
          columnCount: 2,
          profile: [{ name: 'category', type: 'string' }, { name: 'revenue', type: 'number' }],
          sampleRows: [['Books', 120], ['Music', 80]],
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'local-duckdb',
          queryName: 'retail_summary',
          sql: sqlText,
          connectionId: 'local-duckdb',
          columns: ['category', 'rev'],
          rows: [['Books', 120], ['Music', 80]],
          rowCount: 2,
          executionTime: 4,
          run: { source: localSqlSource },
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: 'retail_summary',
          viewMode: 'kpi',
          kpiConfig: { title: 'Total Revenue', valueColumn: 'rev', valueAggregation: 'sum' },
        },
      },
      {
        type: 'pythonCell',
        attrs: {
          code: 'print("hello")',
          stdout: 'hello',
          exitCode: 0,
        },
      },
    ],
  };

  const projected = await prepareManagedSqlCellsForPublication(inputDoc);
  const localNode = projected.content[1];
  const linkedNode = projected.content[2];

  assert.equal(localNode.attrs.sourceKind, 'local-duckdb');
  assert.equal(localNode.attrs.sql, sqlText, 'local-duckdb SQL stays readable & runnable on published sandbox');
  assert.equal(localNode.attrs.queryName, 'retail_summary');
  assert.equal(localNode.attrs.run.source, localSqlSource);
  assert.equal(linkedNode.attrs.sourceKind, 'note-query');
  assert.equal(linkedNode.attrs.sourceQueryName, 'retail_summary');
});

test('prepareManagedSqlCellsForPublication rejects duplicate queryName across local-duckdb blocks', async () => {
  const duplicateDoc = {
    type: 'doc',
    content: [
      {
        type: 'sqlCell',
        attrs: { sourceKind: 'local-duckdb', queryName: 'dup_tbl', sql: 'SELECT 1;' },
      },
      {
        type: 'sqlCell',
        attrs: { sourceKind: 'local-duckdb', queryName: 'dup_tbl', sql: 'SELECT 2;' },
      },
    ],
  };

  await assert.rejects(
    () => prepareManagedSqlCellsForPublication(duplicateDoc),
    (err: any) => err?.status === 409 && /Duplicate named query/i.test(err.message),
  );
});

test('projectPublicLocalDuckDbSqlCellAttrs preserves empty run omission when never executed', () => {
  const projected = projectPublicLocalDuckDbSqlCellAttrs({
    sourceKind: 'local-duckdb',
    sql: 'SELECT 1;',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(projected, 'run'), false);
});
