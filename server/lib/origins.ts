import type { Request, Response, NextFunction } from 'express';

export const SESSION_COOKIE_NAME = 'memolab.sid';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function sessionCookieOptions(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const publicOrigin = env.PUBLIC_ORIGIN?.trim() || '';
  const isHttpsPublic = publicOrigin.startsWith('https://');
  const secure = env.COOKIE_SECURE === 'true' ? true : env.COOKIE_SECURE === 'false' ? false : (production && isHttpsPublic);
  const domain = env.SESSION_COOKIE_DOMAIN?.trim() || undefined;
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    ...(domain ? { domain } : {}),
    maxAge: SESSION_TTL_MS,
  };
}

export function allowedOrigins(env = process.env): string[] {
  const vitePort = env.VITE_PORT?.trim() || '5173';
  const serverPort = env.SERVER_PORT?.trim() || '3101';
  const defaults = [
    `http://localhost:${vitePort}`,
    `http://127.0.0.1:${vitePort}`,
    `http://localhost:${serverPort}`,
    `http://127.0.0.1:${serverPort}`,
  ];
  const publicOrigin = env.PUBLIC_ORIGIN?.trim();
  if (publicOrigin) {
    try {
      defaults.push(new URL(publicOrigin).origin);
    } catch { /* Ignore invalid URL */ }
  }
  const extra = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
    .flatMap(raw => {
      try { return [new URL(raw).origin]; } catch { return []; }
    });
  return [...new Set([...defaults, ...extra])];
}

export function trustedOriginGuard(origins: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const requestHost = req.get('host');
    const sameHostOrigin = requestHost ? `${req.protocol}://${requestHost}` : null;
    const isAllowed = (origin: string) => origins.includes(origin) || (sameHostOrigin !== null && origin === sameHostOrigin);

    if (req.headers.origin) {
      if (isAllowed(req.headers.origin)) return next();
      return res.status(403).json({ error: 'Origin not allowed' });
    }
    if (req.headers.referer) {
      try {
        if (isAllowed(new URL(req.headers.referer).origin)) return next();
      } catch { /* Reject malformed referer */ }
      return res.status(403).json({ error: 'Origin not allowed' });
    }
    const fetchSite = String(req.headers['sec-fetch-site'] || '');
    if (['same-site', 'cross-site'].includes(fetchSite)) {
      return res.status(403).json({ error: 'Origin not allowed' });
    }
    return next();
  };
}
