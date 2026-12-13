import { getOne } from './pg';
import { StorageError } from '../services/storage/config';

export const NOTE_ARTIFACT_SCHEMA = `
ALTER TABLE storage_files DROP CONSTRAINT IF EXISTS storage_files_owner_domain_check;
ALTER TABLE storage_files ADD CONSTRAINT storage_files_owner_domain_check CHECK(owner_domain IN('storage','notes','database'));
ALTER TABLE storage_projects DROP CONSTRAINT IF EXISTS storage_projects_owner_domain_check;
ALTER TABLE storage_projects ADD CONSTRAINT storage_projects_owner_domain_check CHECK(owner_domain IN('notes','database'));
ALTER TABLE storage_objects DROP CONSTRAINT IF EXISTS storage_objects_kind_check;
ALTER TABLE storage_objects ADD CONSTRAINT storage_objects_kind_check CHECK(kind IN('original','thumbnail','note-manifest') OR kind ~ '^image-[0-9]+$');
ALTER TABLE storage_jobs DROP CONSTRAINT IF EXISTS storage_jobs_kind_check;
ALTER TABLE storage_jobs ADD CONSTRAINT storage_jobs_kind_check CHECK(kind IN('upload','delete','thumbnail','note-copy','note-preview'));
CREATE TABLE IF NOT EXISTS note_artifacts(
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  title TEXT NOT NULL,
  current_version_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS note_artifacts_note ON note_artifacts(note_id);
CREATE TABLE IF NOT EXISTS note_artifact_versions(
  id TEXT PRIMARY KEY REFERENCES storage_files(id),
  artifact_id TEXT NOT NULL REFERENCES note_artifacts(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','ready','collected')),
  parser_version INTEGER NOT NULL DEFAULT 1,
  provenance JSONB NOT NULL,
  unreferenced_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS note_artifact_retention ON note_artifact_versions(unreferenced_at) WHERE status <> 'collected';
CREATE TABLE IF NOT EXISTS note_artifact_imports(
  id TEXT PRIMARY KEY REFERENCES storage_uploads(id),
  version_id TEXT NOT NULL UNIQUE REFERENCES note_artifact_versions(id),
  note_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request JSONB NOT NULL,
  UNIQUE(note_id,idempotency_key)
);
CREATE TABLE IF NOT EXISTS note_artifact_presentations(
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES note_artifact_versions(id),
  options JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS note_artifact_publications(
  note_id TEXT NOT NULL,
  presentation_id TEXT NOT NULL REFERENCES note_artifact_presentations(id),
  revision INTEGER NOT NULL,
  original_sha256 TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL,
  PRIMARY KEY(note_id,presentation_id)
);
CREATE INDEX IF NOT EXISTS note_artifact_publications_presentation ON note_artifact_publications(presentation_id);
`;

export async function noteArtifactSchemaReady() {
  const registry = await getOne("SELECT to_regclass('storage_migrations') AS registry");
  return !!registry?.registry && !!(await getOne('SELECT version FROM storage_migrations WHERE version=3'));
}

export async function requireNoteArtifactSchema() {
  if (!(await noteArtifactSchemaReady())) {
    throw new StorageError('artifact_migration_required', 'Run db:migrate to initialize note artifacts.', 503);
  }
}
