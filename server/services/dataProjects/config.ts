import { readFileSync } from 'node:fs';
import { checkServerIdentity } from 'node:tls';
import pg from 'pg';
import { DEFAULT_STORAGE_MAX_UPLOAD_BYTES } from '../storage/config';

export class DataProjectError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public retryable = false,
    public details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DataProjectError';
  }
}

export interface DataProjectsConfig {
  enabled: boolean;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  sslCaFile: string;
  maxCsvBytes: number;
  maxCsvRows: number;
  maxCsvColumns: number;
  maxFieldChars: number;
  previewSampleRows: number;
  queryMaxRows: number;
  queryTimeoutMs: number;
  importTimeoutMs: number;
  notePayloadMaxBytes: number;
}

function boundedInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new DataProjectError('configuration', `Invalid ${name} configuration value`, 503);
  }
  return parsed;
}

export function dataProjectsConfig(): DataProjectsConfig {
  const port = boundedInt('ANALYTICS_PG_PORT', 5432, 1, 65535);
  return {
    enabled: process.env.DATA_PROJECTS_ENABLED === 'true',
    host: process.env.ANALYTICS_PG_HOST?.trim() || '',
    port,
    database: process.env.ANALYTICS_PG_DATABASE?.trim() || '',
    user: process.env.ANALYTICS_PG_USER?.trim() || '',
    password: process.env.ANALYTICS_PG_PASSWORD ?? '',
    ssl: process.env.ANALYTICS_PG_SSL === 'true',
    sslCaFile: process.env.ANALYTICS_PG_SSL_CA_FILE?.trim() || '',
    maxCsvBytes: boundedInt(
      'DATA_PROJECTS_MAX_CSV_BYTES', DEFAULT_STORAGE_MAX_UPLOAD_BYTES, 1024, DEFAULT_STORAGE_MAX_UPLOAD_BYTES,
    ),
    maxCsvRows: boundedInt('DATA_PROJECTS_MAX_CSV_ROWS', 100_000, 1, 500_000),
    maxCsvColumns: boundedInt('DATA_PROJECTS_MAX_CSV_COLUMNS', 100, 1, 300),
    maxFieldChars: boundedInt('DATA_PROJECTS_MAX_FIELD_CHARS', 32_768, 256, 262_144),
    previewSampleRows: 100,
    queryMaxRows: 1000,
    queryTimeoutMs: 15_000,
    importTimeoutMs: 60_000,
    notePayloadMaxBytes: 192 * 1024,
  };
}

export function assertAnalyticsConfig(config: DataProjectsConfig = dataProjectsConfig()): DataProjectsConfig {
  if (!config.host || !config.database || !config.user) {
    throw new DataProjectError(
      'configuration',
      'Configure ANALYTICS_PG_HOST, ANALYTICS_PG_DATABASE, and ANALYTICS_PG_USER for Data projects',
      503,
    );
  }
  const appDatabase = process.env.PG_DATABASE?.trim() || 'memolab';
  if (config.database === appDatabase) {
    throw new DataProjectError(
      'configuration',
      'Data projects require a dedicated analytics PostgreSQL database separate from the Memolab application database',
      503,
    );
  }
  const production = process.env.NODE_ENV === 'production';
  const local = config.host.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(config.host);
  if (production && (config.user === 'postgres' || (!local && !config.password))) {
    throw new DataProjectError(
      'configuration',
      'Production analytics PostgreSQL requires a dedicated ANALYTICS_PG_USER and a password for remote TCP',
      503,
    );
  }
  return config;
}

export function analyticsTlsOptions(config: DataProjectsConfig): pg.PoolConfig['ssl'] {
  const production = process.env.NODE_ENV === 'production';
  const local = config.host.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(config.host);
  const verifyTls = !config.host.startsWith('/') && (config.ssl || (production && !local));
  if (!verifyTls) return false;
  return {
    rejectUnauthorized: true,
    checkServerIdentity: (_hostname: string, cert: Parameters<typeof checkServerIdentity>[1]) =>
      checkServerIdentity(config.host, cert),
    ...(config.sslCaFile ? { ca: readFileSync(config.sslCaFile) } : {}),
  };
}

export function analyticsConfigKey(config: DataProjectsConfig): string {
  return `${config.host}:${config.port}:${config.database}:${config.user}:${config.ssl}:${config.sslCaFile}`;
}

let cachedProvisioningPool: { key: string; pool: pg.Pool } | null = null;

export function getProvisioningPool(): pg.Pool {
  const config = assertAnalyticsConfig();
  const key = analyticsConfigKey(config);
  if (cachedProvisioningPool && cachedProvisioningPool.key === key) {
    return cachedProvisioningPool.pool;
  }
  if (cachedProvisioningPool) {
    void cachedProvisioningPool.pool.end().catch(() => {});
    cachedProvisioningPool = null;
  }
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: analyticsTlsOptions(config),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => {
    console.error('[data-projects] Analytics provisioning pool error:', err.message);
  });
  cachedProvisioningPool = { key, pool };
  return pool;
}

const scopedPools = new Map<string, { pool: pg.Pool; lastUsed: number; verified?: boolean }>();
const SCOPED_POOL_IDLE_MS = 5 * 60 * 1000;
const MAX_SCOPED_POOLS = 60;

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of scopedPools) {
    if (now - entry.lastUsed > SCOPED_POOL_IDLE_MS) {
      void entry.pool.end().catch(() => {});
      scopedPools.delete(key);
    }
  }
}, 60_000);
cleanupTimer.unref();

export function getOrCreateScopedAnalyticsPool(
  cacheKey: string,
  credentials: { user: string; password: string },
): { pool: pg.Pool; verified: boolean; markVerified: () => void } {
  const config = assertAnalyticsConfig();
  const fullKey = `${analyticsConfigKey(config)}::${cacheKey}`;
  const existing = scopedPools.get(fullKey);
  if (existing) {
    existing.lastUsed = Date.now();
    return {
      pool: existing.pool,
      verified: Boolean(existing.verified),
      markVerified: () => {
        existing.verified = true;
      },
    };
  }
  if (scopedPools.size >= MAX_SCOPED_POOLS) {
    const oldest = [...scopedPools.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]?.[0];
    if (oldest) {
      const removed = scopedPools.get(oldest);
      if (removed) void removed.pool.end().catch(() => {});
      scopedPools.delete(oldest);
    }
  }
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: credentials.user,
    password: credentials.password,
    ssl: analyticsTlsOptions(config),
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: config.queryTimeoutMs,
  });
  pool.on('error', () => {});
  const entry = { pool, lastUsed: Date.now(), verified: false };
  scopedPools.set(fullKey, entry);
  return {
    pool,
    verified: false,
    markVerified: () => {
      entry.verified = true;
    },
  };
}

export function closeProjectScopedPools(projectId: string): void {
  const suffix = `::${projectId}:`;
  for (const [key, entry] of scopedPools) {
    if (key.includes(suffix)) {
      void entry.pool.end().catch(() => {});
      scopedPools.delete(key);
    }
  }
}

export async function closeAnalyticsPools(): Promise<void> {
  if (cachedProvisioningPool) {
    await cachedProvisioningPool.pool.end().catch(() => {});
    cachedProvisioningPool = null;
  }
  const closers: Promise<void>[] = [];
  for (const [key, entry] of scopedPools) {
    closers.push(entry.pool.end().catch(() => {}));
    scopedPools.delete(key);
  }
  await Promise.all(closers);
}

export function quoteIdent(identifier: string): string {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(identifier)) {
    throw new DataProjectError('invalid_identifier', `Invalid PostgreSQL identifier: ${identifier}`, 400);
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function sanitizeAnalyticsError(error: unknown): string {
  return String((error as any)?.message || 'Analytics database operation failed')
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection]')
    .replace(/password\s*=\s*\S+/gi, 'password=[redacted]')
    .slice(0, 500);
}
