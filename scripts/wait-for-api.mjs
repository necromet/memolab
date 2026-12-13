import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function getApiOrigin() {
  let port = process.env.SERVER_PORT;
  for (const filename of ['.env.local', '.env']) {
    const path = join(root, filename);
    if (port !== undefined || !existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const match = line.trim().match(/^SERVER_PORT\s*=(.*)$/);
      if (!match) continue;
      port = match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
      break;
    }
  }
  return `http://127.0.0.1:${port || 3101}`;
}

const url = `${getApiOrigin()}/api/health`;
console.log(`[dev] Waiting for Memolab API at ${url}…`);
const deadline = Date.now() + 120_000;
let ready = false;
while (Date.now() < deadline) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    if (response.ok) {
      const body = await response.json();
      if (body?.ok === true || body?.status === 'ok') {
        ready = true;
        break;
      }
    }
  } catch { /* API still starting */ }
  await delay(500);
}
if (!ready) {
  console.error('[dev] API did not become ready within 120 seconds. Check PostgreSQL and server logs above.');
  process.exitCode = 1;
} else {
  console.log('[dev] API ready. Starting Vite.');
}
