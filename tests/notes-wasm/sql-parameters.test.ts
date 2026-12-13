import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySqlParameters,
  sanitizeFilterParams,
  sanitizeWasmTableIdent,
} from '@memolab/ui/note-wasm-shared';

test('applySqlParameters handles arithmetic like $limit-1, quoted identifiers, dollar-quotes, and comments', () => {
  const sql = `
    -- comment with $limit
    /* block comment with $region */
    SELECT "price_$usd", 'literal $region' AS lit, $$dollar $limit quoted$$ AS dq, $tag$tagged $region$tag$ AS tq
    FROM orders
    WHERE region = $region
      AND price >= $min_price
      AND row_num <= $limit-1
      AND category IN ($categories)
      AND range_key = $date-range;
  `;
  const rendered = applySqlParameters(sql, {
    region: "O'Reilly",
    min_price: 25,
    limit: 10,
    categories: ['Books', 'Games'],
    'date-range': '2026-12',
  });

  assert.match(rendered, /-- comment with \$limit/);
  assert.match(rendered, /\/\* block comment with \$region \*\//);
  assert.match(rendered, /"price_\$usd"/);
  assert.match(rendered, /'literal \$region' AS lit/);
  assert.match(rendered, /\$\$dollar \$limit quoted\$\$ AS dq/);
  assert.match(rendered, /\$tag\$tagged \$region\$tag\$ AS tq/);
  assert.match(rendered, /region = 'O''Reilly'/);
  assert.match(rendered, /price >= 25/);
  assert.match(rendered, /row_num <= 10-1/);
  assert.match(rendered, /category IN \('Books', 'Games'\)/);
  assert.match(rendered, /range_key = '2026-12'/);
});

test('sanitizeFilterParams preserves range objects, arrays, scalars, and rejects invalid keys', () => {
  const clean = sanitizeFilterParams({
    valid_key: 'abc',
    'range-filter': { min: 10, max: 50 },
    tags: ['a', 2, null, { bad: true }],
    'bad key!': 'ignored',
    emptyObj: {},
  });
  assert.deepEqual({ ...(clean || {}) }, {
    valid_key: 'abc',
    'range-filter': { min: 10, max: 50 },
    tags: ['a', 2],
  });
  assert.equal(sanitizeFilterParams({ onlyBad: {} }), null);
});

test('sanitizeWasmTableIdent normalizes filenames and prefixes leading digits', () => {
  assert.equal(sanitizeWasmTableIdent('Sales-2025.csv'), 'sales_2025');
  assert.equal(sanitizeWasmTableIdent('2026_q1'), 't_2026_q1');
  assert.equal(sanitizeWasmTableIdent('---'), 'dataset');
});
