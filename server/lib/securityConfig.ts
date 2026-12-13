export function validateSecurityConfig(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV !== 'production') return;
  const placeholder = /change-me|your-.*password|replace-this|insecure-fallback|^password\d*$|^secret\d*$/i;
  for (const name of ['SESSION_SECRET', 'DB_ENCRYPTION_KEY']) {
    const value = env[name] || '';
    if (value.length < 32 || placeholder.test(value) || /^(.)\1+$/.test(value)) {
      throw new Error(`${name} must contain at least 32 random non-placeholder characters in production`);
    }
  }
  if (env.SESSION_SECRET === env.DB_ENCRYPTION_KEY) {
    throw new Error('SESSION_SECRET and DB_ENCRYPTION_KEY must be different');
  }
}
