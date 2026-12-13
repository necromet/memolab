import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findAttachableDatasetArtifacts,
  findMissingReferencedTables,
  parseMissingDuckDbTableError,
} from '../../lib/notes/wasm/duckDbDiagnostics';

test('parseMissingDuckDbTableError extracts missing table and ignores internal pg_database suggestion', () => {
  const err = 'Catalog Error: Table with name airbnb_data does not exist!\nDid you mean "pg_database"?\nLINE 9: FROM "airbnb_data"';
  const parsedEmpty = parseMissingDuckDbTableError(err, []);
  assert.ok(parsedEmpty);
  assert.equal(parsedEmpty.tableName, 'airbnb_data');
  assert.deepEqual(parsedEmpty.suggestedTables, []);

  const parsedWithTables = parseMissingDuckDbTableError(err, [
    { name: 'pg_database' },
    { name: 'sales_2025' },
    { name: 'airbnb_open_data' },
  ]);
  assert.ok(parsedWithTables);
  assert.equal(parsedWithTables.tableName, 'airbnb_data');
  assert.deepEqual(parsedWithTables.suggestedTables, ['airbnb_open_data', 'sales_2025']);
});

test('findMissingReferencedTables flags tables referenced in local-duckdb SQL cells that are not loaded', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'sqlCell',
        attrs: {
          blockId: 'sql_1',
          sourceKind: 'local-duckdb',
          queryName: 'airbnb_datamart',
          sql: 'WITH cleaned AS (SELECT * FROM "airbnb_data") SELECT * FROM cleaned;',
        },
      },
      {
        type: 'sqlCell',
        attrs: {
          blockId: 'sql_2',
          sourceKind: 'local-duckdb',
          sql: 'SELECT * FROM "airbnb_datamart";',
        },
      },
    ],
  };

  const missing = findMissingReferencedTables(doc, ['airbnb_datamart']);
  assert.deepEqual(Array.from(missing.keys()), ['airbnb_data']);
  assert.deepEqual(missing.get('airbnb_data'), ['sql_1']);
});

test('findAttachableDatasetArtifacts finds attached CSV/Parquet artifacts in the memo', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'artifact',
        attrs: {
          blockId: 'art_csv',
          artifactId: 'a1',
          versionId: 'v1',
          filename: 'Airbnb_Data.csv',
          mime: 'text/csv',
          size: 4096,
        },
      },
      {
        type: 'artifact',
        attrs: {
          blockId: 'art_pdf',
          artifactId: 'a2',
          versionId: 'v2',
          filename: 'report.pdf',
          mime: 'application/pdf',
          size: 2048,
        },
      },
    ],
  };

  const found = findAttachableDatasetArtifacts(doc);
  assert.equal(found.length, 1);
  assert.equal(found[0].tableName, 'airbnb_data');
  assert.equal(found[0].fileName, 'Airbnb_Data.csv');
});
