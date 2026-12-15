export const NOTES_SANDBOX_PATH = '/notes-sandbox.html';
export const NOTES_SANDBOX_ASSETS_PREFIX = '/notes-sandbox-assets/';

export const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  'worker-src blob:',
  'connect-src blob: https://cdn.jsdelivr.net https://extensions.duckdb.org https://pypi.org https://files.pythonhosted.org',
].join('; ');

export const SANDBOX_CSP_HEADER = `sandbox allow-scripts; frame-ancestors 'self'; ${SANDBOX_CSP}`;
