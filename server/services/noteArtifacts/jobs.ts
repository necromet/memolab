import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { getOne, query } from '../../db/pg';
import { noteArtifactSchemaReady } from '../../db/noteArtifacts';
import { modePasswordVersion } from '../../middleware/auth';
import { storageReadProvider, StorageError } from '../storage/config';
import * as repo from '../storage/repository';
import { receiveUpload } from '../storage/uploads';
import { activeArtifactPublication, artifactBytes, artifactPreviewLimit, saveArtifactObject } from './service';

const exec = promisify(execFile);
const parserChild = fileURLToPath(new URL('./parserChild.ts', import.meta.url));

export async function processNoteArtifactJob(job: any, lease: () => Promise<void>) {
  const check = async () => {
    await lease();
    const upload = await repo.getUpload(job.upload_id);
    if (['cancelled', 'cancel_requested', 'expired'].includes(upload.state) || upload.grant_version !== modePasswordVersion('notes')) {
      throw new StorageError('cancelled', 'Note artifact import was cancelled.', 409);
    }
    if (!await getOne("SELECT 1 FROM note_artifact_imports i JOIN notes n ON n.id=i.note_id WHERE i.id=$1", [upload.id])) {
      throw new StorageError('cancelled', 'The owning note was removed.', 409);
    }
  };
  await check();
  if (job.kind === 'note-copy') {
    const upload = await repo.getUpload(job.upload_id);
    if (['queued', 'storing', 'ready'].includes(upload.state)) return;
    const version = await getOne('SELECT provenance FROM note_artifact_versions WHERE id=$1', [job.file_id]);
    const provenance = version.provenance;
    const source = await repo.getFile(provenance.fileId, false, [provenance.ownerDomain ?? 'storage']);
    if (source.sha256 !== version.provenance.checksum) throw new StorageError('source_changed', 'The source file has changed.', 409);
    const object = await repo.original(source.id);
    const stream = await storageReadProvider(object.location).openReadStream(object.object_key);
    try { await receiveUpload(job.upload_id, stream, Number(source.size), source.sha256); }
    finally { stream.destroy(); }
    return;
  }
  const file = await repo.getFile(job.file_id, false, ['notes']);
  const original = await repo.original(file.id);
  const limit = artifactPreviewLimit();
  const isMedia = file.mime === 'application/pdf' || /^(image\/(png|jpeg|gif|webp)$|audio\/|video\/)/.test(file.mime);
  let result: any;
  if (isMedia) result = { manifest: { schemaVersion: 1, kind: 'media' }, images: [] };
  else if (Number(file.size) > limit) result = { manifest: { schemaVersion: 1, kind: 'unsupported', reason: 'File exceeds the structured preview input limit.' }, images: [] };
  else {
    const temp = await mkdtemp(join(tmpdir(), 'note-artifact-'));
    const controller = new AbortController();
    const poll = setInterval(() => { void check().catch(() => controller.abort()); }, 1000);
    try {
      const input = join(temp, 'input');
      const output = join(temp, 'output');
      await writeFile(input, await artifactBytes(file.id, 'original', limit), { mode: 0o600 });
      try {
        const { request } = await getOne('SELECT request FROM note_artifact_imports WHERE id=$1', [job.upload_id]);
        await exec(process.execPath, ['--max-old-space-size=256', '--import', 'tsx', parserChild, input, output, file.original_name, file.mime, JSON.stringify(request.csv || {})], { timeout: 30000, killSignal: 'SIGKILL', signal: controller.signal, env: {} });
        result = JSON.parse((await readFile(output)).toString('utf8'));
      } catch {
        await check();
        result = { manifest: { schemaVersion: 1, kind: 'unsupported', reason: 'Preview parsing exceeded its time or memory budget.' }, images: [] };
      }
    } finally {
      clearInterval(poll);
      await rm(temp, { recursive: true, force: true });
    }
  }
  const assets: Record<string, string> = {};
  for (const { id, base64, mime } of result.images) {
    await saveArtifactObject(file.id, id, Buffer.from(base64, 'base64'), original.location, check);
    assets[id] = mime;
  }
  await saveArtifactObject(file.id, 'note-manifest', Buffer.from(JSON.stringify({ ...result.manifest, assets })), original.location, check);
  await repo.locked(async () => {
    await check();
    await query("UPDATE note_artifact_versions SET status='ready',unreferenced_at=NOW() WHERE id=$1 AND status='pending'", [file.id]);
  });
}

// Keep this in sync with noteStorageReferences. Match block references, never sample values.
const draftReferencesVersion = `EXISTS (SELECT 1 FROM notes n WHERE n.id=a.note_id
  AND jsonb_path_exists(n.blocks_json::jsonb, '$.** ? (
    ((@.type == "artifact" || @.type == "importedResult") && @.attrs.versionId == $id) ||
    (@.type == "datasetCard" && @.attrs.storageSource.versionId == $id) ||
    (@.type == "pythonCell" && @.attrs.savedArtifacts[*].versionId == $id) ||
    (@.type == "dashboardEmbed" && @.attrs.fallback.versionId == $id)
  )', jsonb_build_object('id',v.id)))`;

export async function collectNoteArtifacts() {
  if (!await noteArtifactSchemaReady() || !await getOne("SELECT to_regclass('notes') AS name").then(row => row?.name)) return;
  await repo.locked(async () => {
    // Reconcile drafts changed by native-agent edits and publication pins just released.
    await query(`UPDATE note_artifact_versions v SET unreferenced_at=NOW() FROM note_artifacts a
      WHERE v.artifact_id=a.id AND v.status<>'collected' AND v.unreferenced_at IS NULL
      AND NOT ${draftReferencesVersion} AND NOT ${activeArtifactPublication}`);
    const rows = (await query(`SELECT v.id, (${draftReferencesVersion} OR ${activeArtifactPublication}) AS retained
      FROM note_artifact_versions v JOIN note_artifacts a ON a.id=v.artifact_id
      JOIN note_artifact_imports i ON i.version_id=v.id JOIN storage_uploads u ON u.id=i.id
      WHERE v.status<>'collected' AND (v.unreferenced_at < NOW()-INTERVAL '7 days' OR u.state IN ('cancelled','expired')) LIMIT 100`)).rows;
    for (const row of rows) {
      if (row.retained) {
        await query('UPDATE note_artifact_versions SET unreferenced_at=NULL WHERE id=$1', [row.id]);
        continue;
      }
      if (await getOne("SELECT id FROM storage_jobs WHERE file_id=$1 AND state='running' AND lease_expires_at>NOW()", [row.id])) continue;
      await query("UPDATE note_artifact_versions SET status='collected' WHERE id=$1", [row.id]);
      if (await getOne("SELECT id FROM storage_files WHERE id=$1 AND state NOT IN('deleted','deleting')", [row.id])) await repo.queueDelete(row.id);
    }
    await query(`DELETE FROM note_artifact_publications ap WHERE NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=ap.note_id)`);
  });
}
