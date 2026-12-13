export const PYODIDE_CDN_PACKAGE_BASE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';

const ASSET_BASE = '/notes-sandbox-assets/';

async function supportsWasmExceptions(): Promise<boolean> {
  try {
    return WebAssembly.validate(
      new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 8, 1, 6, 0, 6, 64, 25, 11, 11]),
    );
  } catch {
    return false;
  }
}

async function fetchArrayBuffer(url: string, label: string): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load ${label} (${resp.status})`);
  return resp.arrayBuffer();
}

export async function loadSelfHostedDuckDbAssets() {
  const useEh = await supportsWasmExceptions();
  const workerUrl = `${ASSET_BASE}${useEh ? 'duckdb-browser-eh.worker.js' : 'duckdb-browser-mvp.worker.js'}`;
  const wasmUrl = `${ASSET_BASE}${useEh ? 'duckdb-eh.wasm' : 'duckdb-mvp.wasm'}`;
  const [workerBytes, wasmBytes] = await Promise.all([
    fetchArrayBuffer(workerUrl, 'DuckDB worker'),
    fetchArrayBuffer(wasmUrl, 'DuckDB WebAssembly binary'),
  ]);
  return { workerBytes, wasmBytes };
}

export async function loadSelfHostedPyodideAssets() {
  const [asmJsBytes, wasmBytes, stdlibBytes, lockJsonText] = await Promise.all([
    fetchArrayBuffer(`${ASSET_BASE}pyodide.asm.js`, 'Pyodide runtime script'),
    fetchArrayBuffer(`${ASSET_BASE}pyodide.asm.wasm`, 'Pyodide WebAssembly binary'),
    fetchArrayBuffer(`${ASSET_BASE}python_stdlib.zip`, 'Python stdlib archive'),
    fetch(`${ASSET_BASE}pyodide-lock.json`).then((r) => {
      if (!r.ok) throw new Error(`Failed to load Pyodide package lock (${r.status})`);
      return r.text();
    }),
  ]);
  return {
    asmJsBytes,
    wasmBytes,
    stdlibBytes,
    lockJsonText,
    packageBaseUrl: PYODIDE_CDN_PACKAGE_BASE_URL,
  };
}
