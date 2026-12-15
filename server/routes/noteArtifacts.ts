import { dashboardBlocks, dashboardConfiguration, dashboardDescriptor, dashboardPath, guestToken } from '../services/noteArtifacts/dashboards';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { getOne, query } from '../db/pg';
import { requireNoteArtifactSchema } from '../db/noteArtifacts';
import { storageId, storageName } from '../../lib/storage/contracts';
import { isAdminSession, sessionUserId, validSessionModes } from '../middleware/auth';
import { storageConfig, StorageError } from '../services/storage/config';
import { parseRange } from '../services/storage/fileTypes';
import { contentDisposition } from '../services/storage/contentDisposition';
import { providerError } from '../services/object-storage';
import * as repo from '../services/storage/repository';
import { receiveUpload, retryUpload } from '../services/storage/uploads';
import { artifactBytes, artifactObject, artifactVersionPath, authoringLocation, createPresentation, getImport, getPresentation, initializeImport, listImports, readManifest, versionForNote } from '../services/noteArtifacts/service';
import { projectArtifact, selectedNotebook } from '../services/noteArtifacts/projection';
import { getProjectDatasets } from '../services/dataProjects/projectService';
import { DataProjectError } from '../services/dataProjects/config';
import { findLinkedPublication, linkedPublicationAssetRoute } from '../services/notePublicationInclusions';

const router = Router();
export const publicNoteArtifacts = Router();
const missing = () => new StorageError('artifact_unavailable', 'Artifact is unavailable.', 404);
const draftNoteId = (req: Request) => String(req.params.noteId);
const actor = (req: Request) => repo.digest(req.sessionID || 'session');
const publicRevision = (value: unknown) => z.coerce.number().int().min(1).max(2147483647).parse(value);

router.param('noteId', async (req, _res, next, noteId) => {
  try {
    const userId = sessionUserId(req);
    if (!userId) return next(new StorageError('auth_required', 'Authentication required.', 401));
    const owned = await getOne('SELECT id FROM notes WHERE id=$1 AND user_id=$2', [String(noteId), userId]);
    if (!owned) return next(missing());
    next();
  } catch (error) {
    next(error);
  }
});

const importInput = z.object({
  idempotencyKey: z.uuid(),
  name: storageName.optional(),
  size: z.number().int().positive().safe().optional(),
  sourceFileId: storageId.optional(),
  dataset: z.boolean().optional(),
  dataProjectSource: z.object({ projectId: z.string().regex(/^dp_[a-f0-9]{16}$/), datasetId: storageId }).optional(),
  replaceArtifactId: z.uuid().optional(),
  csv: z.object({ delimiter: z.enum([',',';','\t','|']).optional(), encoding: z.enum(['utf-8','windows-1252']).optional() }).optional(),
}).refine(input => {
  if (input.dataProjectSource) return !input.sourceFileId && !input.name && !input.size;
  return input.sourceFileId ? !input.name && !input.size : !!input.name && !!input.size;
}, 'Choose a local file, a Storage file, or a Data Project source.');

router.get('/:noteId/artifact-imports', async (req, res) => {
  await authoringLocation();
  const cfg = storageConfig();
  const admin = isAdminSession(req);
  res.json({
    imports: await listImports(draftNoteId(req)),
    maxUploadBytes: admin ? cfg.maxUploadBytes : cfg.userMaxUploadBytes,
    userQuotaBytes: admin ? cfg.quota : cfg.userQuotaBytes,
  });
});
router.post('/:noteId/artifact-imports', async (req, res) => {
  const { dataProjectSource, ...input } = importInput.parse(req.body);
  const modes = validSessionModes(req.session);
  const userId = sessionUserId(req);
  const admin = isAdminSession(req);
  if (input.sourceFileId && !modes.includes('storage')) throw new StorageError('storage_auth', 'Unlock Storage to copy this file.', 401);
  if (!dataProjectSource) return res.status(202).json(await initializeImport(draftNoteId(req), input, actor(req), false, { userId, isAdmin: admin }));
  if (!modes.includes('database')) throw new StorageError('database_auth', 'Unlock Database Lab to attach a Data Project source.', 401);
  const { projectId, datasetId } = dataProjectSource;
  const dataset = (await getProjectDatasets(projectId)).find(row => row.id === datasetId);
  if (!dataset?.sourceFileId || !dataset.sourceSha256 || !dataset.sourceFileName) {
    throw new StorageError('dataset_source_unavailable', 'The original CSV is unavailable. Choose the file from your device.', 404);
  }
  res.status(202).json(await initializeImport(draftNoteId(req), { ...input, datasetSource: {
    projectId, datasetId, fileId: dataset.sourceFileId, filename: dataset.sourceFileName,
    checksum: dataset.sourceSha256, size: dataset.sourceSize,
  } }, actor(req), modes.includes('storage'), { userId, isAdmin: admin }));
});
router.get('/:noteId/artifact-imports/:id', async (req, res) => {
  await requireNoteArtifactSchema();
  res.json(await getImport(draftNoteId(req), String(req.params.id)));
});
router.put('/:noteId/artifact-imports/:id/content', async (req, res) => {
  await authoringLocation();
  const operation = await getImport(draftNoteId(req), String(req.params.id));
  if (await getOne("SELECT id FROM storage_jobs WHERE file_id=$1 AND kind='note-copy'", [operation.versionId])) throw missing();
  if (!req.is('application/octet-stream')) throw new StorageError('content_type', 'Send file bytes as application/octet-stream.', 415);
  await receiveUpload(operation.id, req, Number(req.headers['content-length']));
  res.status(202).json(await getImport(draftNoteId(req), operation.id));
});
router.post('/:noteId/artifact-imports/:id/retry', async (req, res) => {
  await authoringLocation();
  const operation = await getImport(draftNoteId(req), String(req.params.id));
  const upload = await repo.getUpload(operation.id);
  if (await getOne("SELECT id FROM storage_jobs WHERE file_id=$1 AND kind IN('note-copy','note-preview') AND state='failed'", [operation.versionId]) || !Number(upload.reservation)) {
    throw new StorageError('new_attempt_required', 'Start a new import attempt with the original file.', 409);
  }
  await retryUpload(operation.id);
  res.json(await getImport(draftNoteId(req), operation.id));
});
router.post('/:noteId/artifact-imports/:id/cancel', async (req, res) => {
  await requireNoteArtifactSchema();
  const operation = await getImport(draftNoteId(req), String(req.params.id));
  if (operation.state === 'processing') {
    await repo.locked(async () => {
      const current = await getImport(draftNoteId(req), operation.id);
      if (current.state !== 'processing') return;
      await query("UPDATE storage_uploads SET state='cancel_requested' WHERE id=$1", [operation.id]);
      await repo.queueDelete(operation.versionId);
    });
  } else if (operation.state !== 'ready') await repo.requestUploadCancel(operation.id, actor(req));
  res.json(await getImport(draftNoteId(req), operation.id));
});

router.get('/:noteId/artifacts/:artifactId/versions', async (req, res) => {
  await requireNoteArtifactSchema();
  const rows = (await query(`SELECT i.id FROM note_artifact_imports i
    JOIN note_artifact_versions v ON v.id=i.version_id JOIN storage_files f ON f.id=v.id
    WHERE i.note_id=$1 AND v.artifact_id=$2 AND v.status='ready' AND f.state='ready' AND f.deleted_at IS NULL
    ORDER BY v.created_at DESC LIMIT 40`, [draftNoteId(req), String(req.params.artifactId)])).rows;
  res.json({ versions: await Promise.all(rows.map(row => getImport(draftNoteId(req), row.id))) });
});
router.get('/:noteId/artifacts/:artifactId/versions/:versionId', async (req, res) => {
  await requireNoteArtifactSchema();
  const { artifactId, versionId } = req.params;
  const noteId = draftNoteId(req);
  const row = await versionForNote(noteId, String(artifactId), String(versionId));
  const manifest = await readManifest(row.id);
  const root = artifactVersionPath(noteId, row.artifact_id, row.id);
  const visit = (item: any): any => {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map(visit);
    if (item.kind === 'image' && item.asset) return { ...item, src: `${root}/assets/${item.asset}` };
    return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, visit(value)]));
  };
  const { assets: _assets, ...data } = manifest;
  headers(res);
  res.json({ ...visit(data), filename: row.original_name, mime: row.mime, size: Number(row.size), originalDownloadUrl: `${root}/download`, ...(data.kind === 'media' && { src: `${root}/assets/preview` }) });
});
router.get('/:noteId/artifacts/:artifactId/versions/:versionId/download', async (req, res) => {
  const noteId = storageId.parse(req.params.noteId);
  const artifactId = z.uuid().parse(req.params.artifactId);
  const versionId = z.uuid().parse(req.params.versionId);
  await requireNoteArtifactSchema();
  const row = await versionForNote(noteId, artifactId, versionId);
  if (row.owner_domain !== 'notes' || row.owner_id !== noteId) throw missing();
  await streamObject(req, res, row.id, 'original', row.mime, row.original_name, true);
});
router.get('/:noteId/artifacts/:artifactId/versions/:versionId/assets/:asset', async (req, res) => {
  await requireNoteArtifactSchema();
  const { artifactId, versionId, asset } = req.params;
  const row = await versionForNote(draftNoteId(req), String(artifactId), String(versionId));
  const manifest = await readManifest(row.id);
  const mime = asset === 'preview' && manifest.kind === 'media' ? row.mime : manifest.assets[asset];
  if (typeof mime !== 'string') throw missing();
  await streamObject(req, res, row.id, asset === 'preview' ? 'original' : asset, mime, row.original_name, false);
});
router.post('/:noteId/artifacts/:artifactId/presentations', async (req, res) => {
  await authoringLocation();
  res.status(201).json(await createPresentation(draftNoteId(req), String(req.params.artifactId), z.uuid().parse(req.body.versionId), req.body.options));
});

function headers(res: Response) {
  res.set({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Disposition, ETag',
  });
}

async function streamObject(req: Request, res: Response, versionId: string, kind: string, mime: string, name: string, download: boolean) {
  const { object, provider } = await artifactObject(versionId, kind);
  const size = Number(object.size);
  if (download) {
    try {
      if ((await provider.stat(object.object_key)).size !== size) throw missing();
    } catch (error) {
      if (providerError(error).code === 'storage_missing') throw missing();
      throw error;
    }
  }
  const etag = `"${object.sha256}"`;
  headers(res);
  res.set({ 'Accept-Ranges': 'bytes', ETag: etag });
  if (req.fresh) { res.status(304).end(); return; }
  let range;
  try { range = parseRange(!req.headers['if-range'] || req.headers['if-range'] === etag ? req.headers.range : undefined, size); }
  catch (error) { res.set('Content-Range', `bytes */${size}`); throw error; }
  res.set({
    'Content-Type': download ? 'application/octet-stream' : mime,
    'Content-Disposition': contentDisposition(name, download),
    'Content-Length': String(range ? range.end - range.start + 1 : size),
  });
  if (range) res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  if (req.method === 'HEAD') { res.end(); return; }
  await pipeline(await provider.openReadStream(object.object_key, range), res);
}

const draft = '/:noteId/artifacts/presentations/:presentationId';
router.get(`${draft}/settings`, async (req, res) => {
  const row = await getPresentation(draftNoteId(req), z.uuid().parse(req.params.presentationId));
  res.json(row.options);
});
const published = '/notes/:noteId/artifacts/:revision/:presentationId';
for (const [routes, base, isPublic] of [
  [router, draft, false], [publicNoteArtifacts, [published, `${linkedPublicationAssetRoute}/artifacts/:presentationId`], true],
] as const) {
  const paths = (suffix = '') => (typeof base === 'string' ? [base] : base).map(path => path + suffix);
  const load = (req: Request) => getPresentation(draftNoteId(req), z.uuid().parse(req.params.presentationId),
    isPublic ? publicRevision(req.params.revision) : undefined, isPublic && req.params.parentId ? String(req.params.parentId) : undefined);
  routes.get(paths(), async (req, res) => {
    const row = await load(req);
    const root = req.originalUrl.split('?')[0].replace(/\/$/, '');
    const read = {
      mime: row.mime, size: Number(row.size), filename: row.original_name,
      ...(!isPublic && {
        selectedDownloadAvailable: Array.isArray(row.options.cells),
        originalDownloadUrl: `${artifactVersionPath(draftNoteId(req), row.artifact_id, row.version_id)}/download`,
      }),
      ...(row.options.download !== 'none' && { downloadUrl: `${root}/download`, downloadKind: row.options.download }),
    };
    headers(res);
    if (req.query.summary === '1') {
      const { title, caption, sourceUrl, reproducibility, preview } = row.options;
      res.json({ ...read, title, caption, sourceUrl, reproducibility, kind: preview === false ? 'unsupported' : 'summary', ...(preview === false && { reason: 'No preview is available.' }) });
      return;
    }
    const manifest = await readManifest(row.version_id);
    res.json({ ...projectArtifact(manifest, row.options, asset => `${root}/assets/${asset}`), ...read });
  });
  routes.get(paths('/assets/:asset'), async (req, res) => {
    const row = await load(req);
    const manifest = await readManifest(row.version_id);
    const allowed = new Set<string>();
    projectArtifact(manifest, row.options, asset => { allowed.add(asset); return ''; });
    const asset = String(req.params.asset);
    if (!allowed.has(asset)) throw missing();
    const mime = asset === 'preview' ? row.mime : manifest.assets[asset];
    if (!mime) throw missing();
    await streamObject(req, res, row.version_id, asset === 'preview' ? 'original' : asset, mime, row.original_name, false);
  });
  routes.get(paths('/download'), async (req, res) => {
    const row = await load(req);
    if (row.options.download === 'original') {
      await streamObject(req, res, row.version_id, 'original', row.mime, row.original_name, true);
    } else if (row.options.download === 'selected') {
      const manifest = await readManifest(row.version_id);
      const notebook = await selectedNotebook(manifest, row.options, async asset => [manifest.assets[asset], await artifactBytes(row.version_id, asset, 5 * 1024 ** 2)]);
      headers(res);
      res.set('Content-Disposition', contentDisposition(row.original_name.replace(/\.ipynb$/i, '') + '-selected.ipynb', true)).type('application/octet-stream').send(JSON.stringify(notebook));
    } else throw missing();
  });
}

router.get('/:noteId/artifacts/fallback-images', async (req, res) => {
  await requireNoteArtifactSchema();
  res.json((await query(`SELECT v.id AS "versionId", a.id AS "artifactId", f.original_name AS name
    FROM note_artifact_versions v JOIN note_artifacts a ON a.id=v.artifact_id JOIN storage_files f ON f.id=v.id
    WHERE a.note_id=$1 AND v.status='ready' AND f.state='ready' AND f.mime IN ('image/png','image/jpeg','image/webp','image/gif')
    ORDER BY v.created_at DESC LIMIT 100`, [draftNoteId(req)])).rows);
});
router.get('/:noteId/dashboard-config', (_req, res) => res.json(dashboardConfiguration()));
router.post('/:noteId/dashboards/validate', async (req, res) => {
  const attrs = req.body;
  const data = dashboardDescriptor(attrs, { editing: true });
  res.json({ url: data.url });
});
router.get('/:noteId/dashboards/:blockId/descriptor', async (req, res) => {
  const row = await getOne('SELECT blocks_json FROM notes WHERE id=$1', [draftNoteId(req)]);
  const attrs = dashboardBlocks(row?.blocks_json).find(block => block?.blockId === req.params.blockId);
  if (!attrs) throw missing();
  res.json({ ...dashboardDescriptor(attrs), tokenUrl: dashboardPath(draftNoteId(req), String(req.params.blockId)) + '/token' });
});
for (const [routes, base, isPublic] of [[router, '/:noteId/dashboards/:blockId/token', false], [publicNoteArtifacts, [
  '/notes/:noteId/dashboards/:revision/:blockId/token', `${linkedPublicationAssetRoute}/dashboards/:blockId/token`,
]]] as const) {
  routes.get(typeof base === 'string' ? base : [...base], async (req, res) => {
    const noteId = draftNoteId(req);
    const parentId = req.params.parentId;
    const row = parentId
      ? await findLinkedPublication({ parentId: String(parentId), revision: publicRevision(req.params.revision) }, noteId)
      : isPublic
        ? await getOne('SELECT p.snapshot_json FROM note_publications p JOIN notes n ON n.id=p.note_id AND n.is_published WHERE n.id=$1 AND p.revision=$2', [noteId, publicRevision(req.params.revision)])
        : await getOne('SELECT blocks_json FROM notes WHERE id=$1', [noteId]);
    const attrs = dashboardBlocks(parentId || isPublic ? row?.snapshot_json?.blocks : row?.blocks_json).find(block => block?.blockId === req.params.blockId);
    if (!attrs) throw missing();
    const token = await guestToken(attrs);
    headers(res);
    res.json({ token });
  });
}

function errors(error: any, _req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) { next(error); return; }
  headers(res);
  if (error instanceof z.ZodError) { res.status(400).json({ code: 'artifact_validation', error: error.issues[0]?.message }); return; }
  if (error instanceof StorageError) { res.status(error.status).json({ code: error.code, error: error.message, retryable: error.retryable }); return; }
  if (error instanceof DataProjectError) { res.status(error.status).json({ code: error.code, error: error.message }); return; }
  if (error?.code === '42P01') { res.status(404).json({ code: 'artifact_unavailable', error: 'Artifact is unavailable.' }); return; }
  res.status(503).json({ code: 'artifact_error', error: 'Artifact service is temporarily unavailable.' });
}
router.use(errors);
publicNoteArtifacts.use(errors);
export default router;
