export function sanitizeDatabaseError(error: unknown): string {
  const raw = typeof error === 'string'
    ? error
    : error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message || 'Database query failed')
      : 'Database query failed';
  return raw
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection]')
    .replace(/password\s*=\s*\S+/gi, 'password=[redacted]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[redacted]')
    .slice(0, 500);
}

export function sanitizeLogString(value: string, maxLen = 400): string {
  return value
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[connection]')
    .replace(/password\s*=\s*\S+/gi, 'password=[redacted]')
    .replace(/\b(Authorization\s*:\s*(?:Bearer|Basic)\s+)[A-Za-z0-9._~+\/-]+=*/gi, '$1[redacted]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{8,}=*/gi, '$1[redacted]')
    .slice(0, maxLen);
}

export function redactUrlPath(rawUrl: string): string {
  const withoutQuery = String(rawUrl || '/').split('?')[0].split('#')[0] || '/';
  return withoutQuery.replace(/(\/api\/storage-shares\/)[^/]+/gi, '$1:token');
}

export function slowQueryThresholdMs(): number {
  const configured = Number(process.env.SLOW_QUERY_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 250;
}

export function installConsoleTimestampPrefix(): void {}

export function requestLoggerMiddleware(): (req: any, res: any, next: () => void) => void {
  return (_req, _res, next) => next();
}

export function setPoolStatsProvider(_provider: () => unknown): void {}
export function setExplorerPoolStatsProvider(_provider: () => unknown): void {}
export function setCatalogStatsProvider(_provider: () => unknown): void {}

export function recordDbQuery(input: {
  durationMs: number;
  slow: boolean;
  errored: boolean;
  sql?: string;
  rowCount?: number | null;
  code?: string;
  errorMessage?: string;
}): void {
  if (input.errored) {
    console.error(`[db] Query error (${Math.round(input.durationMs)}ms): ${sanitizeDatabaseError(input.errorMessage || 'Database query failed')}`);
  } else if (input.slow) {
    console.warn(`[db] Slow query (${Math.round(input.durationMs)}ms)`);
  }
}
