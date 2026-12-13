import { isParquetDataset, noteArtifactVersionPath, type DatasetStorageSource } from '../lib/notes/datasetStorage';

export type ArtifactImport = DatasetStorageSource & {
  id: string;
  filename: string;
  createdAt: string;
  state: 'uploading' | 'queued' | 'processing' | 'ready' | 'failed' | 'cancelled';
  stage: string;
  size: number;
  receivedBytes: number;
  error?: string;
};

export const artifactImportFinished = ({ state }: ArtifactImport) =>
  state === 'ready' || state === 'failed' || state === 'cancelled';

export const artifactImportsPath = (noteId: string) => `/api/notes/${encodeURIComponent(noteId)}/artifact-imports`;

const requestError = (data: { error?: string; code?: string } | undefined, status: number) =>
  Object.assign(new Error(data?.error || 'The artifact service is unavailable.'), { code: data?.code, status });

export async function noteArtifactRequest<T = any>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store', credentials: 'same-origin' });
  const data = await response.json().catch(() => undefined);
  if (!response.ok || data === undefined) throw requestError(data, response.status);
  return data;
}

export const artifactPost = (data: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

export function initializeArtifactImport(path: string, body: object, idempotencyKey: string, signal?: AbortSignal) {
  return noteArtifactRequest<ArtifactImport>(path, { ...artifactPost({ ...body, idempotencyKey }), signal });
}

export function pollArtifactImport(path: string, id: string, signal?: AbortSignal) {
  return noteArtifactRequest<ArtifactImport>(`${path}/${id}`, { signal });
}

export function manageArtifactImport(path: string, id: string, action: 'retry' | 'cancel') {
  return noteArtifactRequest<ArtifactImport>(`${path}/${id}/${action}`, artifactPost({}));
}

export function transferArtifactFile(path: string, id: string, file: File, signal: AbortSignal, progress: (percent: number) => void) {
  return new Promise<ArtifactImport>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open('PUT', `${path}/${id}/content`);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.upload.onprogress = event => {
      if (event.lengthComputable) progress(Math.floor(100 * event.loaded / event.total));
    };
    request.onloadend = () => signal.removeEventListener('abort', abort);
    request.onload = () => {
      let data;
      try { data = JSON.parse(request.responseText); } catch { /* The proxy may return an HTML error. */ }
      if (request.status >= 200 && request.status < 300 && data) resolve(data);
      else reject(requestError(data, request.status));
    };
    request.onerror = () => reject(new Error('The transfer was interrupted. Retry with the same file.'));
    request.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    request.send(file);
  });
}

export function waitForArtifactPoll(signal: AbortSignal, delay = 1100) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

// Delimited input is materialized in memory before DuckDB builds its table.
export const MAX_DELIMITED_ANALYSIS_BYTES = 32 * 1024 ** 2;

export function assertStorageAnalysisSize(size: number, parquet: boolean) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Choose a dataset file with content.');
  if (!parquet && size > MAX_DELIMITED_ANALYSIS_BYTES) {
    throw Object.assign(new Error('In-browser analysis accepts CSV and TSV files up to 32 MiB.'), { code: 'analysis_size' });
  }
}

export async function fetchDatasetOriginal(noteId: string, source: DatasetStorageSource, filename: string, size: number, signal?: AbortSignal) {
  assertStorageAnalysisSize(size, isParquetDataset(filename));
  const response = await fetch(`${noteArtifactVersionPath(noteId, source)}/download`, {
    credentials: 'same-origin', cache: 'no-store', signal,
  });
  if (!response.ok || !response.body) throw new Error('The original could not be read from Storage. Try again or replace the dataset file.');
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  try {
    const length = response.headers.get('Content-Length');
    if (length !== null && Number(length) !== size) throw new Error('The original size differs from the saved dataset.');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > size) throw new Error('The original size differs from the saved dataset.');
      chunks.push(value as Uint8Array<ArrayBuffer>);
    }
    if (received !== size) throw new Error('The original download was incomplete. Try again.');
    return new File(chunks, filename);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
