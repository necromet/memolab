import test from 'node:test';
import assert from 'node:assert/strict';
import { SANDBOX_CSP_HEADER } from '../../lib/notes/wasm/sandboxPolicy';

test('notes sandbox CSP allows DuckDB extension loading without relaxing default-src', () => {
  const directives = new Map<string, string[]>();
  for (const part of SANDBOX_CSP_HEADER.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [name, ...values] = part.split(/\s+/);
    directives.set(name, values);
  }

  assert.deepEqual(directives.get('default-src'), ["'none'"]);
  assert.deepEqual(directives.get('sandbox'), ['allow-scripts']);
  assert.deepEqual(directives.get('frame-ancestors'), ["'self'"]);
  assert.ok(directives.get('script-src')?.includes("'wasm-unsafe-eval'"));
  assert.deepEqual(directives.get('worker-src'), ['blob:']);

  const connectSrc = directives.get('connect-src') || [];
  assert.ok(connectSrc.includes('blob:'));
  assert.ok(!connectSrc.includes("'self'"));
  assert.ok(
    connectSrc.includes('https://extensions.duckdb.org'),
    `Expected connect-src to allow https://extensions.duckdb.org for DuckDB Parquet extension autoloading, got: ${connectSrc.join(' ')}`,
  );
  assert.ok(!connectSrc.includes('*'), 'connect-src must not allow wildcard origins');
  assert.ok(!connectSrc.includes('https:'), 'connect-src must not allow arbitrary https origins');
});
