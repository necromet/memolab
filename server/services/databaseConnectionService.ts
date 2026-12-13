import crypto from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { isPublicAddress } from '../lib/urlSafety';
import pg from 'pg';
import { parse } from 'pgsql-ast-parser';
import { getAll, getOne, query } from '../db/pg.js';
import { setExplorerPoolStatsProvider } from '../lib/logStore.js';
import { stripTrailingSemicolons } from './dataProjects/sqlValidation.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const TAG_LENGTH = 16;
const MAX_ROWS = 1000;
const MAX_TIMEOUT_MS = 30_000;
const POOL_IDLE_MS = 5 * 60 * 1000;
const MAX_CACHED_POOLS = 50;

export class DatabaseConnectionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'DatabaseConnectionError';
    this.status = status;
  }
}

export interface ConnectionRow {
  id: string; name: string; host: string; port: number; database_name: string;
  username: string; password_encrypted: string; ssl: boolean; created_at: string; updated_at: string;
}

export interface PublicConnection {
  id: string; name: string; host: string; port: number; database: string;
  user: string; ssl: boolean; created_at?: string; updated_at?: string;
}

export function isApplicationDatabase(database: string): boolean {
  const appDatabase = process.env.PG_DATABASE?.trim() || 'memolab';
  return typeof database !== 'string' || !database.trim() || database.trim() === appDatabase;
}

export function assertExplorerDatabase(database: string): void {
  if (isApplicationDatabase(database)) {
    throw new DatabaseConnectionError(
      'The explorer cannot access the application database. Connect to a separate PostgreSQL database (not the Memolab application database) using a restricted read-only role, or configure EXPLORER_PG_* in .env.',
      403,
    );
  }
}

const poolCache = new Map<string, { pool: pg.Pool; lastUsed: number; roleVerified?: boolean }>();
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of poolCache) if (now - entry.lastUsed > POOL_IDLE_MS) closeConnectionPool(id);
}, 60_000);
cleanupTimer.unref();

let cachedKeySource: string | undefined;
let cachedDerivedKey: Buffer | undefined;

function deriveKey(): Buffer {
  const source = process.env.DB_ENCRYPTION_KEY || process.env.SESSION_SECRET || 'insecure-fallback-key-do-not-use-in-production';
  if (cachedDerivedKey && cachedKeySource === source) return cachedDerivedKey;
  cachedDerivedKey = crypto.scryptSync(source, 'db-pw-salt-v2', 32);
  cachedKeySource = source;
  return cachedDerivedKey;
}

export function encryptDatabasePassword(password: string): string {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function decryptEncryptedDatabasePassword(encoded: string): string {
  const data = Buffer.from(encoded, 'base64');
  if (data.length < IV_LENGTH + TAG_LENGTH) throw new Error('Invalid encrypted database password');
  const decipher = crypto.createDecipheriv(ALGORITHM, deriveKey(), data.subarray(0, IV_LENGTH));
  decipher.setAuthTag(data.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
  return Buffer.concat([decipher.update(data.subarray(IV_LENGTH + TAG_LENGTH)), decipher.final()]).toString('utf8');
}

function decryptDatabasePassword(encoded: string): string {
  try {
    return decryptEncryptedDatabasePassword(encoded);
  } catch {
    return Buffer.from(encoded, 'base64').toString('utf8');
  }
}

export function defaultExplorerConnection(): PublicConnection | null {
  const env = process.env;
  if (!env.EXPLORER_PG_HOST || !env.EXPLORER_PG_DATABASE || !env.EXPLORER_PG_USER) return null;
  assertExplorerDatabase(env.EXPLORER_PG_DATABASE);
  return {
  id: 'default',
  name: 'Default Database (PostgreSQL)',
  host: env.EXPLORER_PG_HOST,
  port: Number(env.EXPLORER_PG_PORT || 5432),
  database: env.EXPLORER_PG_DATABASE,
  user: env.EXPLORER_PG_USER,
  ssl: env.EXPLORER_PG_SSL === 'true',
  };
}

type PublicConnectionRow = Omit<ConnectionRow, 'password_encrypted'>;
const publicConnectionFields = 'id, name, host, port, database_name, username, ssl, created_at, updated_at';

function publicConnection(row: PublicConnectionRow): PublicConnection {
  return { id: row.id, name: row.name, host: row.host, port: row.port, database: row.database_name, user: row.username, ssl: row.ssl, created_at: row.created_at, updated_at: row.updated_at };
}

export async function listDatabaseConnections(): Promise<PublicConnection[]> {
  const custom = (await getAll<PublicConnectionRow>(`SELECT ${publicConnectionFields} FROM database_connections ORDER BY created_at DESC`))
    .map(publicConnection)
    .filter(connection => !isApplicationDatabase(connection.database));
  let defaultConnection: PublicConnection | null = null;
  try {
    defaultConnection = defaultExplorerConnection();
  } catch (error: any) {
    console.warn('[databaseConnectionService] Ignoring invalid EXPLORER_PG_* configuration:', error?.message);
  }
  return [...(defaultConnection ? [defaultConnection] : []), ...custom];
}

export async function findDatabaseConnection(id: string): Promise<PublicConnection | null> {
  if (id === 'default') return defaultExplorerConnection();
  const row = await getOne<PublicConnectionRow>(`SELECT ${publicConnectionFields} FROM database_connections WHERE id = $1`, [id]);
  if (!row || isApplicationDatabase(row.database_name)) return null;
  return publicConnection(row);
}

export async function createDatabaseConnection(input: any): Promise<string> {
  assertExplorerDatabase(input.database);
  await explorerEndpoint(input.host, Number(input.port || 5432), input.ssl === true);
  const id = crypto.randomBytes(16).toString('hex');
  await query(`INSERT INTO database_connections (id, name, host, port, database_name, username, password_encrypted, ssl) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, input.name, input.host, input.port || 5432, input.database, input.user, encryptDatabasePassword(input.password), input.ssl === true]);
  return id;
}

export async function updateDatabaseConnection(id: string, input: any): Promise<boolean> {
  if (input.database !== undefined) assertExplorerDatabase(input.database);
  const columns: Record<string, string> = { name: 'name', host: 'host', port: 'port', database: 'database_name', user: 'username', ssl: 'ssl' };
  const sets: string[] = []; const params: any[] = [];
  for (const [key, column] of Object.entries(columns)) if (input[key] !== undefined) { params.push(input[key]); sets.push(`${column} = $${params.length}`); }
  if (input.password !== undefined && input.password !== '') { params.push(encryptDatabasePassword(input.password)); sets.push(`password_encrypted = $${params.length}`); }
  sets.push('updated_at = NOW()'); params.push(id);
  const result = await query(`UPDATE database_connections SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  if (result.rowCount) closeConnectionPool(id);
  return Boolean(result.rowCount);
}

export async function deleteDatabaseConnection(id: string): Promise<void> {
  if (id === 'default') throw new DatabaseConnectionError('Cannot delete default system connection', 400);
  closeConnectionPool(id);
  await query('DELETE FROM database_connections WHERE id = $1', [id]);
}

const endpointKey = (host: string, port: number) => `${host.toLowerCase()}:${port}`;

async function explorerEndpoint(host: string, port: number, ssl: boolean): Promise<pg.PoolConfig> {
  const production = process.env.NODE_ENV === 'production';
  if (typeof host !== 'string' || !host || (!isIP(host) && !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host)) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DatabaseConnectionError('Invalid PostgreSQL destination', 400);
  }
  const configured = (process.env.EXPLORER_ALLOWED_ENDPOINTS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  const defaultHost = process.env.EXPLORER_PG_HOST;
  const defaultPort = Number(process.env.EXPLORER_PG_PORT || 5432);
  const allowed = new Set([...configured, ...(defaultHost ? [endpointKey(defaultHost, defaultPort)] : [])]);
  if (production && !allowed.has(endpointKey(host, port))) throw new DatabaseConnectionError('PostgreSQL destination is not approved', 403);

  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const caFile = process.env.EXPLORER_PG_SSL_CA_FILE?.trim();
  const tls = ssl || (production && !local) ? {
    rejectUnauthorized: true,
    checkServerIdentity: (_hostname: string, cert: Parameters<typeof checkServerIdentity>[1]) => checkServerIdentity(host, cert),
    ...(caFile && { ca: readFileSync(caFile) }),
  } : false;
  if (!production || isIP(host)) return { host, port, ssl: tls };

  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) =>
    !(local && (address === '127.0.0.1' || address === '::1')) &&
    !allowed.has(endpointKey(address, port)) && !isPublicAddress(address)
  )) throw new DatabaseConnectionError('PostgreSQL destination resolves to an unapproved address', 403);
  // Use the checked address for the socket and the approved hostname for TLS identity.
  const address = addresses[0].address;
  return { host: address, port, ssl: tls && { ...tls, ...(host !== 'localhost' && { servername: host }) } };
}

export async function getConnectionPool(id: string): Promise<pg.Pool | null> {
  const cached = poolCache.get(id);
  if (cached) { cached.lastUsed = Date.now(); return cached.pool; }
  if (id === 'default') {
    const connection = defaultExplorerConnection();
    if (!connection) return null;
    const endpoint = await explorerEndpoint(connection.host, connection.port, connection.ssl);
    const existing = poolCache.get(id);
    if (existing) return existing.pool;
    const pool = new pg.Pool({
      ...endpoint,
      database: connection.database,
      user: connection.user,
      password: process.env.EXPLORER_PG_PASSWORD,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: MAX_TIMEOUT_MS,
    });
    pool.on('error', () => {});
    poolCache.set('default', { pool, lastUsed: Date.now() });
    return pool;
  }
  const row = await getOne<ConnectionRow>('SELECT * FROM database_connections WHERE id = $1', [id]);
  if (!row) return null;
  assertExplorerDatabase(row.database_name);
  if (poolCache.size >= MAX_CACHED_POOLS) {
    const oldest = [...poolCache.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]?.[0];
    if (oldest) closeConnectionPool(oldest);
  }
  const endpoint = await explorerEndpoint(row.host, row.port, row.ssl);
  const existing = poolCache.get(id);
  if (existing) return existing.pool;
  const pool = new pg.Pool({ ...endpoint, database: row.database_name, user: row.username, password: decryptDatabasePassword(row.password_encrypted), max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, statement_timeout: MAX_TIMEOUT_MS });
  pool.on('error', () => {});
  poolCache.set(id, { pool, lastUsed: Date.now() });
  return pool;
}

export function closeConnectionPool(id: string): void {
  const cached = poolCache.get(id);
  if (cached) { void cached.pool.end().catch(() => {}); poolCache.delete(id); }
}

export function getExplorerPoolStats(): { activeCount: number } {
  return { activeCount: poolCache.size };
}

setExplorerPoolStatsProvider(getExplorerPoolStats);

export async function testDatabaseConnection(input: any): Promise<string> {
  assertExplorerDatabase(input.database);
  const endpoint = await explorerEndpoint(input.host, Number(input.port || 5432), input.ssl === true);
  const pool = new pg.Pool({ ...endpoint, database: input.database, user: input.user, password: input.password, max: 1, connectionTimeoutMillis: 10_000, statement_timeout: MAX_TIMEOUT_MS });
  try { const result = await pool.query('SELECT version()'); return result.rows[0]?.version || ''; }
  finally { await pool.end(); }
}

const ALLOWED_READ_ONLY_ROOT_TYPES = new Set([
  'select',
  'with',
  'with recursive',
  'union',
  'union all',
  'intersect',
  'except',
  'show',
  'values',
]);

const WRAPPABLE_READ_ONLY_ROOT_TYPES = new Set([
  'select',
  'with',
  'with recursive',
  'union',
  'union all',
  'intersect',
  'except',
  'values',
]);

const UNSAFE_AST_TYPES = new Set([
  'insert', 'update', 'delete', 'truncate',
  'create table', 'create index', 'create sequence', 'create extension',
  'create view', 'create materialized view', 'create schema', 'create role', 'create function',
  'alter table', 'alter view', 'alter index', 'alter sequence', 'alter schema', 'alter role',
  'drop table', 'drop view', 'drop materialized view', 'drop index', 'drop sequence', 'drop schema', 'drop role',
  'set', 'commit', 'rollback', 'start transaction', 'prepare', 'deallocate', 'copy',
  'grant', 'revoke', 'refresh materialized view', 'do',
]);

const DISALLOWED_READ_ONLY_FUNCTIONS = new Set([
  'pg_sleep', 'pg_sleep_for', 'pg_sleep_until',
  'pg_read_file', 'pg_read_binary_file', 'pg_stat_file',
  'pg_ls_dir', 'pg_ls_logdir', 'pg_ls_waldir', 'pg_ls_tmpdir',
  'lo_import', 'lo_export', 'lo_get', 'lo_put', 'lo_create', 'lo_unlink',
  'set_config', 'pg_terminate_backend', 'pg_cancel_backend', 'pg_reload_conf', 'pg_rotate_logfile',
  'query_to_xml', 'query_to_json',
  'dblink', 'dblink_exec', 'dblink_connect', 'dblink_send_query',
]);

export function validateReadOnlySql(sql: string): void {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new DatabaseConnectionError('SQL query cannot be empty.', 400);
  }
  let statements: any[];
  try { statements = parse(sql); } catch {
    throw new DatabaseConnectionError('SQL must be one valid read-only PostgreSQL statement. Template values may not be used as identifiers.', 400);
  }
  if (statements.length !== 1) throw new DatabaseConnectionError('Only one SQL statement is allowed.', 400);
  const rootType = String(statements[0]?.type || '').toLowerCase();
  if (!ALLOWED_READ_ONLY_ROOT_TYPES.has(rootType)) {
    throw new DatabaseConnectionError(`Only read-only queries are allowed. ${String(statements[0]?.type || 'statement').toUpperCase()} is not permitted.`, 400);
  }
  const unsafe = findUnsafeStatement(statements[0]);
  if (unsafe) {
    if (unsafe.startsWith('fn:')) {
      throw new DatabaseConnectionError(`Function ${unsafe.slice(3)}() is not permitted in read-only queries.`, 400);
    }
    if (unsafe === 'for_lock') {
      throw new DatabaseConnectionError('Row-locking clauses (FOR UPDATE / FOR SHARE) are not permitted.', 400);
    }
    throw new DatabaseConnectionError(`Only read-only queries are allowed. ${unsafe.toUpperCase()} is not permitted.`, 400);
  }
}

function findUnsafeStatement(value: any): string | null {
  if (!value || typeof value !== 'object') return null;
  if (typeof value.type === 'string') {
    const typeLower = value.type.toLowerCase();
    if (UNSAFE_AST_TYPES.has(typeLower)) return value.type;
    if (typeLower === 'call' && !value.function) return 'call';
    if (typeLower === 'call' && value.function?.name) {
      const fnName = String(value.function.name).toLowerCase();
      if (DISALLOWED_READ_ONLY_FUNCTIONS.has(fnName) || fnName.startsWith('dblink')) {
        return `fn:${fnName}`;
      }
    }
  }
  if (value.for) return 'for_lock';
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) { for (const item of child) { const found = findUnsafeStatement(item); if (found) return found; } }
    else if (child && typeof child === 'object') { const found = findUnsafeStatement(child); if (found) return found; }
  }
  return null;
}

export function parameterizeSqlTemplates(sql: string, state: any): { text: string; values: any[] } {
  const values: any[] = []; const parameterByPath = new Map<string, number>();
  let output = ''; let index = 0; let mode: 'normal' | 'single' | 'double' | 'line' | 'block' | 'dollar' = 'normal'; let dollarTag = '';
  while (index < sql.length) {
    const pair = sql.slice(index, index + 2);
    if (mode === 'line') { output += sql[index]; if (sql[index++] === '\n') mode = 'normal'; continue; }
    if (mode === 'block') { output += sql[index++]; if (pair === '*/') { output += sql[index++]; mode = 'normal'; } continue; }
    if (mode === 'single' || mode === 'double') { const quote = mode === 'single' ? "'" : '"'; output += sql[index++]; if (sql[index - 1] === quote) { if (sql[index] === quote) output += sql[index++]; else mode = 'normal'; } continue; }
    if (mode === 'dollar') { if (sql.startsWith(dollarTag, index)) { output += dollarTag; index += dollarTag.length; mode = 'normal'; } else output += sql[index++]; continue; }
    if (pair === '--') { output += pair; index += 2; mode = 'line'; continue; }
    if (pair === '/*') { output += pair; index += 2; mode = 'block'; continue; }
    if (sql[index] === "'") { output += sql[index++]; mode = 'single'; continue; }
    if (sql[index] === '"') { output += sql[index++]; mode = 'double'; continue; }
    const dollar = sql.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0];
    if (dollar) { output += dollar; index += dollar.length; dollarTag = dollar; mode = 'dollar'; continue; }
    const token = sql.slice(index).match(/^\{\{([A-Za-z0-9_.\[\]]+)\}\}/);
    if (!token) { output += sql[index++]; continue; }
    const path = token[1]; let parameter = parameterByPath.get(path);
    if (!parameter) { const value = readTemplateValue(path, state); if (value === undefined) throw new Error(`Unresolved SQL variable: {{${path}}}`); values.push(value); parameter = values.length; parameterByPath.set(path, parameter); }
    output += `$${parameter}`; index += token[0].length;
  }
  if (/\{\{[^}]+\}\}/.test(output.replace(/'(?:''|[^'])*'/g, "''").replace(/--.*$/gm, ''))) throw new Error('SQL contains an unresolved template.');
  return { text: output, values };
}

function readTemplateValue(path: string, state: any): any {
  const tokens = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  const read = (root: any) => tokens.reduce((value, token) => value == null ? undefined : value[token], root);
  return read(state?.variables) ?? read(state?.variables?.input) ?? read(state);
}

export async function executeReadOnlyExplain(connectionId:string,sql:string,signal?:AbortSignal,values:any[]=[]){
  validateReadOnlySql(sql);
  return executeReadOnlyQuery(connectionId,sql,values,{maxRows:100,timeoutMs:10000,explain:true,signal});
}
export async function executeReadOnlyQuery(connectionId: string, sql: string, values: any[] = [], options: { maxRows?: number; timeoutMs?: number;explain?:boolean;signal?:AbortSignal } = {}) {
  const pool = await getConnectionPool(connectionId);
  if (!pool) throw new DatabaseConnectionError('Saved database connection was not found. Select or create a connection, or configure EXPLORER_PG_* in .env.', 404);
  const maxRows = Math.max(1, Math.min(Number(options.maxRows) || 100, MAX_ROWS));
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || MAX_TIMEOUT_MS, MAX_TIMEOUT_MS));
  validateReadOnlySql(sql);
  options.signal?.throwIfAborted();
  const client = await pool.connect(); const started = Date.now();
  const cancel=()=>{void pool.query('SELECT pg_cancel_backend($1)',[(client as any).processID]).catch(()=>{});};
  options.signal?.addEventListener('abort',cancel,{once:true});
  try {
    const cacheEntry = poolCache.get(connectionId);
    if (!cacheEntry?.roleVerified) {
      const role = (await client.query('SELECT rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user')).rows[0];
      if (!role || role.rolsuper || role.rolcreaterole || role.rolcreatedb) {
        throw new DatabaseConnectionError(
          'Read-only queries require a restricted database role without superuser, role creation, or database creation privileges. Connect with a NOSUPERUSER NOCREATEDB NOCREATEROLE role or configure EXPLORER_PG_* in .env.',
          403,
        );
      }
      if (cacheEntry) cacheEntry.roleVerified = true;
    }
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${Math.trunc(timeoutMs)}`);
    const statementType = String(parse(sql)[0]?.type || '').toLowerCase();
    const cleanedSql = stripTrailingSemicolons(sql);
    const boundedSql = options.explain
      ? `EXPLAIN (FORMAT JSON) ${cleanedSql}`
      : WRAPPABLE_READ_ONLY_ROOT_TYPES.has(statementType)
        ? `SELECT * FROM (${cleanedSql}\n) AS __workflow_query LIMIT ${maxRows + 1}`
        : cleanedSql;
    const result = await client.query({ text: boundedSql, values });
    const truncated = result.rows.length > maxRows;
    const rows = result.rows.slice(0, maxRows);
    await client.query('ROLLBACK');
    return { rows, columns: (result.fields || []).map(field => ({ name: field.name, dataTypeId: field.dataTypeID })), rowCount: rows.length, truncated, executionTime: Date.now() - started };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    const message = sanitizeDatabaseError(error);
    if (error instanceof DatabaseConnectionError || (typeof error?.status === 'number' && error.status >= 400 && error.status < 600)) {
      throw new DatabaseConnectionError(message, error.status);
    }
    throw new Error(message);
  }
  finally { options.signal?.removeEventListener('abort',cancel);client.release(); }
}

export function sanitizeDatabaseError(error: any): string {
  return String(error?.message || 'Database query failed').replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection]').replace(/password\s*=\s*\S+/gi, 'password=[redacted]').slice(0, 500);
}
