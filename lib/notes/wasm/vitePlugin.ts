import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);

export const NOTES_SANDBOX_PATH = '/notes-sandbox.html';
export const NOTES_SANDBOX_ASSETS_PREFIX = '/notes-sandbox-assets/';

export const SANDBOX_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "worker-src blob:",
  "connect-src blob: https://cdn.jsdelivr.net https://extensions.duckdb.org https://pypi.org https://files.pythonhosted.org",
].join('; ');

function getRawAssetMap(): Map<string, { filePath: string; mime: string }> {
  const duckDist = path.dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'));
  const pyDir = path.dirname(require.resolve('pyodide/pyodide.asm.js'));
  return new Map([
    ['duckdb-browser-eh.worker.js', { filePath: path.join(duckDist, 'duckdb-browser-eh.worker.js'), mime: 'application/javascript; charset=utf-8' }],
    ['duckdb-eh.wasm', { filePath: path.join(duckDist, 'duckdb-eh.wasm'), mime: 'application/wasm' }],
    ['duckdb-browser-mvp.worker.js', { filePath: path.join(duckDist, 'duckdb-browser-mvp.worker.js'), mime: 'application/javascript; charset=utf-8' }],
    ['duckdb-mvp.wasm', { filePath: path.join(duckDist, 'duckdb-mvp.wasm'), mime: 'application/wasm' }],
    ['pyodide.asm.js', { filePath: path.join(pyDir, 'pyodide.asm.js'), mime: 'application/javascript; charset=utf-8' }],
    ['pyodide.asm.wasm', { filePath: path.join(pyDir, 'pyodide.asm.wasm'), mime: 'application/wasm' }],
    ['python_stdlib.zip', { filePath: path.join(pyDir, 'python_stdlib.zip'), mime: 'application/zip' }],
    ['pyodide-lock.json', { filePath: path.join(pyDir, 'pyodide-lock.json'), mime: 'application/json; charset=utf-8' }],
  ]);
}

async function buildSandboxHtml(wasmDir: string, minify: boolean): Promise<string> {
  const esbuild = require('esbuild') as typeof import('esbuild');
  const commonOpts: import('esbuild').BuildOptions = {
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    minify,
    mainFields: ['browser', 'module', 'main'],
    conditions: ['browser', 'import', 'default'],
    external: ['node:*', 'ws'],
    define: {
      'process.env.NODE_ENV': JSON.stringify(minify ? 'production' : 'development'),
    },
  };

  const [pyResult, frameResult] = await Promise.all([
    esbuild.build({
      ...commonOpts,
      entryPoints: [path.join(wasmDir, 'sandboxPyWorker.ts')],
    }),
    esbuild.build({
      ...commonOpts,
      entryPoints: [path.join(wasmDir, 'sandboxFrame.ts')],
    }),
  ]);

  const pyCode = pyResult.outputFiles?.[0]?.text || '';
  const frameCode = frameResult.outputFiles?.[0]?.text || '';
  const serializedPy = JSON.stringify(pyCode).replace(/</g, '\\u003c');
  const safeFrame = frameCode.replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}" />
  <title>Memo WASM Sandbox</title>
</head>
<body>
  <script>window.__MEMOLAB_PY_WORKER_CODE__ = ${serializedPy};</script>
  <script>${safeFrame}</script>
</body>
</html>
`;
}

export function notesSandboxPlugin(wasmDir = path.resolve(__dirname)): Plugin {
  let isBuild = false;
  let cachedHtml: string | null = null;
  const assetMap = getRawAssetMap();

  const attachMiddleware = (middlewares: any, htmlProvider: () => Promise<string>) => {
    middlewares.use(async (req: any, res: any, next: any) => {
      const reqPath = (req.url || '').split('?')[0];
      if (reqPath === NOTES_SANDBOX_PATH) {
        try {
          const html = await htmlProvider();
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(html);
        } catch (err) {
          next(err);
        }
        return;
      }

      if (reqPath.startsWith(NOTES_SANDBOX_ASSETS_PREFIX)) {
        const assetName = reqPath.slice(NOTES_SANDBOX_ASSETS_PREFIX.length);
        const entry = assetMap.get(assetName);
        if (entry) {
          try {
            const bytes = await fs.readFile(entry.filePath);
            res.statusCode = 200;
            res.setHeader('Content-Type', entry.mime);
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.end(bytes);
          } catch (err) {
            next(err);
          }
          return;
        }
      }

      next();
    });
  };

  return {
    name: 'memolab-notes-wasm-sandbox',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    configureServer(server) {
      attachMiddleware(server.middlewares, () => buildSandboxHtml(wasmDir, false));
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares, async () => cachedHtml || buildSandboxHtml(wasmDir, true));
    },
    async buildStart() {
      if (isBuild) {
        cachedHtml = await buildSandboxHtml(wasmDir, true);
      }
    },
    async generateBundle() {
      if (!cachedHtml) return;
      this.emitFile({
        type: 'asset',
        fileName: 'notes-sandbox.html',
        source: cachedHtml,
      });
      for (const [assetName, entry] of assetMap.entries()) {
        const source = await fs.readFile(entry.filePath);
        this.emitFile({
          type: 'asset',
          fileName: `notes-sandbox-assets/${assetName}`,
          source,
        });
      }
    },
  };
}
