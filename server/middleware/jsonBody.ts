import { randomUUID } from 'node:crypto';
import express, { type Application, type ErrorRequestHandler } from 'express';
import { redactUrlPath, sanitizeLogString } from '../lib/logStore';

export function registerJsonBodyParsers(app: Application): void {
  app.use(/^\/api\/notes\/agents\/[^/]+\/(?:runs|run-stream)\/?$/, express.json({ inflate: false, limit: '24mb' }));
  app.use(express.json({ inflate: false, limit: '1mb' }));
}

const SAFE_ERROR_TYPES = new Set(['entity.parse.failed', 'entity.too.large', 'encoding.unsupported', 'request.aborted']);

export function createRequestErrorHandler(
  log: (metadata: { requestId: string; status: number; category: string }) => void =
    metadata => console.error('[server] Request error', metadata),
): ErrorRequestHandler {
  return (error, req, res, next) => {
    const requestId = randomUUID();
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
    const category = SAFE_ERROR_TYPES.has(error?.type) ? error.type : 'request_error';
    log({ requestId, status, category });
    const safePath = redactUrlPath(req.originalUrl || req.url);
    if (process.env.NODE_ENV === 'development' && !SAFE_ERROR_TYPES.has(category)) {
      console.error(`[server] ${req.method} ${safePath} -> ${status}:`, sanitizeLogString(String(error?.message || ''), 240));
    }
    if (res.headersSent) {
      next(new Error('Request failed after response started'));
      return;
    }
    res.status(status).json({
      error: status === 413 ? 'Request body too large'
        : category === 'encoding.unsupported' ? 'Unsupported request encoding'
        : status >= 500 ? 'Internal server error'
        : error?.message || 'Invalid request',
    });
  };
}
