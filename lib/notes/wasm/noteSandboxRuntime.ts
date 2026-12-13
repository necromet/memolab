import type { PythonCheckpoint } from './pythonCheckpoint';
import type {
  DatasetMetadata,
  DatasetSourceFormat,
  PythonExecutionResult,
  RuntimeStatus,
  SandboxEventPayload,
  SandboxHostMessage,
  SandboxReplyMessage,
  SandboxRpcAction,
  SqlExecutionResult,
  SqlParamValue,
  TableCatalogEntry,
} from './sandboxProtocol';

export interface SandboxRuntimeListeners {
  onDuckDbStatus?: (status: RuntimeStatus, detail?: string) => void;
  onPyodideStatus?: (status: RuntimeStatus, detail?: string) => void;
  onCatalogUpdated?: (tables: TableCatalogEntry[]) => void;
  onDuckDbSqlBridgeUsed?: () => void;
}

export class NoteSandboxRuntime {
  private disposed = false;
  private pythonGeneration = 0;
  private rejectFrame: ((error: Error) => void) | null = null;
  private iframe: HTMLIFrameElement | null = null;
  private nonce = '';
  private readyPromise: Promise<void> | null = null;
  private duckBootPromise: Promise<void> | null = null;
  private pyBootPromise: Promise<void> | null = null;
  private pending = new Map<string, { resolve: (val: any) => void; reject: (err: Error) => void }>();
  private messageHandler: ((event: MessageEvent) => void) | null = null;
  private listeners: SandboxRuntimeListeners = {};
  private sandboxUrl: string;
  private theme: 'light' | 'dark';

  constructor(options?: { sandboxUrl?: string; theme?: 'light' | 'dark' }) {
    this.sandboxUrl = options?.sandboxUrl || '/notes-sandbox.html';
    this.theme = options?.theme || 'dark';
  }

  setListeners(listeners: SandboxRuntimeListeners) {
    this.listeners = listeners;
  }

  setTheme(theme: 'light' | 'dark') {
    this.theme = theme;
  }

  private async ensureFrame(): Promise<void> {
    if (this.disposed) throw new Error('Sandbox runtime disposed');
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.nonce = `${crypto.randomUUID()}_${Date.now().toString(36)}`;
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.setAttribute('tabindex', '-1');
      iframe.title = 'Memo isolated compute sandbox';
      iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
      iframe.src = this.sandboxUrl;

      let settled = false;
      const cancel = (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.rejectFrame = null;
        reject(error);
      };
      const timeout = setTimeout(() => cancel(new Error('Timed out initializing WASM compute sandbox')), 15_000);
      this.rejectFrame = cancel;

      this.messageHandler = (event: MessageEvent) => {
        if (!this.iframe || event.source !== this.iframe.contentWindow) return;
        const data = event.data as any;
        if (!data || typeof data !== 'object' || data.channel !== 'memolab-notes-sandbox') return;

        if (data.kind === 'iframe_loaded') {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            this.rejectFrame = null;
            resolve();
          }
          return;
        }

        if (data.nonce !== this.nonce) return;
        const msg = data as SandboxReplyMessage;
        if (msg.kind === 'event') {
          this.handleEvent(msg.payload);
          return;
        }

        if (msg.kind === 'reply') {
          const req = this.pending.get(msg.id);
          if (!req) return;
          this.pending.delete(msg.id);
          if (msg.ok) req.resolve(msg.data);
          else req.reject(new Error(('error' in msg && msg.error) || 'Sandbox RPC failed'));
        }
      };

      window.addEventListener('message', this.messageHandler);
      this.iframe = iframe;
      document.body.appendChild(iframe);
    });

    return this.readyPromise;
  }

  private handleEvent(payload: SandboxEventPayload) {
    switch (payload.event) {
      case 'duckdb_status':
        this.listeners.onDuckDbStatus?.(payload.status, payload.detail);
        break;
      case 'pyodide_status':
        if (payload.status === 'error') this.pyBootPromise = null;
        this.listeners.onPyodideStatus?.(payload.status, payload.detail);
        break;
      case 'catalog_updated':
        this.listeners.onCatalogUpdated?.(payload.tables);
        break;
      case 'duckdb_sql_bridge_used':
        this.listeners.onDuckDbSqlBridgeUsed?.();
        break;
    }
  }

  private async rpc<T = any>(payload: SandboxRpcAction, transfer: Transferable[] = []): Promise<T> {
    await this.ensureFrame();
    if (!this.iframe?.contentWindow) throw new Error('Sandbox frame is unavailable');
    const id = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const msg: SandboxHostMessage = {
      channel: 'memolab-notes-sandbox',
      nonce: this.nonce,
      id,
      payload,
    };
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.iframe!.contentWindow!.postMessage(msg, '*', transfer);
    });
  }

  async ensureDuckDb(): Promise<void> {
    if (this.disposed) throw new Error('Sandbox runtime disposed');
    if (this.duckBootPromise) return this.duckBootPromise;
    this.duckBootPromise = (async () => {
      this.listeners.onDuckDbStatus?.('booting', 'Loading DuckDB-WASM…');
      try {
        const { loadSelfHostedDuckDbAssets } = await import('./noteSandboxAssets');
        const assets = await loadSelfHostedDuckDbAssets();
        await this.rpc(
          { type: 'boot_duckdb', assets },
          [assets.workerBytes, assets.wasmBytes],
        );
        this.listeners.onDuckDbStatus?.('ready');
      } catch (err: any) {
        this.duckBootPromise = null;
        this.listeners.onDuckDbStatus?.('error', err?.message || 'Could not start DuckDB-WASM');
        throw err;
      }
    })();
    return this.duckBootPromise;
  }

  private checkPythonGeneration(generation: number) {
    if (this.disposed || generation !== this.pythonGeneration) throw new Error('Python session reset');
  }

  async ensurePyodide(): Promise<void> {
    if (this.pyBootPromise) return this.pyBootPromise;
    const generation = this.pythonGeneration;
    this.pyBootPromise = (async () => {
      try {
        this.checkPythonGeneration(generation);
        await this.ensureDuckDb();
        this.checkPythonGeneration(generation);
        this.listeners.onPyodideStatus?.('booting', 'Loading Pyodide runtime…');
        const { loadSelfHostedPyodideAssets } = await import('./noteSandboxAssets');
        const assets = await loadSelfHostedPyodideAssets();
        this.checkPythonGeneration(generation);
        await this.rpc(
          { type: 'boot_pyodide', assets, theme: this.theme },
          [assets.asmJsBytes, assets.wasmBytes, assets.stdlibBytes],
        );
        this.checkPythonGeneration(generation);
        this.listeners.onPyodideStatus?.('ready');
      } catch (err) {
        if (generation === this.pythonGeneration) {
          this.pyBootPromise = null;
          this.listeners.onPyodideStatus?.('error', err instanceof Error ? err.message : 'Could not start Pyodide');
        }
        throw err;
      }
    })();
    return this.pyBootPromise;
  }

  async ingestDataset(options: {
    tableName: string;
    fileName: string;
    format: DatasetSourceFormat;
    bytes: Uint8Array;
    maxRows?: number;
    stageOnly?: boolean;
  }): Promise<{ metadata: DatasetMetadata; parquetBytes: Uint8Array; tables: TableCatalogEntry[] }> {
    await this.ensureDuckDb();
    const copy = options.bytes.slice().buffer;
    const res = await this.rpc<{ metadata: DatasetMetadata; parquetBytes: ArrayBuffer; tables: TableCatalogEntry[] }>(
      {
        type: 'ingest_dataset',
        tableName: options.tableName,
        fileName: options.fileName,
        format: options.format,
        bytes: copy,
        maxRows: options.maxRows,
        stageOnly: options.stageOnly,
      },
      [copy],
    );
    return {
      metadata: res.metadata,
      parquetBytes: new Uint8Array(res.parquetBytes),
      tables: res.tables,
    };
  }

  async registerParquet(tableName: string, parquetBytes: Uint8Array): Promise<{ tableName: string; tables: TableCatalogEntry[] }> {
    await this.ensureDuckDb();
    const copy = parquetBytes.slice().buffer;
    return this.rpc({ type: 'register_parquet', tableName, parquetBytes: copy }, [copy]);
  }

  async dropTable(tableName: string): Promise<{ tables: TableCatalogEntry[] }> {
    await this.ensureDuckDb();
    return this.rpc({ type: 'drop_table', tableName });
  }

  async exportParquet(tableName: string): Promise<Uint8Array> {
    await this.ensureDuckDb();
    const res = await this.rpc<{ parquetBytes: ArrayBuffer }>({ type: 'export_parquet', tableName });
    return new Uint8Array(res.parquetBytes);
  }

  async runSql(options: {
    sql: string;
    maxRows?: number;
    params?: Record<string, SqlParamValue>;
    registerAs?: string;
    includeArrow?: boolean;
  }): Promise<SqlExecutionResult> {
    await this.ensureDuckDb();
    return this.rpc<SqlExecutionResult>({
      type: 'run_sql',
      sql: options.sql,
      maxRows: options.maxRows,
      params: options.params,
      registerAs: options.registerAs,
      includeArrow: options.includeArrow,
    });
  }

  async runPython(code: string, checkpoint?: PythonCheckpoint): Promise<PythonExecutionResult> {
    const generation = this.pythonGeneration;
    await this.ensurePyodide();
    this.checkPythonGeneration(generation);
    return this.rpc<PythonExecutionResult>({
      type: 'run_python',
      code,
      theme: this.theme,
      checkpoint,
    });
  }

  async resetPython(interrupt: boolean): Promise<void> {
    this.pythonGeneration += 1;
    this.pyBootPromise = null;
    if (!this.iframe) return;
    await this.rpc({ type: interrupt ? 'interrupt_python' : 'restart_python' });
  }

  async listTables(): Promise<TableCatalogEntry[]> {
    if (!this.duckBootPromise) return [];
    const res = await this.rpc<{ tables: TableCatalogEntry[] }>({ type: 'list_tables' });
    return res.tables || [];
  }

  destroy() {
    this.disposed = true;
    this.listeners = {};
    this.rejectFrame?.(new Error('Sandbox runtime disposed'));
    if (this.messageHandler) {
      window.removeEventListener('message', this.messageHandler);
      this.messageHandler = null;
    }
    for (const [, req] of this.pending) {
      req.reject(new Error('Sandbox runtime disposed'));
    }
    this.pending.clear();
    if (this.iframe) {
      this.iframe.remove();
      this.iframe = null;
    }
    this.readyPromise = null;
    this.duckBootPromise = null;
    this.pyBootPromise = null;
  }
}
