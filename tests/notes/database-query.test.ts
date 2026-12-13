import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import pg from 'pg';
import databaseRouter from '../../server/routes/database.js';
import { pool as appPool } from '../../server/db/pg.js';
import {
  closeConnectionPool,
  executeReadOnlyQuery,
  listDatabaseConnections,
  validateReadOnlySql,
} from '../../server/services/databaseConnectionService.js';

const DEFAULT_SQL_CELL_QUERY =
  "SELECT '2026-01' AS month, 120 AS signups, 45 AS converted\n" +
  "UNION ALL\n" +
  "SELECT '2026-02' AS month, 190 AS signups, 80 AS converted\n" +
  "UNION ALL\n" +
  "SELECT '2026-03' AS month, 240 AS signups, 135 AS converted\n" +
  "UNION ALL\n" +
  "SELECT '2026-04' AS month, 310 AS signups, 190 AS converted;";

function invokeQueryRoute(body: Record<string, unknown>) {
  const layer = (databaseRouter as any).stack.find(
    (item: any) => item.route?.path === '/query' && item.route?.methods?.post,
  );
  assert.ok(layer, 'POST /query handler must exist on databaseRouter');
  const handler = layer.route.stack[0].handle;

  const resEmitter = new EventEmitter() as any;
  let statusCode = 200;
  let payload: any = null;
  let settled = false;
  let resolveDone!: (value: { status: number; body: any }) => void;
  const done = new Promise<{ status: number; body: any }>((resolve) => {
    resolveDone = resolve;
  });

  resEmitter.writableEnded = false;
  resEmitter.status = (code: number) => {
    statusCode = code;
    return resEmitter;
  };
  resEmitter.json = (data: any) => {
    payload = data;
    resEmitter.writableEnded = true;
    if (!settled) {
      settled = true;
      resolveDone({ status: statusCode, body: payload });
    }
    return resEmitter;
  };

  const req: any = { body, params: {}, query: {}, headers: {} };
  const promise = Promise.resolve(handler(req, resEmitter, () => {}));
  return { res: resEmitter, done, handlerPromise: promise };
}

test('validateReadOnlySql accepts UNION ALL sample query, WITH RECURSIVE, set ops, and trailing comments', () => {
  assert.doesNotThrow(() => validateReadOnlySql(DEFAULT_SQL_CELL_QUERY));
  assert.doesNotThrow(() =>
    validateReadOnlySql(
      'WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 5) SELECT * FROM seq; -- done',
    ),
  );
  assert.doesNotThrow(() => validateReadOnlySql('SELECT 1 UNION SELECT 2;'));
  assert.doesNotThrow(() => validateReadOnlySql('WITH base AS (SELECT 1 AS a) SELECT * FROM base; -- trailing comment'));
  assert.doesNotThrow(() => validateReadOnlySql('VALUES (1, 2), (3, 4); -- trailing comment'));
  assert.doesNotThrow(() => validateReadOnlySql('SHOW server_version;'));
});

test('validateReadOnlySql rejects FOR UPDATE, pg_sleep, dangerous functions, multi-statement, and DDL/DML', () => {
  const rejected = [
    ['', /empty/i],
    ['SELECT * FROM items FOR UPDATE', /row-locking|for update/i],
    ['SELECT * FROM items FOR SHARE', /row-locking|for share/i],
    ['SELECT pg_sleep(5)', /pg_sleep/i],
    ["SELECT pg_read_file('/etc/passwd')", /pg_read_file/i],
    ["SELECT * FROM dblink('host=evil', 'select 1')", /dblink/i],
    ["SELECT set_config('search_path', 'public', false)", /set_config/i],
    ['SELECT pg_terminate_backend(1234)', /pg_terminate_backend/i],
    ['SELECT 1; SELECT 2', /one SQL statement/i],
    ['INSERT INTO items VALUES (1)', /read-only/i],
    ['UPDATE items SET x = 1', /read-only/i],
    ['DELETE FROM items', /read-only/i],
    ['DROP TABLE items', /read-only/i],
    ['CREATE TABLE evil (id int)', /read-only/i],
  ] as const;

  for (const [sql, pattern] of rejected) {
    assert.throws(() => validateReadOnlySql(sql), pattern, `Expected rejection for: ${sql}`);
  }
});

test('listDatabaseConnections excludes legacy connections pointing to PG_DATABASE', async () => {
  const savedEnv = {
    PG_DATABASE: process.env.PG_DATABASE,
    EXPLORER_PG_HOST: process.env.EXPLORER_PG_HOST,
    EXPLORER_PG_DATABASE: process.env.EXPLORER_PG_DATABASE,
    EXPLORER_PG_USER: process.env.EXPLORER_PG_USER,
  };
  const originalQuery = appPool.query.bind(appPool);
  process.env.PG_DATABASE = 'edlab';
  delete process.env.EXPLORER_PG_HOST;
  (appPool as any).query = async () => ({
    rows: [
      { id: 'legacy-app-db', name: 'edward_labs', host: '127.0.0.1', port: 5432, database_name: 'edlab', username: 'postgres', ssl: false, created_at: '', updated_at: '' },
      { id: 'valid-analytics', name: 'Analytics DB', host: '127.0.0.1', port: 5432, database_name: 'edlab_explorer', username: 'reader', ssl: false, created_at: '', updated_at: '' },
    ],
  });
  try {
    const list = await listDatabaseConnections();
    assert.deepEqual(list.map((c) => c.id), ['valid-analytics']);
  } finally {
    (appPool as any).query = originalQuery;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('executeReadOnlyQuery wraps UNION ALL and trailing comment cleanly without breaking syntax', async () => {
  const savedEnv = {
    EXPLORER_PG_HOST: process.env.EXPLORER_PG_HOST,
    EXPLORER_PG_DATABASE: process.env.EXPLORER_PG_DATABASE,
    EXPLORER_PG_USER: process.env.EXPLORER_PG_USER,
  };
  const originalConnect = pg.Pool.prototype.connect;
  process.env.EXPLORER_PG_HOST = '127.0.0.1';
  process.env.EXPLORER_PG_DATABASE = 'separate_union_fixture';
  process.env.EXPLORER_PG_USER = 'edlab_explorer_reader';

  const executed: string[] = [];
  pg.Pool.prototype.connect = (async () => ({
    query: async (value: any) => {
      const text = typeof value === 'string' ? value : value.text;
      executed.push(text);
      if (text.startsWith('SELECT rolsuper')) {
        return { rows: [{ rolsuper: false, rolcreaterole: false, rolcreatedb: false }] };
      }
      return {
        rows: [{ month: '2026-01', signups: 120, converted: 45 }],
        fields: [
          { name: 'month', dataTypeID: 25 },
          { name: 'signups', dataTypeID: 23 },
          { name: 'converted', dataTypeID: 23 },
        ],
      };
    },
    release: () => {},
  })) as any;

  try {
    const res = await executeReadOnlyQuery('default', `${DEFAULT_SQL_CELL_QUERY} -- trailing comment`, [], { maxRows: 50 });
    assert.equal(res.rowCount, 1);
    const wrapped = executed.find((q) => q.includes('__workflow_query'));
    assert.ok(wrapped, 'Expected wrapped query');
    assert.ok(!wrapped.includes(';'), 'Trailing semicolon must be stripped before wrapping');
    assert.ok(wrapped.includes('UNION ALL'), 'UNION ALL body must be preserved');
    assert.ok(wrapped.includes('\n) AS __workflow_query LIMIT 51'));
  } finally {
    pg.Pool.prototype.connect = originalConnect;
    closeConnectionPool('default');
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('POST /api/database/query returns 403 for PG_DATABASE, 400 for unsafe SQL, and cancels in-flight query on close', async () => {
  const savedEnv = {
    PG_DATABASE: process.env.PG_DATABASE,
    EXPLORER_PG_HOST: process.env.EXPLORER_PG_HOST,
    EXPLORER_PG_DATABASE: process.env.EXPLORER_PG_DATABASE,
    EXPLORER_PG_USER: process.env.EXPLORER_PG_USER,
  };
  const originalConnect = pg.Pool.prototype.connect;
  const originalPoolQuery = pg.Pool.prototype.query;

  try {
    // 1. Unsafe SQL returns 400 with structured response payload
    const badSql = invokeQueryRoute({ connectionId: 'default', sql: 'SELECT pg_sleep(5)' });
    const badSqlRes = await badSql.done;
    assert.equal(badSqlRes.status, 400);
    assert.deepEqual(badSqlRes.body.columns, []);
    assert.match(badSqlRes.body.error, /pg_sleep/i);

    // 2. Request targeting PG_DATABASE returns 403 (not 500)
    process.env.PG_DATABASE = 'edlab';
    process.env.EXPLORER_PG_HOST = '127.0.0.1';
    process.env.EXPLORER_PG_DATABASE = 'edlab';
    process.env.EXPLORER_PG_USER = 'edlab_explorer_reader';
    closeConnectionPool('default');

    const appDbAttempt = invokeQueryRoute({ connectionId: 'default', sql: 'SELECT 1' });
    const appDbRes = await appDbAttempt.done;
    assert.equal(appDbRes.status, 403);
    assert.match(appDbRes.body.error, /application database/i);
    assert.match(appDbRes.body.error, /EXPLORER_PG_\*/);

    // 3. Client disconnect triggers pg_cancel_backend via AbortSignal
    process.env.EXPLORER_PG_DATABASE = 'separate_cancel_fixture';
    closeConnectionPool('default');

    let cancelBackendPid: number | null = null;
    let releaseQuery!: () => void;
    let queryStarted!: () => void;
    const queryStartedPromise = new Promise<void>((r) => {
      queryStarted = r;
    });

    pg.Pool.prototype.query = (async (sql: any, params?: any[]) => {
      if (typeof sql === 'string' && sql.includes('pg_cancel_backend')) {
        cancelBackendPid = params?.[0] ?? null;
        releaseQuery?.();
      }
      return { rows: [] } as any;
    }) as any;

    pg.Pool.prototype.connect = (async () => ({
      processID: 98765,
      query: async (value: any) => {
        const text = typeof value === 'string' ? value : value.text;
        if (text.startsWith('SELECT rolsuper')) {
          return { rows: [{ rolsuper: false, rolcreaterole: false, rolcreatedb: false }] };
        }
        if (text.includes('__workflow_query')) {
          queryStarted();
          await new Promise<void>((resolve) => {
            releaseQuery = resolve;
          });
          throw new Error('canceling statement due to user request');
        }
        return { rows: [] };
      },
      release: () => {},
    })) as any;

    const inflight = invokeQueryRoute({ connectionId: 'default', sql: 'SELECT 1 AS a' });
    await queryStartedPromise;
    inflight.res.emit('close');
    await inflight.handlerPromise;
    assert.equal(cancelBackendPid, 98765, 'Closing response must cancel backend query via pg_cancel_backend');
  } finally {
    pg.Pool.prototype.connect = originalConnect;
    pg.Pool.prototype.query = originalPoolQuery;
    closeConnectionPool('default');
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
