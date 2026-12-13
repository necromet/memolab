import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getOne } from '../db/pg';
import { dataProjectsSchemaVersion, requireDataProjects } from '../db/dataProjects';
import { storageConfig, StorageError } from '../services/storage/config';
import * as storageRepo from '../services/storage/repository';
import { storageId, storageName } from '../../lib/storage/contracts';
import { validSessionModes } from '../middleware/auth';
import {
  assertAnalyticsConfig,
  dataProjectsConfig,
  DataProjectError,
  sanitizeAnalyticsError,
} from '../services/dataProjects/config';
import {
  createProject,
  executeProjectPreviewQuery,
  getProjectDto,
  getProjectDatasets,
  getProjectSchemaBrowserInfo,
  listProjects,
  retryProvisionProject,
} from '../services/dataProjects/projectService';
import {
  cancelProjectImport,
  commitProjectImport,
  getProjectImport,
  initializeProjectImport,
  listProjectImports,
  previewProjectImport,
  receiveProjectImportBytes,
  retryProjectImport,
} from '../services/dataProjects/importService';
import {
  createProjectView,
  listProjectViews,
  updateProjectView,
} from '../services/dataProjects/viewService';

const router = Router();

const route =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

const actor = (req: Request) => storageRepo.digest(req.sessionID || 'session');
const projectIdParam = (req: Request) => String(req.params.projectId);
const importIdParam = (req: Request) => String(req.params.importId);
const viewIdParam = (req: Request) => String(req.params.viewId);

const createProjectSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
  idempotencyKey: z.string().regex(/^[\w-]{1,120}$/).optional(),
});

const initImportSchema = z
  .object({
    idempotencyKey: z.string().regex(/^[\w-]{1,120}$/),
    name: storageName.optional(),
    size: z.number().int().positive().safe().optional(),
    sourceFileId: storageId.optional(),
  })
  .refine(
    (input) => (input.sourceFileId ? !input.name && !input.size : !!input.name && !!input.size),
    'Provide a CSV file name and size, or select a Storage fileId.',
  );

const previewImportSchema = z.object({
  mapping: z.array(z.any()).optional(),
});

const commitImportSchema = z.object({
  tableName: z.string().trim().min(1).max(63),
  displayName: z.string().trim().max(120).optional(),
  mapping: z.array(z.any()).min(1),
  idempotencyKey: z.string().regex(/^[\w-]{1,120}$/),
  mode: z.enum(['create', 'replace']).optional().default('create'),
});

const createViewSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  sql: z.string().trim().min(1).max(100_000),
});

const updateViewSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  sql: z.string().trim().min(1).max(100_000),
  expectedRevision: z.number().int().positive(),
});

router.get(
  '/status',
  route(async (_req, res) => {
    const config = dataProjectsConfig();
    let configured = false;
    let migrated = false;
    let code: string | undefined;
    let error: string | undefined;

    try {
      assertAnalyticsConfig(config);
      configured = true;
      if (config.enabled) {
        const version = await dataProjectsSchemaVersion();
        migrated = version >= 1;
        if (!migrated) {
          code = 'migration_required';
          error = 'Run data-projects:migrate -- --apply before using Data projects.';
        }
      } else {
        code = 'disabled';
        error = 'Data projects are disabled (DATA_PROJECTS_ENABLED=false).';
      }
    } catch (err: any) {
      code = err?.code || 'unavailable';
      error = err instanceof DataProjectError ? err.message : 'Analytics PostgreSQL is unavailable.';
    }

    const storageEnabled = process.env.STORAGE_ENABLED === 'true';
    let storageSchemaReady = false;
    let storageWorkerReady = false;
    if (storageEnabled) {
      const versionRow = await getOne('SELECT COALESCE(MAX(version), 0) AS version FROM storage_migrations').catch(
        () => null,
      );
      storageSchemaReady = Number(versionRow?.version || 0) >= 4;
      if (storageSchemaReady) {
        storageWorkerReady = !!(await getOne(
          "SELECT id FROM storage_workers WHERE heartbeat_at > NOW() - INTERVAL '45 seconds' LIMIT 1",
        ).catch(() => null));
      }
    }

    res.json({
      enabled: config.enabled,
      configured,
      migrated,
      storageEnabled,
      storageSchemaReady,
      storageWorkerReady,
      ...(code ? { code } : {}),
      ...(error ? { error } : {}),
      limits: {
        maxCsvBytes: config.maxCsvBytes,
        maxCsvRows: config.maxCsvRows,
        maxCsvColumns: config.maxCsvColumns,
        maxFieldChars: config.maxFieldChars,
        previewSampleRows: config.previewSampleRows,
        queryMaxRows: config.queryMaxRows,
        queryTimeoutMs: config.queryTimeoutMs,
      },
    });
  }),
);

router.get(
  '/',
  route(async (_req, res) => {
    res.json({ projects: await listProjects() });
  }),
);

router.post(
  '/',
  route(async (req, res) => {
    const body = createProjectSchema.parse(req.body);
    const result = await createProject(body);
    res.status(result.created ? 201 : 200).json(result);
  }),
);

router.get(
  '/:projectId',
  route(async (req, res) => {
    const projectId = projectIdParam(req);
    const project = await getProjectDto(projectId);
    const [datasets, views, imports] = await Promise.all([
      getProjectDatasets(projectId),
      listProjectViews(projectId),
      listProjectImports(projectId),
    ]);
    res.json({ project, datasets, views, imports });
  }),
);

router.post(
  '/:projectId/retry-provision',
  route(async (req, res) => {
    const project = await retryProvisionProject(projectIdParam(req));
    res.json({ project });
  }),
);

router.get(
  '/:projectId/schema',
  route(async (req, res) => {
    res.json(await getProjectSchemaBrowserInfo(projectIdParam(req)));
  }),
);

router.post(
  '/:projectId/query',
  route(async (req, res) => {
    const { sql, maxRows, timeout } = z
      .object({
        sql: z.string().trim().min(1),
        maxRows: z.number().int().positive().max(1000).optional(),
        timeout: z.number().int().positive().max(30_000).optional(),
      })
      .parse(req.body);

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const result = await executeProjectPreviewQuery(projectIdParam(req), sql, {
        maxRows,
        timeoutMs: timeout,
        signal: controller.signal,
      });
      res.json(result);
    } finally {
      res.off('close', onClose);
    }
  }),
);

router.get(
  '/:projectId/imports',
  route(async (req, res) => {
    res.json({ imports: await listProjectImports(projectIdParam(req)) });
  }),
);

router.post(
  '/:projectId/imports',
  route(async (req, res) => {
    const input = initImportSchema.parse(req.body);
    const created = await initializeProjectImport(
      projectIdParam(req),
      input,
      actor(req),
      validSessionModes(req.session),
    );
    res.status(202).json({ import: created });
  }),
);

router.get(
  '/:projectId/imports/:importId',
  route(async (req, res) => {
    res.json({ import: await getProjectImport(projectIdParam(req), importIdParam(req)) });
  }),
);

router.put(
  '/:projectId/imports/:importId/content',
  route(async (req, res) => {
    const config = await requireDataProjects();
    if (!req.is('application/octet-stream')) {
      throw new StorageError('content_type', 'Send CSV file bytes as application/octet-stream.', 415);
    }
    const length = Number(req.headers['content-length']);
    const limit = Math.min(config.maxCsvBytes, storageConfig().maxUploadBytes);
    if (!Number.isSafeInteger(length) || length <= 0 || length > limit) {
      throw new StorageError('file_too_large', `Supply a valid Content-Length up to ${limit} bytes.`, 413);
    }
    const updated = await receiveProjectImportBytes(projectIdParam(req), importIdParam(req), req, length);
    res.status(202).json({ import: updated });
  }),
);

router.post(
  '/:projectId/imports/:importId/retry',
  route(async (req, res) => {
    res.json({ import: await retryProjectImport(projectIdParam(req), importIdParam(req)) });
  }),
);

router.post(
  '/:projectId/imports/:importId/cancel',
  route(async (req, res) => {
    res.json({ import: await cancelProjectImport(projectIdParam(req), importIdParam(req), actor(req)) });
  }),
);

router.post(
  '/:projectId/imports/:importId/preview',
  route(async (req, res) => {
    const body = previewImportSchema.parse(req.body ?? {});
    const preview = await previewProjectImport(
      projectIdParam(req),
      importIdParam(req),
      validSessionModes(req.session),
      body.mapping,
    );
    res.json({ preview });
  }),
);

router.post(
  '/:projectId/imports/:importId/commit',
  route(async (req, res) => {
    const body = commitImportSchema.parse(req.body);
    const result = await commitProjectImport(
      projectIdParam(req),
      importIdParam(req),
      body,
      validSessionModes(req.session),
    );
    res.status(result.idempotent ? 200 : 201).json(result);
  }),
);

router.get(
  '/:projectId/views',
  route(async (req, res) => {
    res.json({ views: await listProjectViews(projectIdParam(req)) });
  }),
);

router.post(
  '/:projectId/views',
  route(async (req, res) => {
    const body = createViewSchema.parse(req.body);
    const view = await createProjectView(projectIdParam(req), body);
    res.status(201).json({ view });
  }),
);

router.put(
  '/:projectId/views/:viewId',
  route(async (req, res) => {
    const body = updateViewSchema.parse(req.body);
    const view = await updateProjectView(projectIdParam(req), viewIdParam(req), body);
    res.json({ view });
  }),
);

router.use((error: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({
      code: 'validation',
      error: error.issues[0]?.message || 'Invalid Data project request.',
    });
    return;
  }
  if (error instanceof DataProjectError) {
    res.status(error.status).json({
      code: error.code,
      error: error.message,
      retryable: error.retryable,
      ...(error.details ? { details: error.details } : {}),
    });
    return;
  }
  if (error instanceof StorageError) {
    res.status(error.status).json({
      code: error.code,
      error: error.message,
      retryable: error.retryable,
    });
    return;
  }
  console.error('[database/projects] Error:', sanitizeAnalyticsError(error));
  res.status(500).json({
    code: 'internal_error',
    error: sanitizeAnalyticsError(error),
  });
});

export default router;
