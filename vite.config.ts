import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { notesSandboxPlugin } from './lib/notes/wasm/vitePlugin';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getDevApiOrigin() {
  let port = process.env.SERVER_PORT;
  for (const filename of ['.env.local', '.env']) {
    const envPath = path.join(__dirname, filename);
    if (port !== undefined || !fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const match = line.trim().match(/^SERVER_PORT\s*=(.*)$/);
      if (!match) continue;
      port = match[1].trim().replace(/^(['"])(.*)\1$/, '$2');
      break;
    }
  }
  return `http://127.0.0.1:${port || 3101}`;
}

function pgsqlAstParserPlugin() {
  let cachedBundle: string | null = null;

  return {
    name: 'pgsql-ast-parser-esm',
    enforce: 'pre' as const,
    configResolved() {
      const parserPath = require.resolve('pgsql-ast-parser');
      const parserRequire = createRequire(parserPath);
      const mooPath = parserRequire.resolve('moo');
      const nearleyPath = parserRequire.resolve('nearley');

      let code = fs.readFileSync(parserPath, 'utf-8');
      const mooSrc = fs.readFileSync(mooPath, 'utf-8');
      const nearleySrc = fs.readFileSync(nearleyPath, 'utf-8');

      const wrapCjs = (source: string) => {
        return `(function() {\nvar define;\nvar module = { exports: {} };\nvar exports = module.exports;\n(function(module, exports) {\n${source}\n})(module, exports);\nreturn module.exports;\n})()`;
      };

      code = code.replace(
        'module.exports = require("moo");',
        `module.exports = ${wrapCjs(mooSrc)};`,
      );
      code = code.replace(
        'module.exports = require("nearley");',
        `module.exports = ${wrapCjs(nearleySrc)};`,
      );

      code = code.replace(
        '(function(e, a) { for(var i in a) e[i] = a[i]; }(exports,',
        'var __pgExports = {}; (function(e, a) { for(var i in a) e[i] = a[i]; }(__pgExports,',
      );

      const exportsList = [
        'parse', 'parseFirst', 'parseArrayLiteral', 'parseGeometricLiteral',
        'parseIntervalLiteral', 'parseWithComments', 'astVisitor', 'arrayNilMap',
        'assignChanged', 'astMapper', 'toSql', 'intervalToString', 'normalizeInterval', 'locationOf',
      ];
      const esmExports = exportsList.map(n => `export var ${n} = __pgExports.${n};`).join('\n');

      cachedBundle = `${code}\n${esmExports}\nexport default __pgExports;\n`;
    },
    resolveId(source: string) {
      if (source === 'pgsql-ast-parser') {
        return { id: '\0pgsql-ast-parser-esm' };
      }
      return null;
    },
    load(id: string) {
      if (id === '\0pgsql-ast-parser-esm') return cachedBundle;
      return null;
    },
  };
}

export default defineConfig(() => {
  const vitePort = Number(process.env.VITE_PORT || 5173);
  return {
    base: '/',
    worker: { format: 'es' as const },
    server: {
      port: vitePort,
      strictPort: true,
      host: 'localhost',
      hmr: {
        host: 'localhost',
        port: vitePort,
      },
      proxy: {
        '/api': {
          target: getDevApiOrigin(),
          changeOrigin: true,
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      pgsqlAstParserPlugin(),
      notesSandboxPlugin(path.resolve(__dirname, 'lib/notes/wasm')),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
    optimizeDeps: {
      exclude: ['pgsql-ast-parser', 'pyodide', '@duckdb/duckdb-wasm'],
    },
  };
});
