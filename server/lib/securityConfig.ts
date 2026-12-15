const placeholder = /change-(?:me|this|before)|your-.*(?:password|secret|key)|replace-this|insecure-fallback|^password\d*$|^secret\d*$/i;
const isLoopback = (hostname: string) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);

export type OAuthProvider = 'github' | 'google';

export function demoModeEnabled(env = process.env) {
  return env.MEMOLAB_DEMO_MODE === 'true';
}

export function browserSetupAllowed(env = process.env) {
  return env.NODE_ENV !== 'production' && !demoModeEnabled(env);
}

export function publicRegistrationAllowed(env = process.env) {
  return !demoModeEnabled(env) && env.MEMOLAB_ALLOW_REGISTRATION === 'true';
}

export function configuredOAuthProviders(env = process.env): OAuthProvider[] {
  const providers: OAuthProvider[] = [];
  if (env.OAUTH_GITHUB_CLIENT_ID?.trim() && env.OAUTH_GITHUB_CLIENT_SECRET?.trim()) {
    providers.push('github');
  }
  if (env.OAUTH_GOOGLE_CLIENT_ID?.trim() && env.OAUTH_GOOGLE_CLIENT_SECRET?.trim()) {
    providers.push('google');
  }
  return providers;
}

export function oauthSignupAllowed(env = process.env): boolean {
  if (demoModeEnabled(env)) return false;
  if (configuredOAuthProviders(env).length === 0) return false;
  return env.MEMOLAB_OAUTH_ALLOW_SIGNUP !== 'false';
}

export function memberLimits(env = process.env) {
  const nonNegInt = (name: string, fallback: number) => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
  };
  return {
    maxNotesPerUser: nonNegInt('MEMOLAB_MAX_NOTES_PER_USER', 100),
    maxImageBytesPerUser: nonNegInt('MEMOLAB_MAX_IMAGE_BYTES_PER_USER', 10 * 1024 * 1024),
  };
}

export function externalDatasetConfig(env = process.env) {
  const rawHosts = env.EXTERNAL_DATASET_ALLOWED_HOSTS?.trim();
  const allowedHosts = !rawHosts || rawHosts === '*'
    ? null
    : rawHosts
        .split(',')
        .map(h => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
        .filter(Boolean);
  const rawMax = env.EXTERNAL_DATASET_MAX_BYTES?.trim();
  const parsedMax = rawMax ? Number(rawMax) : 32 * 1024 * 1024;
  const maxBytes = Number.isSafeInteger(parsedMax) && parsedMax > 0
    ? Math.min(parsedMax, 64 * 1024 * 1024)
    : 32 * 1024 * 1024;
  return {
    enabled: env.EXTERNAL_DATASETS_ENABLED !== 'false',
    allowedHosts,
    maxBytes,
  };
}

export function strongAdminPassword(value: string) {
  return value.length >= 16 && value.length <= 128 && !placeholder.test(value) && !/^(.)\1+$/.test(value);
}

export function configuredOrigin(value = ''): URL | undefined {
  try {
    const url = new URL(value.trim());
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url;
  } catch { /* Invalid or missing origin. */ }
}

export function validateSecurityConfig(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV !== 'production') return;
  const origin = configuredOrigin(env.PUBLIC_ORIGIN);
  if (!origin || (origin.protocol !== 'https:' && !isLoopback(origin.hostname))) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin in production. HTTP is supported on loopback for local use.');
  }
  if (origin.protocol === 'https:' && env.COOKIE_SECURE === 'false') {
    throw new Error('COOKIE_SECURE cannot be disabled for a production HTTPS origin');
  }
  if (env.PG_PASSWORD && (/^(memolab|postgres)$/i.test(env.PG_PASSWORD) || placeholder.test(env.PG_PASSWORD))) {
    throw new Error('PG_PASSWORD cannot use a shipped default in production');
  }
  for (const name of ['SESSION_SECRET', 'DB_ENCRYPTION_KEY']) {
    const value = env[name]?.trim() || '';
    if (value.length < 32 || value !== env[name] || placeholder.test(value) || /^(.)\1+$/.test(value)) {
      throw new Error(`${name} must contain at least 32 random non-placeholder characters in production`);
    }
  }
  if (env.SESSION_SECRET === env.DB_ENCRYPTION_KEY) {
    throw new Error('SESSION_SECRET and DB_ENCRYPTION_KEY must be different');
  }
}
