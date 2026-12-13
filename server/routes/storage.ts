import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pipeline } from 'node:stream/promises';
import { requireStorage } from '../db/storage';
import { query, getOne } from '../db/pg';
import {
  storageId,
  storageName,
  uploadSchema,
  operationSchema,
  targetSchema,
} from '../../lib/storage/contracts';
import {
  storageConfig,
  storageProvider,
  storageReadProvider,
  StorageError,
} from '../services/storage/config';
import { providerError } from '../services/object-storage';
import { parseRange } from '../services/storage/fileTypes';
import { receiveUpload, retryUpload } from '../services/storage/uploads';
import { sessionUserId, validSessionModes } from '../middleware/auth';
import * as repo from '../services/storage/repository';

const route =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
const actor = (req: Request) =>
  repo.digest(String(sessionUserId(req) || req.sessionID || 'session'));
const domains = (req: Request) => [
  'storage',
  ...(validSessionModes(req.session).includes('notes') ? ['notes'] : []),
  ...(validSessionModes(req.session).includes('database') ? ['database'] : []),
];
const page = z.object({
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const revision = z.number().int().positive();
const folderInput = z.object({
  name: storageName,
  parentId: storageId.nullable().default(null),
  color: z
    .string()
    .regex(/^#[a-fA-F0-9]{6}$/)
    .optional(),
});
const projectInput = z.object({
  name: storageName,
  description: z.string().max(2000).default(''),
  color: z
    .string()
    .regex(/^#[a-fA-F0-9]{6}$/)
    .optional(),
});
const errorHandler = (
  error: any,
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const safe =
    error instanceof z.ZodError
      ? new StorageError(
          'validation',
          error.issues[0]?.message || 'Invalid request',
          400,
        )
      : error instanceof StorageError
        ? error
        : providerError(error);
  res
    .status(safe.status)
    .json({ code: safe.code, error: safe.message, retryable: safe.retryable });
};

async function sendFile(
  req: Request,
  res: Response,
  file: any,
  thumbnail = false,
) {
  if (
    thumbnail &&
    (!file.mime.startsWith('image/') || file.mime === 'image/svg+xml')
  )
    throw repo.missing();
  const object = thumbnail
    ? await getOne(
        "SELECT * FROM storage_objects WHERE file_id=$1 AND kind='thumbnail' AND state='stored'",
        [file.id],
      )
    : await repo.original(file.id);
  if (!object) throw repo.missing();
  const provider = storageReadProvider(object.location),
    info = await provider.stat(object.object_key);
  if (info.size !== Number(file.size) && !thumbnail)
    throw new StorageError(
      'integrity',
      'Original size does not match its recorded metadata',
      503,
    );
  const active = ['text/html', 'image/svg+xml', 'application/xml'].includes(
    file.mime,
  );
  const download = req.query.download === '1' || active;
  res.set({
    'Content-Type': thumbnail ? 'image/webp' : file.mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  );
  let range;
  try {
    range = parseRange(req.headers.range, info.size);
  } catch (e) {
    res.setHeader('Content-Range', `bytes */${info.size}`);
    throw e;
  }
  if (range) {
    res.status(206);
    res.setHeader(
      'Content-Range',
      `bytes ${range.start}-${range.end}/${info.size}`,
    );
  }
  res.setHeader(
    'Content-Length',
    range ? range.end - range.start + 1 : info.size,
  );
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  await pipeline(await provider.openReadStream(object.object_key, range), res);
}

export const storageShareRouter = Router();
storageShareRouter.use(
  rateLimit({
    windowMs: 60000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
storageShareRouter.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  void requireStorage().then(() => next(), next);
});
storageShareRouter.get(
  '/:token',
  route(async (req, res) => {
    const data = await repo.sharedFiles(String(req.params.token));
    res.json({
      ...data,
      files: data.files.map((f) => ({
        ...f,
        contentUrl: `/api/storage-shares/${req.params.token}/files/${f.id}/content`,
        thumbnailUrl: f.thumbnailUrl
          ? `/api/storage-shares/${req.params.token}/files/${f.id}/thumbnail`
          : undefined,
      })),
    });
  }),
);
storageShareRouter.get(
  '/:token/files',
  route(async (req, res) => {
    const { offset } = page.parse(req.query),
      data = await repo.sharedFiles(String(req.params.token), offset);
    res.json({
      ...data,
      files: data.files.map((f) => ({
        ...f,
        contentUrl: `/api/storage-shares/${req.params.token}/files/${f.id}/content`,
        thumbnailUrl: f.thumbnailUrl
          ? `/api/storage-shares/${req.params.token}/files/${f.id}/thumbnail`
          : undefined,
      })),
    });
  }),
);
storageShareRouter.get(
  '/:token/files/:fileId/content',
  route(async (req, res) =>
    sendFile(
      req,
      res,
      await repo.authorizeSharedFile(
        String(req.params.token),
        storageId.parse(req.params.fileId),
      ),
    ),
  ),
);
storageShareRouter.get(
  '/:token/files/:fileId/thumbnail',
  route(async (req, res) =>
    sendFile(
      req,
      res,
      await repo.authorizeSharedFile(
        String(req.params.token),
        storageId.parse(req.params.fileId),
      ),
      true,
    ),
  ),
);
storageShareRouter.use(errorHandler);

const router = Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
router.get(
  '/status',
  route(async (_req, res) => {
    try {
      await requireStorage();
      storageProvider();
      res.json({
        enabled: true,
        schema: true,
        backend: process.env.STORAGE_BACKEND || 'local',
        maxUploadBytes: storageConfig().maxUploadBytes,
        worker: !!(await getOne(
          "SELECT id FROM storage_workers WHERE heartbeat_at>NOW()-INTERVAL '45 seconds'",
        )),
      });
    } catch (e: any) {
      res.status(e.status || 503).json({
        enabled: storageConfig().enabled,
        schema: e.code !== 'migration_required',
        worker: false,
        code: e.code || 'unavailable',
        error:
          e instanceof StorageError ? e.message : 'Storage is unavailable',
      });
    }
  }),
);
router.use((_req, _res, next) => {
  void requireStorage().then(() => next(), next);
});
router.use((req, res, next) => {
  void (async () => {
    const projectId = req.path.match(/^\/projects\/([^/]+)/)?.[1];
    if (projectId) {
      const project = await repo.project(storageId.parse(projectId));
      if (project.owner_domain && !domains(req).includes(project.owner_domain))
        throw new StorageError(
          'consumer_auth',
          'You do not have permission to browse this managed project',
          401,
        );
      res.locals.storageProject = project;
    }
    const uploadId = req.path.match(/^\/uploads\/([^/]+)/)?.[1];
    if (uploadId) {
      const upload = await repo.getUpload(storageId.parse(uploadId));
      if (upload.input.ownerDomain === 'notes') throw repo.missing();
      if (
        upload.input.ownerDomain === 'database' &&
        !domains(req).includes('database')
      )
        throw new StorageError(
          'consumer_auth',
          'Authentication is required to access this database upload',
          401,
        );
      res.locals.storageUpload = upload;
    }
  })().then(() => next(), next);
});
router.get(
  '/usage',
  route(async (_req, res) => res.json(await repo.usage())),
);
router.get(
  '/files',
  route(async (req, res) => {
    const p = page
      .extend({
        folderId: storageId.nullable().optional(),
        search: z.string().max(200).optional(),
        sort: z.enum(['name', 'updated', 'size']).optional(),
        projectId: storageId.optional(),
        all: z
          .enum(['1', '0'])
          .transform((v) => v === '1')
          .optional(),
      })
      .parse(req.query);
    if (p.projectId) {
      const project = await repo.project(p.projectId);
      if (project.owner_domain && !domains(req).includes(project.owner_domain))
        throw new StorageError(
          'consumer_auth',
          'Authentication is required to browse this project',
          401,
        );
    }
    res.json(await repo.files({ ...p, domains: domains(req) }));
  }),
);
router.get(
  '/files/:id',
  route(async (req, res) =>
    res.json({
      file: repo.fileDto(
        await repo.getFile(
          storageId.parse(req.params.id),
          false,
          domains(req),
        ),
      ),
    }),
  ),
);
router.get(
  '/files/:id/content',
  route(async (req, res) =>
    sendFile(
      req,
      res,
      await repo.getFile(storageId.parse(req.params.id), false, domains(req)),
    ),
  ),
);
router.get(
  '/files/:id/thumbnail',
  route(async (req, res) =>
    sendFile(
      req,
      res,
      await repo.getFile(storageId.parse(req.params.id), false, domains(req)),
      true,
    ),
  ),
);
router.patch(
  '/files/:id',
  route(async (req, res) =>
    res.json({
      file: await repo.updateFile(
        storageId.parse(req.params.id),
        z
          .object({
            name: storageName.optional(),
            folderId: storageId.nullable().optional(),
            revision,
          })
          .parse(req.body),
        actor(req),
      ),
    }),
  ),
);
router.post(
  '/uploads',
  route(async (req, res) =>
    res
      .status(201)
      .json(
        await repo.initializeUpload(uploadSchema.parse(req.body), actor(req)),
      ),
  ),
);
router.get(
  '/uploads',
  route(async (req, res) => {
    const ids = z
      .string()
      .max(5100)
      .transform((v) => v.split(','))
      .pipe(z.array(storageId).min(1).max(50))
      .parse(req.query.ids);
    res.json({
      uploads: (
        await query(
          "SELECT u.* FROM storage_uploads u JOIN storage_files f ON f.id=u.file_id WHERE u.workspace_id='default' AND u.id=ANY($1::text[]) AND f.owner_domain=ANY($2::text[])",
          [ids, domains(req)],
        )
      ).rows.map(repo.uploadDto),
    });
  }),
);
router.put(
  '/uploads/:id/content',
  route(async (req, res) => {
    if (!req.is('application/octet-stream'))
      throw new StorageError(
        'content_type',
        'Send file bytes as application/octet-stream',
        415,
      );
    const length = Number(req.headers['content-length']);
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      length > storageConfig().maxUploadBytes
    )
      throw new StorageError(
        'file_too_large',
        'Supply a valid bounded Content-Length',
        413,
      );
    res
      .status(202)
      .json(await receiveUpload(storageId.parse(req.params.id), req, length));
  }),
);
router.get(
  '/uploads/:id',
  route(async (req, res) =>
    res.json(
      repo.uploadDto(
        res.locals.storageUpload ??
          (await repo.getUpload(storageId.parse(req.params.id))),
      ),
    ),
  ),
);
router.post(
  '/uploads/:id/retry',
  route(async (req, res) =>
    res.json(await retryUpload(storageId.parse(req.params.id))),
  ),
);
router.post(
  '/uploads/:id/cancel',
  route(async (req, res) => {
    const cached = res.locals.storageUpload;
    if (cached && ['ready', 'cancelled', 'expired'].includes(cached.state)) {
      res.json(repo.uploadDto(cached));
      return;
    }
    res.json(
      await repo.requestUploadCancel(
        storageId.parse(req.params.id),
        actor(req),
      ),
    );
  }),
);
router.get(
  '/folders',
  route(async (_req, res) => res.json(await repo.folders())),
);
router.get(
  '/folders/:id',
  route(async (req, res) => {
    await repo.folderAvailable(storageId.parse(req.params.id));
    res.json({
      folder: repo.folderDto(
        await getOne('SELECT * FROM storage_folders WHERE id=$1', [
          req.params.id,
        ]),
      ),
    });
  }),
);
router.post(
  '/folders',
  route(async (req, res) =>
    res
      .status(201)
      .json({
        folder: await repo.saveFolder(folderInput.parse(req.body), actor(req)),
      }),
  ),
);
router.patch(
  '/folders/:id',
  route(async (req, res) =>
    res.json({
      folder: await repo.saveFolder(
        z
          .object({
            name: storageName.optional(),
            parentId: storageId.nullable().optional(),
            color: z
              .string()
              .regex(/^#[a-fA-F0-9]{6}$/)
              .optional(),
            revision,
          })
          .parse(req.body),
        actor(req),
        storageId.parse(req.params.id),
      ),
    }),
  ),
);
router.post(
  '/operations',
  route(async (req, res) =>
    res
      .status(202)
      .json(await repo.operate(operationSchema.parse(req.body), actor(req))),
  ),
);
router.get(
  '/trash',
  route(async (req, res) => {
    const queryPage = page.parse(req.query);
    const [filesResult, foldersResult] = await Promise.all([
      repo.files({ ...queryPage, trash: true }),
      repo.folders(true),
    ]);
    res.json({
      ...filesResult,
      ...foldersResult,
      retentionDays: storageConfig().retentionDays,
    });
  }),
);
router.get(
  '/jobs',
  route(async (req, res) =>
    res.json({
      jobs: (
        await query(
          'SELECT j.id,j.kind,j.file_id,j.upload_id,j.state,j.stage,j.progress,j.error,j.created_at FROM storage_jobs j JOIN storage_files f ON f.id=j.file_id WHERE f.owner_domain=ANY($1::text[]) ORDER BY j.created_at DESC LIMIT 100',
          [domains(req)],
        )
      ).rows,
    }),
  ),
);
router.get(
  '/jobs/:id',
  route(async (req, res) => {
    const r = await getOne(
      'SELECT j.id,j.kind,j.file_id,j.upload_id,j.state,j.stage,j.progress,j.error,j.created_at FROM storage_jobs j JOIN storage_files f ON f.id=j.file_id WHERE j.id=$1 AND f.owner_domain=ANY($2::text[])',
      [storageId.parse(req.params.id), domains(req)],
    );
    if (!r) throw repo.missing();
    res.json(r);
  }),
);
router.post(
  '/jobs/:id/cancel',
  route(async (req, res) => {
    const r = await getOne(
      "SELECT * FROM storage_jobs WHERE id=$1 AND kind='upload'",
      [storageId.parse(req.params.id)],
    );
    if (!r)
      throw new StorageError(
        'cannot_cancel',
        'Cleanup jobs cannot be cancelled',
        409,
      );
    const upload = await repo.getUpload(r.upload_id);
    if (upload.input.ownerDomain === 'notes') throw repo.missing();
    if (
      upload.input.ownerDomain === 'database' &&
      !domains(req).includes('database')
    )
      throw new StorageError(
        'consumer_auth',
        'Authentication is required to cancel its upload',
        401,
      );
    res.json(await repo.requestUploadCancel(r.upload_id, actor(req)));
  }),
);
router.get(
  '/projects',
  route(async (req, res) =>
    res.json({ projects: await repo.projects(domains(req)) }),
  ),
);
router.post(
  '/projects',
  route(async (req, res) =>
    res
      .status(201)
      .json({
        project: await repo.saveProject(
          projectInput.parse(req.body),
          actor(req),
        ),
      }),
  ),
);
router.get(
  '/projects/:id',
  route(async (req, res) =>
    res.json({
      project: repo.projectDto(
        res.locals.storageProject ??
          (await repo.project(storageId.parse(req.params.id))),
      ),
    }),
  ),
);
router.patch(
  '/projects/:id',
  route(async (req, res) =>
    res.json({
      project: await repo.saveProject(
        projectInput
          .omit({ description: true })
          .partial()
          .extend({ description: z.string().max(2000).optional(), revision })
          .parse(req.body),
        actor(req),
        storageId.parse(req.params.id),
      ),
    }),
  ),
);
router.delete(
  '/projects/:id',
  route(async (req, res) => {
    const projectId = storageId.parse(req.params.id);
    await repo.locked(async () => {
      const deleted = await query(
        "DELETE FROM storage_projects WHERE id=$1 AND workspace_id='default'",
        [projectId],
      );
      if (!deleted.rowCount) throw repo.missing();
      await repo.event(actor(req), 'project.delete', projectId);
    });
    res.json({ success: true });
  }),
);
router.get(
  '/projects/:id/items',
  route(async (req, res) =>
    res.json(
      await repo.projectItems(
        storageId.parse(req.params.id),
        domains(req),
        Boolean(res.locals.storageProject),
      ),
    ),
  ),
);
for (const method of ['post', 'delete'] as const)
  router[method](
    '/projects/:id/items',
    route(async (req, res) => {
      await repo.changeProjectItems(
        storageId.parse(req.params.id),
        z
          .object({ targets: z.array(targetSchema).min(1).max(200) })
          .parse(req.body).targets,
        method === 'delete',
        domains(req),
        Boolean(res.locals.storageProject),
      );
      res.json({ success: true });
    }),
  );
router.get(
  '/shares',
  route(async (_req, res) =>
    res.json({
      shares: (
        await query(
          'SELECT id,file_id,folder_id,created_at,expires_at,revoked_at FROM storage_share_links ORDER BY created_at DESC LIMIT 200',
        )
      ).rows,
    }),
  ),
);
router.post(
  '/shares',
  route(async (req, res) => {
    const b = z
      .object({ target: targetSchema, expiresAt: z.iso.datetime().optional() })
      .parse(req.body);
    if (b.expiresAt && new Date(b.expiresAt).getTime() <= Date.now())
      throw new StorageError('expiry', 'Choose an expiry in the future', 400);
    res
      .status(201)
      .json(await repo.createShare(b.target, actor(req), b.expiresAt));
  }),
);
router.post(
  '/imports/notes',
  route(async (req, res) => {
    if (!validSessionModes(req.session).includes('notes'))
      throw new StorageError(
        'consumer_auth',
        'Authentication is required to copy images to notes',
        401,
      );
    const input = z
        .object({ fileId: storageId, noteId: storageId })
        .parse(req.body),
      { importToNote } = await import('../services/storage/imports');
    res
      .status(201)
      .json(await importToNote(input.fileId, input.noteId, actor(req)));
  }),
);
router.delete(
  '/shares/:id',
  route(async (req, res) => {
    await query('UPDATE storage_share_links SET revoked_at=NOW() WHERE id=$1', [
      storageId.parse(req.params.id),
    ]);
    await repo.event(actor(req), 'share.revoke', String(req.params.id));
    res.json({ success: true });
  }),
);
router.use(errorHandler);
export default router;
