import pg from 'pg';
import { readFileSync } from 'node:fs';
import { checkServerIdentity } from 'node:tls';
import { AsyncLocalStorage } from 'node:async_hooks';
import { recordDbQuery, setPoolStatsProvider, slowQueryThresholdMs } from '../lib/logStore';

const queryScope = new AsyncLocalStorage<{ client: pg.PoolClient; active: boolean }>();

pg.types.setTypeParser(1184, (val) => val);
pg.types.setTypeParser(1114, (val) => val);

const production = process.env.NODE_ENV === 'production';
const host = process.env.PG_HOST?.trim() || (production ? '' : '127.0.0.1');
const database = process.env.PG_DATABASE?.trim() || (production ? '' : 'memolab');
const user = process.env.PG_USER?.trim() || (production ? '' : 'postgres');
const local = host.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(host);
if (production && (!host || !database || !user || (!local && !process.env.PG_PASSWORD))) {
  throw new Error('Production PostgreSQL requires explicit PG_HOST, PG_DATABASE, PG_USER, and a password for remote TCP');
}
const verifyTls = !host.startsWith('/') && (process.env.PG_SSL === 'true' || (process.env.PG_SSL !== 'false' && production && !local));
const caFile = process.env.PG_SSL_CA_FILE?.trim();
const pool = new pg.Pool({
  host,
  port: Number(process.env.PG_PORT || 5432),
  database,
  user,
  password: process.env.PG_PASSWORD,
  ssl: verifyTls ? {
    rejectUnauthorized: true,
    checkServerIdentity: (_hostname, certificate) => checkServerIdentity(host, certificate),
    ...(caFile && { ca: readFileSync(caFile) }),
  } : false,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[db] PostgreSQL pool error:', err.message);
});

setPoolStatsProvider(() => ({
  totalCount: pool.totalCount,
  idleCount: pool.idleCount,
  waitingCount: pool.waitingCount,
  max: 20,
}));

async function executeTimed<T = any>(
  executor: (sql: string, params?: any[]) => Promise<pg.QueryResult<T>>,
  sql: string,
  params?: any[],
): Promise<pg.QueryResult<T>> {
  const start = performance.now();
  try {
    const result = await executor(sql, params);
    const durationMs = performance.now() - start;
    const slow = durationMs >= slowQueryThresholdMs();
    recordDbQuery({
      durationMs,
      slow,
      errored: false,
      ...(slow ? { sql, rowCount: result.rowCount } : {}),
    });
    return result;
  } catch (err: any) {
    const durationMs = performance.now() - start;
    recordDbQuery({
      durationMs,
      slow: false,
      errored: true,
      sql,
      code: typeof err?.code === 'string' ? err.code : undefined,
      errorMessage: err?.message,
    });
    throw err;
  }
}

export async function query<T = any>(sql: string, params?: any[]): Promise<pg.QueryResult<T>> {
  const scope = queryScope.getStore();
  return scope?.active
    ? executeTimed<T>((s, p) => scope.client.query<T>(s, p), sql, params)
    : executeTimed<T>((s, p) => pool.query<T>(s, p), sql, params);
}

export async function getOne<T = any>(sql: string, params?: any[]): Promise<T | undefined> {
  const result = await query<T>(sql, params);
  return result.rows[0] as T | undefined;
}

export async function getAll<T = any>(sql: string, params?: any[]): Promise<T[]> {
  const result = await query<T>(sql, params);
  return result.rows as T[];
}

export async function run(sql: string, params?: any[]): Promise<{ rowCount: number }> {
  const result = await query(sql, params);
  return { rowCount: result.rowCount ?? 0 };
}

export async function runReturning<T = any>(sql: string, params?: any[]): Promise<T | undefined> {
  const result = await query<T>(sql, params);
  return result.rows[0] as T | undefined;
}

export async function transaction<T>(fn: (q: (sql: string, params?: any[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  const parent = queryScope.getStore();
  if (parent?.active) {
    return fn((sql, params) => executeTimed((s, p) => parent.client.query(s, p), sql, params));
  }
  const client = await pool.connect();
  const scope = { client, active: true };
  try {
    await client.query('BEGIN');
    const q = (sql: string, params?: any[]) => executeTimed((s, p) => client.query(s, p), sql, params);
    const result = await queryScope.run(scope, () => fn(q));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    scope.active = false;
    client.release();
  }
}

export { pool };
