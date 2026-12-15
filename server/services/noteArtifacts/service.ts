import { dashboardBlocks, dashboardDescriptor } from './dashboards';
import { isArtifactReference, validateArtifactNode } from '../../../lib/native-agent/noteArtifactNodes';
import { isDatasetStorageSource, isDelimitedDataset, isDelimitedStorageMime, isParquetDataset, noteArtifactVersionPath, PARQUET_STORAGE_MIME, type DatasetStorageSource } from '../../../lib/notes/datasetStorage';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { getOne, getAll, query } from '../../db/pg';
import { requireStorage } from '../../db/storage';
import { requireNoteArtifactSchema } from '../../db/noteArtifacts';
import { defaultLocation, storageProvider, storageConfig, StorageError } from '../storage/config';
import { ensureManagedProject } from '../storage/managedProjects';
import * as repo from '../storage/repository';
import { presentationSchema, validateSelection } from './projection';

const unavailable = () => new StorageError('artifact_unavailable', 'Artifact or presentation is unavailable for this note.', 404);
export const privateBase = (noteId: string) => `/api/notes/${encodeURIComponent(noteId)}/artifacts`;
export const artifactPath = (noteId: string, presentationId: string) => `${privateBase(noteId)}/presentations/${presentationId}`;
export const artifactVersionPath = (noteId: string, artifactId: string, versionId: string) => noteArtifactVersionPath(noteId, { artifactId, versionId });
export const publicArtifactPath = (noteId: string, revision: number, presentationId: string) => `/api/public/notes/${encodeURIComponent(noteId)}/artifacts/${revision}/${presentationId}`;

export async function authoringLocation() {
  if (process.env.NOTE_ARTIFACTS_ENABLED !== 'true') throw new StorageError('artifact_disabled', 'Note artifact authoring is disabled.', 503);
  await requireStorage();
  await requireNoteArtifactSchema();
  const location = defaultLocation();
  if ('publicUrl' in location && location.publicUrl || location.backend !== 'local' && process.env.NOTE_ARTIFACTS_PRIVATE_BUCKET !== 'true') {
    throw new StorageError('artifact_private_storage', 'Configure a private Storage bucket and enable NOTE_ARTIFACTS_PRIVATE_BUCKET.', 503);
  }
  storageProvider(location, { authenticatedReads: true });
  if (!await getOne("SELECT id FROM storage_workers WHERE heartbeat_at > NOW() - INTERVAL '45 seconds' LIMIT 1")) {
    throw new StorageError('artifact_worker_unavailable', 'Start the Storage worker to import note artifacts.', 503, true);
  }
  return location;
}

export async function getImport(noteId: string, id: string) {
  const row = await getOne(`SELECT i.*,v.artifact_id,u.state,u.error,u.size,u.received_bytes,f.original_name,
    j.state AS job_state,j.error AS job_error,j.kind AS job_kind,j.stage AS job_stage,v.status,v.created_at
    FROM note_artifact_imports i JOIN note_artifact_versions v ON v.id=i.version_id
    JOIN storage_uploads u ON u.id=i.id JOIN storage_files f ON f.id=i.version_id
    LEFT JOIN LATERAL (SELECT * FROM storage_jobs WHERE file_id=f.id AND kind IN ('note-copy','note-preview')
       ORDER BY (kind='note-preview') DESC LIMIT 1) j ON TRUE
    WHERE i.note_id=$1 AND i.id=$2`, [noteId, id]);
  if (!row) throw unavailable();
  const state = row.status === 'collected' || ['cancel_requested','cancelled','expired'].includes(row.state) ? 'cancelled'
    : row.status === 'ready' ? 'ready'
    : row.job_state === 'failed' || row.state === 'failed' ? 'failed'
    : row.state === 'ready' || row.job_state === 'running' ? 'processing'
    : row.job_state === 'queued' || ['queued','storing'].includes(row.state) ? 'queued' : 'uploading';
  return { id, artifactId: row.artifact_id, versionId: row.version_id, filename: row.original_name, createdAt: row.created_at, state,
    stage: row.job_kind === 'note-copy' ? 'Copying from Storage' : row.state === 'ready' ? 'Preparing preview' : 'Storing file',
    size: Number(row.size), receivedBytes: Number(row.received_bytes), error: state === 'failed' ? row.job_error || row.error : undefined };
}

export async function listImports(noteId: string) {
  const rows = await getAll(`SELECT i.id FROM note_artifact_imports i JOIN note_artifact_versions v ON v.id=i.version_id
    WHERE i.note_id=$1 AND v.status <> 'collected' AND v.created_at > NOW()-INTERVAL '7 days'
    ORDER BY v.created_at DESC LIMIT 20`, [noteId]);
  return Promise.all(rows.map(row => getImport(noteId, row.id)));
}

export function artifactPreviewLimit() {
  const maximum = 10 * 1024 ** 2;
  const configured = Number(process.env.NOTE_ARTIFACT_PARSE_BYTES ?? maximum);
  return Number.isSafeInteger(configured) && configured > 0 ? Math.min(configured, maximum) : maximum;
}

export type DatasetSource = { projectId: string; datasetId: string; fileId: string; filename: string; checksum: string; size: number };
type ImportRequest = {
  idempotencyKey: string; name?: string; size?: number; sourceFileId?: string; replaceArtifactId?: string;
  dataset?: boolean; datasetSource?: DatasetSource; csv?: { encoding?: string; delimiter?: string };
};

const unavailableDataset = () => new StorageError('dataset_source_unavailable',
  'The retained source CSV is missing or has changed. Choose the original file from your device.', 409);

export async function initializeImport(
  noteId: string,
  input: ImportRequest,
  actor: string,
  canReadStorage = false,
  uploader?: { userId?: string; isAdmin?: boolean },
) {
  const location = await authoringLocation();
  return repo.locked(async () => {
    const exists = await getOne('SELECT id,title,user_id FROM notes WHERE id=$1', [noteId]);
    if (!exists) throw unavailable();
    const prior = await getOne('SELECT id,request FROM note_artifact_imports WHERE note_id=$1 AND idempotency_key=$2', [noteId, input.idempotencyKey]);
    if (prior) {
      const previous = prior.request;
      if (['name','size','sourceFileId','replaceArtifactId','dataset'].some(key => previous[key] !== input[key as keyof ImportRequest]) ||
          previous.datasetSource?.datasetId !== input.datasetSource?.datasetId ||
          previous.datasetSource?.projectId !== input.datasetSource?.projectId ||
          previous.datasetSource?.fileId !== input.datasetSource?.fileId ||
          previous.datasetSource?.checksum !== input.datasetSource?.checksum ||
          previous.csv?.delimiter !== input.csv?.delimiter || previous.csv?.encoding !== input.csv?.encoding) {
        throw new StorageError('idempotency_conflict', 'This import key already belongs to a different request.', 409);
      }
      return getImport(noteId, prior.id);
    }
    const dataset = input.datasetSource;
    let source = input.sourceFileId ? await repo.getFile(input.sourceFileId) : undefined;
    if (dataset) {
      try {
        source = await repo.getFile(dataset.fileId, false, canReadStorage ? ['database', 'storage'] : ['database']);
        const object = await repo.original(dataset.fileId);
        if (source.sha256 !== dataset.checksum || object.sha256 !== dataset.checksum ||
            Number(source.size) !== dataset.size || Number(object.size) !== dataset.size ||
            source.original_name !== dataset.filename || source.owner_domain === 'database' && source.owner_id !== dataset.projectId) {
          throw unavailableDataset();
        }
      } catch (failure) {
        if (failure instanceof StorageError && [404, 409].includes(failure.status)) throw unavailableDataset();
        throw failure;
      }
    }
    const name = source ? source.original_name : input.name;
    const size = source ? Number(source.size) : input.size;
    if (input.dataset || dataset) {
      if (!/\.(csv|tsv)$/i.test(name || '')) throw new StorageError('dataset_extension', 'Choose a CSV or TSV file.', 400);
    }
    const cfg = storageConfig();
    const effectiveUserId = uploader?.userId ?? exists.user_id ?? undefined;
    const enforceUserQuota = Boolean(effectiveUserId && !uploader?.isAdmin);
    const effectiveMaxUpload = enforceUserQuota ? cfg.userMaxUploadBytes : cfg.maxUploadBytes;
    if (input.dataset || (dataset && input.dataset !== false)) {
      const limit = Math.min(artifactPreviewLimit(), effectiveMaxUpload);
      if (Number(size) > limit) {
        const code = Number(size) <= effectiveMaxUpload ? 'dataset_preview_size' : 'dataset_size';
        throw new StorageError(code, `This file exceeds the ${(limit / 1024 ** 2).toLocaleString()} MiB dataset attachment limit.`, 413);
      }
    }
    const artifactId = input.replaceArtifactId || repo.id();
    if (input.replaceArtifactId) {
      if (!await getOne('SELECT id FROM note_artifacts WHERE id=$1 AND note_id=$2', [artifactId, noteId])) throw unavailable();
    } else {
      await query('INSERT INTO note_artifacts(id,note_id,title) VALUES($1,$2,$3)', [artifactId, noteId, name]);
    }
    const upload = await repo.initializeUpload({ name, size, mime: '', folderId: null, ownerDomain: 'notes', ownerId: noteId,
      uploadedByUserId: effectiveUserId, enforceUserQuota,
      idempotencyKey: `notes-${repo.digest(`${noteId}:${input.idempotencyKey}`)}` }, actor, location);
    const { file_id: fileId } = await repo.getUpload(upload.id);
    const provenance = source ? { kind: dataset ? 'data-project' : 'storage', fileId: source.id, checksum: source.sha256,
      ...(dataset && { projectId: dataset.projectId, datasetId: dataset.datasetId, ownerDomain: source.owner_domain }) } : { kind: 'upload' };
    await query('INSERT INTO note_artifact_versions(id,artifact_id,provenance) VALUES($1,$2,$3)', [fileId, artifactId, JSON.stringify(provenance)]);
    await query("UPDATE storage_files SET owner_version_id=id WHERE id=$1", [fileId]);
    await query('INSERT INTO note_artifact_imports(id,version_id,note_id,idempotency_key,request) VALUES($1,$2,$3,$4,$5)', [upload.id, fileId, noteId, input.idempotencyKey, JSON.stringify(input)]);
    const project = await ensureManagedProject('notes', noteId, exists.title);
    await query("INSERT INTO storage_project_files(workspace_id,project_id,file_id) VALUES('default',$1,$2)", [project.id, fileId]);
    if (source) await query("INSERT INTO storage_jobs(id,kind,file_id,upload_id) VALUES($1,'note-copy',$2,$3)", [repo.id(), fileId, upload.id]);
    return getImport(noteId, upload.id);
  });
}

export async function saveArtifactObject(fileId: string, kind: string, bytes: Buffer, location: any, checkLease: () => Promise<void>) {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const object = await repo.locked(async () => {
    await checkLease();
    const previous = await getOne('SELECT * FROM storage_objects WHERE file_id=$1 AND kind=$2', [fileId, kind]);
    if (previous) {
      if (previous.sha256 !== sha) throw new StorageError('artifact_integrity', 'Preview output changed during retry.', 409);
      return previous;
    }
    const usage = await repo.usage();
    if (usage.usedBytes + usage.reservedBytes + bytes.length > usage.quotaBytes) throw new StorageError('quota', 'Storage quota exceeded while saving the preview.', 409);
    const owner = await getOne<{ uploaded_by_user_id: string | null; role: string | null }>(
      'SELECT f.uploaded_by_user_id, u.role FROM storage_files f LEFT JOIN users u ON u.id = f.uploaded_by_user_id WHERE f.id = $1',
      [fileId],
    );
    if (owner?.uploaded_by_user_id && owner.role !== 'admin') {
      const cfg = storageConfig();
      const personal = await repo.userUsage(owner.uploaded_by_user_id);
      if (personal.usedBytes + personal.reservedBytes + bytes.length > cfg.userQuotaBytes) {
        throw new StorageError('user_quota', 'Personal storage quota exceeded while saving the preview.', 409);
      }
    }
    const id = repo.id();
    await query("UPDATE storage_workspaces SET reserved_bytes=reserved_bytes+$1 WHERE id='default'", [bytes.length]);
    return getOne(`INSERT INTO storage_objects(id,workspace_id,file_id,kind,location,object_key,size,sha256,state,reservation)
      VALUES($1,'default',$2,$3,$4,$5,$6,$7,'pending',$6) RETURNING *`, [id, fileId, kind, JSON.stringify(location), `workspaces/default/objects/${id}`, bytes.length, sha]);
  });
  if (object.state === 'stored') return;
  const provider = storageProvider(object.location, { authenticatedReads: true });
  await provider.put(object.object_key, Readable.from(bytes), bytes.length);
  const stream = await provider.openReadStream(object.object_key);
  const integrity = createHash('sha256');
  for await (const chunk of stream) integrity.update(chunk);
  if (integrity.digest('hex') !== sha) throw new StorageError('artifact_integrity', 'Saved preview failed its integrity check.', 503, true);
  await repo.locked(async () => {
    await checkLease();
    if ((await query("UPDATE storage_objects SET state='stored',accounted=TRUE,reservation=0 WHERE id=$1 AND NOT accounted", [object.id])).rowCount) {
      await query("UPDATE storage_workspaces SET used_bytes=used_bytes+$1,reserved_bytes=reserved_bytes-$1 WHERE id='default'", [bytes.length]);
    }
  });
}

export async function versionForNote(noteId: string, artifactId: string, versionId: string) {
  const row = await getOne(`SELECT f.*,v.artifact_id,v.parser_version,a.note_id FROM note_artifact_versions v
    JOIN note_artifacts a ON a.id=v.artifact_id JOIN notes owner_note ON owner_note.id=a.note_id JOIN storage_files f ON f.id=v.id
    WHERE a.note_id=$1 AND a.id=$2 AND v.id=$3 AND v.status='ready' AND f.state='ready' AND f.deleted_at IS NULL`, [noteId, artifactId, versionId]);
  if (!row) throw unavailable();
  return row;
}

export async function artifactObject(versionId: string, kind: string) {
  const object = await getOne("SELECT * FROM storage_objects WHERE file_id=$1 AND kind=$2 AND state='stored'", [versionId, kind]);
  if (!object) throw unavailable();
  return { object, provider: storageProvider(object.location, { authenticatedReads: true }) };
}

export async function artifactBytes(versionId: string, kind: string, max = 24 * 1024 ** 2) {
  const { object, provider } = await artifactObject(versionId, kind);
  if (Number(object.size) > max) throw new StorageError('preview_limit', 'Artifact exceeds the preview size limit.', 413);
  const chunks = [];
  let received = 0;
  for await (const chunk of await provider.openReadStream(object.object_key)) {
    received += chunk.length;
    if (received > Number(object.size)) throw new StorageError('artifact_integrity', 'Artifact size has changed.', 503);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (received !== Number(object.size) || createHash('sha256').update(bytes).digest('hex') !== object.sha256) throw new StorageError('artifact_integrity', 'Artifact checksum has changed.', 503);
  return bytes;
}

export const readManifest = async (versionId: string) => JSON.parse((await artifactBytes(versionId, 'note-manifest')).toString('utf8'));

export async function createPresentation(noteId: string, artifactId: string, versionId: string, input: unknown) {
  const options = presentationSchema.parse(input);
  await versionForNote(noteId, artifactId, versionId);
  const manifest = await readManifest(versionId);
  try { validateSelection(manifest, options); } catch (error: any) { throw new StorageError('artifact_selection', error.message, 400); }
  return repo.locked(async () => {
    await versionForNote(noteId, artifactId, versionId);
    const id = repo.id();
    await query('INSERT INTO note_artifact_presentations(id,version_id,options) VALUES($1,$2,$3)', [id, versionId, JSON.stringify(options)]);
    await query('UPDATE note_artifact_versions SET unreferenced_at=NOW() WHERE id=$1 AND unreferenced_at IS NOT NULL', [versionId]);
    return { id };
  });
}

export async function getPresentation(noteId: string, presentationId: string, revision?: number, parentId?: string) {
  const row = await getOne(`SELECT p.*,a.id AS artifact_id,f.original_name,f.mime,f.size,f.sha256,f.owner_domain,f.owner_id
    FROM note_artifact_presentations p JOIN note_artifact_versions v ON v.id=p.version_id
    JOIN note_artifacts a ON a.id=v.artifact_id LEFT JOIN notes owner_note ON owner_note.id=a.note_id JOIN storage_files f ON f.id=v.id
    WHERE p.id=$1 AND a.note_id=$2 AND v.status='ready' AND f.state='ready' AND f.deleted_at IS NULL
    AND (owner_note.id IS NOT NULL OR $4::text IS NOT NULL)
    AND ($3::integer IS NULL OR EXISTS (SELECT 1 FROM note_artifact_publications ap
      JOIN note_publications pub ON pub.note_id=ap.note_id AND pub.revision=ap.revision
      JOIN notes n ON n.id=pub.note_id AND n.is_published
      JOIN storage_objects manifest ON manifest.file_id=v.id AND manifest.kind='note-manifest' AND manifest.state='stored'
      WHERE ap.presentation_id=p.id AND ap.note_id=COALESCE($4::text, a.note_id) AND ap.revision=$3
        AND ap.original_sha256=f.sha256 AND ap.manifest_sha256=manifest.sha256
        AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM note_publication_inclusions i
          WHERE i.parent_id=ap.note_id AND i.revision=ap.revision AND i.child_id=a.note_id))))`,
  [presentationId, noteId, revision ?? null, parentId ?? null]);
  if (!row) throw unavailable();
  return row;
}

type ArtifactReference = DatasetStorageSource & {
  presentationId: string;
  dataset?: { format: string; byteSize: number };
};

function storageDatasetFormat(filename: string, mime: string) {
  if (isParquetDataset(filename) && mime === PARQUET_STORAGE_MIME) return 'parquet';
  if (isDelimitedDataset(filename) && isDelimitedStorageMime(mime)) {
    return filename.toLowerCase().endsWith('.tsv') ? 'tsv' : 'csv';
  }
}

export function noteStorageReferences(document: any) {
  if (typeof document === 'string') document = JSON.parse(document);
  const presentations: ArtifactReference[] = [];
  const sources: DatasetStorageSource[] = [];
  const queue = Array.isArray(document) ? [...document] : [document];
  while (queue.length) {
    const node = queue.pop();
    if (!node || typeof node !== 'object') continue;
    if (['artifact', 'importedResult', 'dashboardEmbed'].includes(node.type)) {
      try { validateArtifactNode(node.type, node.attrs); }
      catch (error: any) { throw new StorageError('artifact_reference', error.message, 400); }
    }
    if (['artifact', 'importedResult'].includes(node.type)) presentations.push(node.attrs);
    if (node.type === 'pythonCell' && node.attrs?.savedArtifacts) {
      const items = node.attrs.savedArtifacts;
      if (!Array.isArray(items) || items.length > 5 || !items.every(isArtifactReference)) throw new StorageError('artifact_reference', 'Invalid saved Python artifact reference.', 400);
      presentations.push(...items);
    }
    if (node.type === 'dashboardEmbed' && node.attrs?.fallback) presentations.push(node.attrs.fallback);
    if (node.type === 'datasetCard' && node.attrs?.storageSource != null) {
      const source = node.attrs.storageSource;
      if (!isDatasetStorageSource(source) || Object.keys(source).length !== 2 ||
          typeof node.attrs.sourceVersion !== 'string' || !node.attrs.sourceVersion) {
        throw new StorageError('artifact_reference', 'Invalid dataset Storage source.', 400);
      }
      sources.push(source);
    }
    if (node.type === 'datasetCard' && node.attrs?.publicDataset != null) {
      const { publicDataset, storageSource, format, byteSize } = node.attrs;
      if (!isArtifactReference(publicDataset) || Object.keys(publicDataset).length !== 3 ||
          storageSource?.artifactId !== publicDataset.artifactId || storageSource?.versionId !== publicDataset.versionId ||
          !['csv', 'tsv', 'parquet'].includes(format) || !Number.isSafeInteger(byteSize) || byteSize <= 0) {
        throw new StorageError('artifact_reference', 'Invalid public dataset reference.', 400);
      }
      presentations.push({ ...publicDataset, dataset: { format, byteSize } });
    }
    if (Array.isArray(node.content)) queue.push(...node.content);
  }
  return { presentations, sources };
}

export async function validateArtifactReferences(noteId: string, document: unknown, previous?: unknown) {
  const { presentations: refs, sources } = noteStorageReferences(document);
  const dashboards = dashboardBlocks(document);
  for (const dashboard of dashboards) dashboardDescriptor(dashboard);
  const fallbacks = new Set(dashboards.map(dashboard => dashboard.fallback?.presentationId).filter(Boolean));
  const prior = previous ? noteStorageReferences(previous) : undefined;
  const retired = prior ? [...prior.presentations, ...prior.sources] : [];
  if (!refs.length && !sources.length && !retired.length && !dashboards.length) return refs;
  if ((refs.length || prior?.presentations.length || dashboards.length) && document &&
      Buffer.byteLength(JSON.stringify(document)) > 256 * 1024) {
    throw new StorageError('artifact_document_size', 'The note exceeds 256 KiB.', 413);
  }
  if (!refs.length && !sources.length && !retired.length) return refs;
  await requireNoteArtifactSchema();
  return repo.locked(async () => {
    const active = new Set<string>();
    for (const { artifactId, versionId } of sources) {
      const row = await versionForNote(noteId, artifactId, versionId);
      const supportedSource = storageDatasetFormat(row.original_name, row.mime);
      if (row.owner_domain !== 'notes' || row.owner_id !== noteId || !supportedSource || !row.sha256) throw unavailable();
      if (!await getOne("SELECT 1 FROM storage_objects WHERE file_id=$1 AND kind='original' AND state='stored' AND sha256=$2 AND size=$3", [versionId, row.sha256, row.size])) throw unavailable();
      active.add(versionId);
    }
    for (const { artifactId, versionId, presentationId, dataset } of refs) {
      const row = await getPresentation(noteId, presentationId);
      if (fallbacks.has(presentationId) && (!/^image\/(png|jpeg|webp|gif)$/.test(row.mime) || row.options.download !== 'none' || row.options.preview === false)) throw new StorageError('dashboard_fallback', 'Use a saved raster image with downloads disabled for the dashboard fallback.', 400);
      if (row.artifact_id !== artifactId || row.version_id !== versionId || !row.sha256) throw unavailable();
      if (dataset && (row.options.download !== 'original' || row.owner_domain !== 'notes' || row.owner_id !== noteId ||
          dataset.format !== storageDatasetFormat(row.original_name, row.mime) || dataset.byteSize !== Number(row.size))) {
        throw new StorageError('artifact_reference', 'Public dataset sharing must match the saved original file.', 400);
      }
      if (!await getOne("SELECT 1 FROM storage_objects WHERE file_id=$1 AND kind='note-manifest' AND state='stored' AND sha256 IS NOT NULL", [versionId])) throw unavailable();
      active.add(versionId);
      await query('UPDATE note_artifacts SET current_version_id=$2 WHERE id=$1', [artifactId, versionId]);
    }
    await query('UPDATE note_artifact_versions SET unreferenced_at=NULL WHERE id=ANY($1::text[]) AND unreferenced_at IS NOT NULL', [[...active]]);
    const removed = retired.filter(ref => !active.has(ref.versionId)).map(ref => ref.versionId);
    if (removed.length) await query(`UPDATE note_artifact_versions v SET unreferenced_at=NOW()
      WHERE id=ANY($1::text[]) AND unreferenced_at IS NULL AND NOT ${activeArtifactPublication}`, [removed]);
    return refs;
  });
}

export const activeArtifactPublication = `EXISTS (SELECT 1 FROM note_artifact_publications ap
  JOIN note_artifact_presentations p ON p.id=ap.presentation_id
  JOIN note_publications pub ON pub.note_id=ap.note_id AND pub.revision=ap.revision
  JOIN notes n ON n.id=pub.note_id AND n.is_published WHERE p.version_id=v.id)`;

// The release owner is the main memo, even for presentations owned by included drafts.
// The cleanup worker uses these same active publication pins for both kinds of presentation.
export async function pinArtifactReferences(noteId: string, revision: number, refs: ArtifactReference[]) {
  if (!refs.length && !await getOne("SELECT to_regclass('note_artifact_publications') AS table_name").then(row => row?.table_name)) return;
  await repo.locked(async () => {
    await query('DELETE FROM note_artifact_publications WHERE note_id=$1', [noteId]);
    for (const id of new Set(refs.map(ref => ref.presentationId))) {
      const pin = await query(`INSERT INTO note_artifact_publications(note_id,presentation_id,revision,original_sha256,manifest_sha256)
        SELECT $1,p.id,$3,f.sha256,m.sha256 FROM note_artifact_presentations p
        JOIN note_artifact_versions v ON v.id=p.version_id AND v.status='ready'
        JOIN storage_files f ON f.id=v.id AND f.state='ready' AND f.deleted_at IS NULL
        JOIN storage_objects m ON m.file_id=f.id AND m.kind='note-manifest' AND m.state='stored'
        WHERE p.id=$2 AND f.sha256 IS NOT NULL AND m.sha256 IS NOT NULL`, [noteId, id, revision]);
      if (!pin.rowCount) throw unavailable();
    }
    if (refs.length) await query('UPDATE note_artifact_versions SET unreferenced_at=NULL WHERE id=ANY($1::text[])', [refs.map(ref => ref.versionId)]);
  });
}
