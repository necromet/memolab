import type { PoolClient } from 'pg';
import {
  analyticsConfigKey,
  assertAnalyticsConfig,
  dataProjectsConfig,
  DataProjectError,
  getProvisioningPool,
  quoteIdent,
} from '../services/dataProjects/config';

export const DATA_PROJECTS_CATALOG_SCHEMA = 'dp_catalog';
export const DATA_PROJECTS_SCHEMA_VERSION = 1;

export const DATA_PROJECTS_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS dp_catalog;
REVOKE ALL ON SCHEMA dp_catalog FROM PUBLIC;
DO $$
BEGIN
  EXECUTE 'REVOKE CREATE ON SCHEMA public FROM PUBLIC';
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END
$$;

CREATE TABLE IF NOT EXISTS dp_catalog.migrations (
  version INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dp_catalog.projects (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  schema_name TEXT NOT NULL UNIQUE,
  author_role TEXT NOT NULL UNIQUE,
  author_password_encrypted TEXT NOT NULL,
  reader_role TEXT NOT NULL UNIQUE,
  reader_password_encrypted TEXT NOT NULL,
  provisioning_state TEXT NOT NULL CHECK (provisioning_state IN ('provisioning', 'ready', 'failed')),
  provisioning_error TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dp_catalog.datasets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES dp_catalog.projects(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  columns_json JSONB NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  source_file_id TEXT NOT NULL,
  source_file_name TEXT NOT NULL,
  source_sha256 TEXT NOT NULL,
  source_size BIGINT NOT NULL CHECK (source_size >= 0),
  import_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, table_name)
);

CREATE INDEX IF NOT EXISTS dp_datasets_project_idx
  ON dp_catalog.datasets (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS dp_catalog.dataset_imports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES dp_catalog.projects(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('upload', 'storage')),
  storage_upload_id TEXT,
  storage_file_id TEXT,
  file_name TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size >= 0),
  source_sha256 TEXT,
  table_name TEXT,
  display_name TEXT,
  mapping_json JSONB,
  mapping_fingerprint TEXT,
  commit_idempotency_key TEXT,
  state TEXT NOT NULL CHECK (state IN ('uploading', 'uploaded', 'importing', 'ready', 'failed', 'cancelled')),
  dataset_id TEXT REFERENCES dp_catalog.datasets(id) ON DELETE SET NULL,
  row_count INTEGER,
  error TEXT,
  error_row INTEGER,
  error_column TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS dp_dataset_imports_project_idx
  ON dp_catalog.dataset_imports (project_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS dp_dataset_imports_commit_idem_uniq
  ON dp_catalog.dataset_imports (project_id, commit_idempotency_key)
  WHERE commit_idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS dp_catalog.saved_views (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES dp_catalog.projects(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  physical_name TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  columns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  status TEXT NOT NULL CHECK (status IN ('staging', 'ready', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, physical_name)
);

CREATE UNIQUE INDEX IF NOT EXISTS dp_saved_views_name_uniq
  ON dp_catalog.saved_views (project_id, LOWER(display_name))
  WHERE status <> 'failed';

CREATE TABLE IF NOT EXISTS dp_catalog.saved_view_revisions (
  id TEXT PRIMARY KEY,
  view_id TEXT NOT NULL REFERENCES dp_catalog.saved_views(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES dp_catalog.projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  display_name TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  columns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL CHECK (status IN ('staged', 'active', 'superseded', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  activated_at TIMESTAMPTZ,
  UNIQUE (view_id, revision)
);

CREATE INDEX IF NOT EXISTS dp_saved_view_revisions_view_idx
  ON dp_catalog.saved_view_revisions (view_id, revision DESC);
`;

const SCHEMA_CACHE_TTL_MS = 30_000;
let schemaCache: { key: string; verifiedAt: number } | null = null;

export function invalidateDataProjectsSchemaCache(): void {
  schemaCache = null;
}

export async function withAnalyticsTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  pool = getProvisioningPool(),
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function analyticsQuery<T = any>(sql: string, params?: any[]) {
  const pool = getProvisioningPool();
  return pool.query<T>(sql, params);
}

export async function migrateDataProjects(): Promise<{ version: number; database: string }> {
  invalidateDataProjectsSchemaCache();
  const config = assertAnalyticsConfig();
  const pool = getProvisioningPool();
  await withAnalyticsTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('data-projects-catalog-v1'))");
    await client.query(DATA_PROJECTS_SCHEMA_SQL);
    await client.query(
      'INSERT INTO dp_catalog.migrations(version) VALUES($1) ON CONFLICT DO NOTHING',
      [DATA_PROJECTS_SCHEMA_VERSION],
    );
    const datasets = await client.query(
      `SELECT p.schema_name, p.reader_role, d.table_name
       FROM dp_catalog.datasets d
       JOIN dp_catalog.projects p ON p.id = d.project_id
       JOIN information_schema.tables t
         ON t.table_schema = p.schema_name AND t.table_name = d.table_name
       WHERE p.provisioning_state = 'ready'`,
    );
    for (const row of datasets.rows) {
      await client.query(
        `GRANT SELECT ON ${quoteIdent(row.schema_name)}.${quoteIdent(row.table_name)} TO ${quoteIdent(row.reader_role)}`,
      );
    }
  }, pool);
  schemaCache = { key: analyticsConfigKey(config), verifiedAt: Date.now() };
  return { version: DATA_PROJECTS_SCHEMA_VERSION, database: config.database };
}

export async function dataProjectsSchemaVersion(): Promise<number> {
  const pool = getProvisioningPool();
  try {
    const result = await pool.query('SELECT COALESCE(MAX(version), 0) AS version FROM dp_catalog.migrations');
    return Number(result.rows[0]?.version || 0);
  } catch (error: any) {
    if (error?.code === '42P01' || error?.code === '3F000') return 0;
    throw error;
  }
}

export async function requireDataProjects() {
  const config = dataProjectsConfig();
  if (!config.enabled) {
    throw new DataProjectError('disabled', 'Data projects are not enabled', 503);
  }
  assertAnalyticsConfig(config);
  const key = analyticsConfigKey(config);
  if (schemaCache && schemaCache.key === key && Date.now() - schemaCache.verifiedAt < SCHEMA_CACHE_TTL_MS) {
    return config;
  }
  let version = 0;
  try {
    version = await dataProjectsSchemaVersion();
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('analytics_unavailable', 'Analytics PostgreSQL database is unreachable', 503, true);
  }
  if (version < DATA_PROJECTS_SCHEMA_VERSION) {
    throw new DataProjectError('migration_required', 'Run db:migrate before enabling Data projects', 503);
  }
  schemaCache = { key, verifiedAt: Date.now() };
  return config;
}
