import './lib/loadEnv';
import { appRoot } from './lib/environment';

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import { initializeDatabaseWithRetry, pool } from './db/index';
import { PostgresSessionStore } from './db/sessionStore';
import { requireAdmin, requireAuth } from './middleware/auth';
import { registerJsonBodyParsers, createRequestErrorHandler, protectProductionApiErrors } from './middleware/jsonBody';
import { SESSION_COOKIE_NAME, allowedOrigins, sessionCookieOptions, trustedOriginGuard } from './lib/origins';
import { externalDatasetConfig, validateSecurityConfig } from './lib/securityConfig';
import { NOTES_SANDBOX_ASSETS_PREFIX, NOTES_SANDBOX_PATH, SANDBOX_CSP_HEADER } from '../lib/notes/wasm/sandboxPolicy';
import { installConsoleTimestampPrefix, requestLoggerMiddleware } from './lib/logStore';
import { dashboardOrigins } from './services/noteArtifacts/dashboards';
import { createAuthRouter } from './routes/auth';
import settingsRoutes from './routes/settings';
import notesRoutes from './routes/notes';
import publicRoutes from './routes/public';
import skillsRoutes from './routes/skills';
import databaseRoutes from './routes/database';
import storageRoutes, { storageShareRouter } from './routes/storage';

installConsoleTimestampPrefix();
validateSecurityConfig(process.env);

const app = express();
const PORT = Number(process.env.SERVER_PORT || 3101);
const HOST = process.env.SERVER_HOST?.trim() || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

if (process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}

const sessionSecret = process.env.SESSION_SECRET?.trim() || 'memolab-dev-session-secret-change-me';
const cookieOptions = sessionCookieOptions(process.env);
const corsOrigins = allowedOrigins(process.env);

const externalDatasets = externalDatasetConfig(process.env);
const externalDatasetConnectSrc = !externalDatasets.enabled
  ? []
  : externalDatasets.allowedHosts
    ? externalDatasets.allowedHosts.map(host => `https://${host}`)
    : ['https:'];

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'same-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'blob:', 'https:'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: ["'self'", ...dashboardOrigins()],
        connectSrc: [
          "'self'",
          'https://cdn.jsdelivr.net',
          'https://extensions.duckdb.org',
          'https://pypi.org',
          'https://files.pythonhosted.org',
          ...externalDatasetConnectSrc,
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
        ...(!cookieOptions.secure && { upgradeInsecureRequests: null }),
      },
    },
  }),
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || corsOrigins.includes(origin)) return callback(null, true);
      callback(null, false);
    },
    credentials: true,
  }),
);

protectProductionApiErrors(app);
app.use(trustedOriginGuard(corsOrigins));
registerJsonBodyParsers(app);

const sessionStore = new PostgresSessionStore(pool);
app.use(
  session({
    name: SESSION_COOKIE_NAME,
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: cookieOptions,
  }),
);

app.use(requestLoggerMiddleware());

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 90,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
});

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.set('Cache-Control', 'no-store').json({ ok: true, status: 'ok', db: 'connected', service: 'memolab' });
  } catch (err) {
    console.error('[server] Database health check failed:', err);
    res.status(503).set('Cache-Control', 'no-store').json({ ok: false, db: 'error' });
  }
});

app.use('/api/auth', authLimiter, createAuthRouter(sessionSecret) as unknown as RequestHandler);
app.use('/api/public/skills', apiLimiter, skillsRoutes);
app.use('/api/public', apiLimiter, publicRoutes);
app.use('/api/storage-shares', storageShareRouter);

app.use('/api', apiLimiter, writeLimiter, requireAuth);
app.use('/api/settings', settingsRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/storage', requireAdmin, storageRoutes);
app.use('/api/database', requireAdmin, databaseRoutes);

const distDir = resolve(appRoot, 'dist');
if (existsSync(distDir)) {
  const sandboxHtml = resolve(distDir, 'notes-sandbox.html');
  app.use(
    NOTES_SANDBOX_ASSETS_PREFIX.slice(0, -1),
    express.static(resolve(distDir, 'notes-sandbox-assets'), { maxAge: '7d', immutable: true }),
  );
  app.use(express.static(distDir, {
    index: false,
    setHeaders(res, file) {
      if (file !== sandboxHtml) return;
      res.setHeader('Content-Security-Policy', SANDBOX_CSP_HEADER);
      res.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.get('{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    if (req.path === NOTES_SANDBOX_PATH) return res.sendStatus(404);
    const indexHtml = resolve(distDir, 'index.html');
    if (existsSync(indexHtml)) return res.sendFile(indexHtml);
    return next();
  });
}

app.use(createRequestErrorHandler());

async function startServer() {
  await initializeDatabaseWithRetry();

  const server = app.listen(PORT, HOST, () => {
    console.log(`[server] Memolab API listening on http://${HOST}:${PORT}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      sessionStore.close();
      await pool.end().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startServer().catch(err => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
