import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { getOne } from '../db/pg';
import { validSessionModes } from '../middleware/auth';
import { DataProjectError, sanitizeAnalyticsError } from '../services/dataProjects/config';
import {
  getManagedViewStatus,
  listAllReadyViewsForNotes,
  queryManagedViewForNote,
} from '../services/dataProjects/viewService';
import {
  executeProjectQueryForNote,
  listAllReadyProjectsForNotes,
} from '../services/dataProjects/projectService';

const router = Router();

const route =
  (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

function requireDatabaseGrant(req: Request): void {
  if (!validSessionModes(req.session).includes('database')) {
    throw new DataProjectError(
      'database_auth',
      'Unlock Database Lab to select or refresh saved data project views.',
      401,
    );
  }
}

async function assertNoteExists(noteId: string): Promise<void> {
  const row = await getOne('SELECT id FROM notes WHERE id = $1', [noteId]);
  if (!row) {
    throw new DataProjectError('note_not_found', 'Note not found.', 404);
  }
}

const refreshSchema = z.object({
  projectId: z.string().regex(/^dp_[a-f0-9]{16}$/),
  viewId: z.string().regex(/^vw_[a-f0-9]{16}$/),
});

const noteProjectQuerySchema = z.object({
  projectId: z.string().regex(/^dp_[a-f0-9]{16}$/),
  sql: z.string().trim().min(1).max(100_000),
  maxRows: z.number().int().positive().max(1000).optional(),
});

router.get(
  '/:noteId/data-projects',
  route(async (req, res) => {
    requireDatabaseGrant(req);
    await assertNoteExists(String(req.params.noteId));
    const projects = await listAllReadyProjectsForNotes();
    res.json({ projects });
  }),
);

router.post(
  '/:noteId/data-projects/query',
  route(async (req, res) => {
    requireDatabaseGrant(req);
    const noteId = String(req.params.noteId);
    const { projectId, sql, maxRows } = noteProjectQuerySchema.parse(req.body);
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const result = await executeProjectQueryForNote(noteId, projectId, sql, {
        maxRows,
        signal: controller.signal,
      });
      res.json(result);
    } finally {
      res.off('close', onClose);
    }
  }),
);

router.get(
  '/:noteId/data-views',
  route(async (req, res) => {
    requireDatabaseGrant(req);
    await assertNoteExists(String(req.params.noteId));
    const projects = await listAllReadyViewsForNotes();
    res.json({ projects });
  }),
);

router.get(
  '/:noteId/data-views/:projectId/:viewId/status',
  route(async (req, res) => {
    requireDatabaseGrant(req);
    await assertNoteExists(String(req.params.noteId));
    const projectId = String(req.params.projectId);
    const viewId = String(req.params.viewId);
    if (!/^dp_[a-f0-9]{16}$/.test(projectId) || !/^vw_[a-f0-9]{16}$/.test(viewId)) {
      res.json({ exists: false });
      return;
    }
    res.json(await getManagedViewStatus(projectId, viewId));
  }),
);

router.post(
  '/:noteId/data-views/refresh',
  route(async (req, res) => {
    requireDatabaseGrant(req);
    const noteId = String(req.params.noteId);
    const { projectId, viewId } = refreshSchema.parse(req.body);
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const result = await queryManagedViewForNote(noteId, projectId, viewId, controller.signal);
      res.json(result);
    } finally {
      res.off('close', onClose);
    }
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
      error: error.issues[0]?.message || 'Invalid managed view request.',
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
  console.error('[notes/data-views] Error:', sanitizeAnalyticsError(error));
  res.status(500).json({
    code: 'internal_error',
    error: sanitizeAnalyticsError(error),
  });
});

export default router;
