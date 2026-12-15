import { NOTE_ARTIFACT_SCHEMA } from './noteArtifacts';
import { pool, query, transaction } from './pg';
import { storageConfig, StorageError } from '../services/storage/config';

export const STORAGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS storage_migrations(version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS storage_workspaces(
  id TEXT PRIMARY KEY,
  quota_bytes BIGINT NOT NULL CHECK(quota_bytes>0),
  used_bytes BIGINT NOT NULL DEFAULT 0 CHECK(used_bytes>=0),
  reserved_bytes BIGINT NOT NULL DEFAULT 0 CHECK(reserved_bytes>=0)
);
CREATE TABLE IF NOT EXISTS storage_folders(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES storage_workspaces(id),
  parent_id TEXT,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#818cf8',
  revision INTEGER NOT NULL DEFAULT 1,
  trashed_at TIMESTAMPTZ,
  trash_operation TEXT,
  trashed_by TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,parent_id) REFERENCES storage_folders(workspace_id,id),
  CHECK(parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX IF NOT EXISTS storage_folder_names ON storage_folders(workspace_id,COALESCE(parent_id,''),LOWER(name)) WHERE trashed_at IS NULL AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS storage_files(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES storage_workspaces(id),
  folder_id TEXT,
  name TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size BIGINT NOT NULL CHECK(size>0),
  sha256 TEXT,
  state TEXT NOT NULL CHECK(state IN('storing','ready','failed','deleting','deleted')),
  revision INTEGER NOT NULL DEFAULT 1,
  trashed_at TIMESTAMPTZ,
  trash_operation TEXT,
  trashed_by TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id,id),
  FOREIGN KEY(workspace_id,folder_id) REFERENCES storage_folders(workspace_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS storage_file_names ON storage_files(workspace_id,COALESCE(folder_id,''),LOWER(name)) WHERE trashed_at IS NULL AND deleted_at IS NULL AND state<>'deleted';
CREATE INDEX IF NOT EXISTS storage_files_browse ON storage_files(workspace_id,folder_id,updated_at,id);
CREATE INDEX IF NOT EXISTS storage_files_trash ON storage_files(trashed_at) WHERE trashed_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS storage_objects(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN('original','thumbnail')),
  location JSONB NOT NULL,
  object_key TEXT NOT NULL,
  size BIGINT NOT NULL CHECK(size>=0),
  sha256 TEXT,
  state TEXT NOT NULL CHECK(state IN('pending','stored','deleting','deleted')),
  accounted BOOLEAN NOT NULL DEFAULT FALSE,
  reservation BIGINT NOT NULL DEFAULT 0 CHECK(reservation>=0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY(workspace_id,file_id) REFERENCES storage_files(workspace_id,id),
  UNIQUE(file_id,kind)
);
CREATE TABLE IF NOT EXISTS storage_uploads(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES storage_workspaces(id),
  file_id TEXT NOT NULL REFERENCES storage_files(id),
  idempotency_key TEXT NOT NULL,
  input JSONB NOT NULL,
  size BIGINT NOT NULL CHECK(size>0),
  received_bytes BIGINT NOT NULL DEFAULT 0,
  reservation BIGINT NOT NULL CHECK(reservation>=0),
  spool_path TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN('awaiting_bytes','receiving','queued','storing','ready','failed','cancel_requested','cancelled','expired')),
  error TEXT,
  actor TEXT NOT NULL,
  grant_version TEXT NOT NULL,
  transfer_token TEXT,
  transfer_expires_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '24 hours',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id,idempotency_key)
);
CREATE TABLE IF NOT EXISTS storage_jobs(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN('upload','delete','thumbnail')),
  file_id TEXT NOT NULL REFERENCES storage_files(id),
  upload_id TEXT REFERENCES storage_uploads(id),
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN('queued','running','ready','failed','cancelled')),
  stage TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_expires_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  progress INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(kind,file_id)
);
CREATE INDEX IF NOT EXISTS storage_jobs_due ON storage_jobs(next_run_at) WHERE state IN('queued','running');
CREATE TABLE IF NOT EXISTS storage_job_items(operation_id TEXT NOT NULL,kind TEXT NOT NULL,target_id TEXT NOT NULL,status TEXT NOT NULL,error TEXT,PRIMARY KEY(operation_id,kind,target_id));
CREATE TABLE IF NOT EXISTS storage_workers(id TEXT PRIMARY KEY,heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE TABLE IF NOT EXISTS storage_projects(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES storage_workspaces(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#818cf8',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(workspace_id,id)
);
CREATE TABLE IF NOT EXISTS storage_project_files(workspace_id TEXT NOT NULL,project_id TEXT NOT NULL,file_id TEXT NOT NULL,PRIMARY KEY(project_id,file_id),FOREIGN KEY(workspace_id,project_id) REFERENCES storage_projects(workspace_id,id) ON DELETE CASCADE,FOREIGN KEY(workspace_id,file_id) REFERENCES storage_files(workspace_id,id));
CREATE TABLE IF NOT EXISTS storage_project_folders(workspace_id TEXT NOT NULL,project_id TEXT NOT NULL,folder_id TEXT NOT NULL,PRIMARY KEY(project_id,folder_id),FOREIGN KEY(workspace_id,project_id) REFERENCES storage_projects(workspace_id,id) ON DELETE CASCADE,FOREIGN KEY(workspace_id,folder_id) REFERENCES storage_folders(workspace_id,id));
CREATE TABLE IF NOT EXISTS storage_share_links(
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES storage_workspaces(id),
  file_id TEXT,
  folder_id TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  actor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  CHECK((file_id IS NOT NULL)::int+(folder_id IS NOT NULL)::int=1),
  FOREIGN KEY(workspace_id,file_id) REFERENCES storage_files(workspace_id,id),
  FOREIGN KEY(workspace_id,folder_id) REFERENCES storage_folders(workspace_id,id)
);
CREATE TABLE IF NOT EXISTS storage_events(id BIGSERIAL PRIMARY KEY,workspace_id TEXT NOT NULL DEFAULT 'default',actor TEXT NOT NULL,action TEXT NOT NULL,target_id TEXT,operation_id TEXT UNIQUE,details JSONB NOT NULL DEFAULT '{}'::JSONB,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
ALTER TABLE storage_files ADD COLUMN IF NOT EXISTS owner_domain TEXT NOT NULL DEFAULT 'storage';
ALTER TABLE storage_files ADD COLUMN IF NOT EXISTS owner_id TEXT;
ALTER TABLE storage_files ADD COLUMN IF NOT EXISTS owner_version_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS storage_owned_original ON storage_files(owner_domain,owner_version_id) WHERE owner_version_id IS NOT NULL;
ALTER TABLE storage_projects ADD COLUMN IF NOT EXISTS owner_domain TEXT;
ALTER TABLE storage_projects ADD COLUMN IF NOT EXISTS owner_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS storage_managed_project ON storage_projects(owner_domain,owner_id) WHERE owner_domain IS NOT NULL;
`;

const SCHEMA_CACHE_TTL_MS = 30_000;
let storageSchemaCache: { key: string; verifiedAt: number } | null = null;

function storageCacheKey(): string {
  return `${process.env.PG_DATABASE || ''}:${pool.options.options || ''}`;
}

export function invalidateStorageSchemaCache(): void {
  storageSchemaCache = null;
}

export async function migrateStorage() {
  invalidateStorageSchemaCache();
  await transaction(async (q) => {
    await q("SELECT pg_advisory_xact_lock(hashtext('storage-schema-v1'))");
    await q(STORAGE_SCHEMA);
    await q(
      "INSERT INTO storage_workspaces(id,quota_bytes) VALUES('default',$1) ON CONFLICT(id) DO UPDATE SET quota_bytes=EXCLUDED.quota_bytes",
      [storageConfig().quota],
    );
    await q('INSERT INTO storage_migrations(version) VALUES(1) ON CONFLICT DO NOTHING');
    await q('INSERT INTO storage_migrations(version) VALUES(2) ON CONFLICT DO NOTHING');
    if (!(await q('SELECT version FROM storage_migrations WHERE version=3')).rowCount) {
      await q(NOTE_ARTIFACT_SCHEMA);
      await q('INSERT INTO storage_migrations(version) VALUES(3)');
    }
    if (!(await q('SELECT version FROM storage_migrations WHERE version=4')).rowCount) {
      await q(`
        ALTER TABLE storage_files DROP CONSTRAINT IF EXISTS storage_files_owner_domain_check;
        ALTER TABLE storage_files ADD CONSTRAINT storage_files_owner_domain_check CHECK(owner_domain IN('storage','notes','database'));
        ALTER TABLE storage_projects DROP CONSTRAINT IF EXISTS storage_projects_owner_domain_check;
        ALTER TABLE storage_projects ADD CONSTRAINT storage_projects_owner_domain_check CHECK(owner_domain IN('notes','database'));
      `);
      await q('INSERT INTO storage_migrations(version) VALUES(4)');
    }
    if (!(await q('SELECT version FROM storage_migrations WHERE version=5')).rowCount) {
      await q(`
        ALTER TABLE storage_files ADD COLUMN IF NOT EXISTS uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS idx_storage_files_uploaded_by ON storage_files(uploaded_by_user_id) WHERE deleted_at IS NULL;
      `);
      await q('INSERT INTO storage_migrations(version) VALUES(5)');
    }
  });
  storageSchemaCache = { key: storageCacheKey(), verifiedAt: Date.now() };
}

export async function requireStorage(minVersion = 2) {
  if (!storageConfig().enabled) {
    throw new StorageError('disabled', 'Storage is not enabled', 503);
  }
  const key = `${storageCacheKey()}:v${minVersion}`;
  if (storageSchemaCache && storageSchemaCache.key === key && Date.now() - storageSchemaCache.verifiedAt < SCHEMA_CACHE_TTL_MS) {
    return;
  }
  const version = await query('SELECT COALESCE(MAX(version),0) AS version FROM storage_migrations')
    .then(result => Number(result.rows[0]?.version || 0))
    .catch(error => {
      if (error.code === '42P01') return 0;
      throw error;
    });
  if (version < minVersion) {
    throw new StorageError('migration_required', 'Run db:migrate before enabling Storage', 503);
  }
  storageSchemaCache = { key, verifiedAt: Date.now() };
}
