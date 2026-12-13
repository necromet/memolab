import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoteDocument } from '@memolab/ui/note-document';
import { noteCellResultStatus, noteCellSourceVersion } from '@memolab/ui/note-document-data';
import { validateProjectSelectSql } from '../../server/services/dataProjects/sqlValidation.js';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument.js';

test('validateProjectSelectSql accepts single SELECT/CTE/UNION queries and handles comments and trailing semicolons', () => {
  const simple = validateProjectSelectSql('SELECT neighborhood, COUNT(*) AS listings FROM listings GROUP BY 1; -- done');
  assert.equal(simple.statementType, 'select');
  assert.match(simple.cleanedSql, /^SELECT neighborhood/);
  assert.ok(!simple.cleanedSql.endsWith(';'));

  const cte = validateProjectSelectSql(`
    WITH summary AS (
      SELECT neighborhood, AVG(price) AS avg_price FROM listings GROUP BY neighborhood
    )
    SELECT * FROM summary WHERE avg_price > 100;
  `);
  assert.equal(cte.statementType, 'with');
  assert.match(cte.cleanedSql, /^WITH summary/);

  const unionQuery = validateProjectSelectSql('SELECT 1 AS a UNION ALL SELECT 2 AS a;');
  assert.match(unionQuery.cleanedSql, /UNION ALL/);
});

test('validateProjectSelectSql rejects DDL, DML, multiple statements, locking clauses, and dangerous functions', () => {
  for (const bad of [
    '',
    'SELECT 1; SELECT 2',
    'INSERT INTO x VALUES (1)',
    'UPDATE x SET a = 1',
    'DELETE FROM x',
    'CREATE TABLE evil(a int)',
    'DROP VIEW my_view',
    'SELECT * FROM listings FOR UPDATE',
    "SELECT pg_sleep(10)",
    "SELECT pg_read_file('/etc/passwd')",
    "SELECT * FROM dblink('host=evil', 'select 1')",
  ]) {
    assert.throws(() => validateProjectSelectSql(bad), /Error|single|read-only|disallowed|locking|syntax|empty/i, `Expected rejection for: ${bad}`);
  }
});

test('managed data-project-view sqlCell attributes validate cleanly and never render SQL in NoteDocument', () => {
  const draftAttrs = {
    sourceKind: 'data-project-view',
    projectId: 'proj-secret-id',
    projectName: 'NYC Airbnb',
    viewId: 'view-secret-id',
    viewName: 'Neighborhood Prices',
    viewRevision: 2,
    refreshedAt: '2026-11-23T12:00:00.000Z',
    chartType: 'bar',
    viewMode: 'table',
    columns: ['neighborhood', 'avg_price'],
    rows: [['SoHo', 240]],
    rowCount: 1,
    executionTime: 12,
  } as any;
  draftAttrs.run = { source: noteCellSourceVersion('sqlCell', draftAttrs) };

  const doc = {
    type: 'doc',
    content: [{ type: 'sqlCell', attrs: draftAttrs }],
  };
  validateNoteDocument(doc);
  assert.equal(noteCellResultStatus('sqlCell', draftAttrs), 'Current result');

  // Invalid revision rejected
  assert.throws(
    () =>
      validateNoteDocument({
        type: 'doc',
        content: [{ type: 'sqlCell', attrs: { ...draftAttrs, viewRevision: -1 } }],
      }),
    /revision/i
  );

  // Simulated public snapshot attrs (IDs and SQL stripped)
  const publicAttrs: Record<string, any> = {
    sourceKind: 'data-project-view',
    projectName: 'NYC Airbnb',
    viewName: 'Neighborhood Prices',
    viewMode: 'table',
    columns: ['neighborhood', 'avg_price'],
    rows: [['SoHo', 240]],
    rowCount: 1,
    executionTime: 12,
    refreshedAt: '2026-11-23T12:00:00.000Z',
  };
  publicAttrs.run = { source: noteCellSourceVersion('sqlCell', publicAttrs) };
  assert.equal(noteCellResultStatus('sqlCell', publicAttrs), 'Current result');

  const html = renderToStaticMarkup(
    React.createElement(NoteDocument, {
      blocks: { type: 'doc', content: [{ type: 'sqlCell', attrs: publicAttrs }] },
    })
  );
  assert.match(html, /Saved View/);
  assert.match(html, /NYC Airbnb · Neighborhood Prices/);
  assert.match(html, /SoHo/);
  assert.doesNotMatch(html, /proj-secret-id/);
  assert.doesNotMatch(html, /view-secret-id/);
  assert.doesNotMatch(html, /note-sql-query/);
});
