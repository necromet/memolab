export interface DatasetStorageSource {
  artifactId: string;
  versionId: string;
}

export type ExternalDatasetFormat = 'csv' | 'tsv' | 'parquet';

export interface ExternalDatasetSource {
  url: string;
  format: ExternalDatasetFormat;
}

export const DEFAULT_EXTERNAL_DATASET_MAX_BYTES = 32 * 1024 * 1024;

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function isDatasetStorageSource(value: unknown): value is DatasetStorageSource {
  if (!value || typeof value !== 'object') return false;
  const { artifactId, versionId } = value as Partial<DatasetStorageSource>;
  return typeof artifactId === 'string' && uuid.test(artifactId) &&
    typeof versionId === 'string' && uuid.test(versionId);
}

export function isExternalDatasetFormat(value: unknown): value is ExternalDatasetFormat {
  return value === 'csv' || value === 'tsv' || value === 'parquet';
}

export function inferExternalDatasetFormat(rawUrl: string): ExternalDatasetFormat | null {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    if (/\.(parquet|pq)$/.test(pathname)) return 'parquet';
    if (/\.tsv$/.test(pathname)) return 'tsv';
    if (/\.csv$/.test(pathname)) return 'csv';
    return null;
  } catch {
    return null;
  }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '0.0.0.0' || host === '::1') return true;
  if (/\.(?:localhost|local|internal|home|lan|arpa)$/.test(host)) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some(p => p > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (host.includes(':')) {
    // Reject IPv6 loopback, link-local, unique-local, or unspecified literals.
    if (/^(?:0*:)*0*(?::1|:0)?$/.test(host) || /^(?:fc|fd|fe[89ab])/i.test(host)) return true;
  }
  return !host.includes('.');
}

export function validateExternalDatasetUrl(
  rawUrl: string,
  options: { format?: ExternalDatasetFormat | null; allowedHosts?: string[] | null } = {},
): ExternalDatasetSource {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\\]/.test(trimmed)) {
    throw new Error('Enter a valid HTTPS dataset URL.');
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS dataset URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('External dataset URLs must use HTTPS without embedded credentials.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isPrivateOrLocalHostname(host)) {
    throw new Error('External dataset URLs must point to a public hostname.');
  }
  if (options.allowedHosts && options.allowedHosts.length > 0) {
    const allowed = options.allowedHosts.some(pattern => {
      const normalized = pattern.toLowerCase();
      return host === normalized || (normalized.startsWith('*.') && host.endsWith(normalized.slice(1)));
    });
    if (!allowed) {
      throw new Error(`Host "${host}" is not in this instance's allowed external dataset hosts.`);
    }
  }
  const format = options.format ?? inferExternalDatasetFormat(url.href);
  if (!isExternalDatasetFormat(format)) {
    throw new Error('Select CSV, TSV, or Parquet format for this dataset URL.');
  }
  return { url: url.href, format };
}

export function isExternalDatasetSource(value: unknown): value is ExternalDatasetSource {
  if (!value || typeof value !== 'object') return false;
  const { url, format } = value as Partial<ExternalDatasetSource>;
  if (typeof url !== 'string' || !isExternalDatasetFormat(format)) return false;
  try {
    validateExternalDatasetUrl(url, { format });
    return true;
  } catch {
    return false;
  }
}

export function filenameFromExternalUrl(rawUrl: string, format: ExternalDatasetFormat): string {
  try {
    const segment = decodeURIComponent(new URL(rawUrl).pathname.split('/').filter(Boolean).at(-1) || '');
    const cleaned = segment.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._-]+/, '');
    if (cleaned) {
      const lower = cleaned.toLowerCase();
      if (lower.endsWith(`.${format}`) || (format === 'parquet' && lower.endsWith('.pq'))) return cleaned;
      return `${cleaned}.${format}`;
    }
  } catch {
    // Fall back to default filename
  }
  return `dataset.${format}`;
}

export async function fetchExternalDatasetFile(
  source: ExternalDatasetSource,
  maxBytes = DEFAULT_EXTERNAL_DATASET_MAX_BYTES,
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void,
): Promise<File> {
  let response: Response;
  try {
    response = await fetch(source.url, {
      signal,
      credentials: 'omit',
      redirect: 'follow',
      cache: 'no-store',
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    throw new Error(
      'Could not fetch the external URL. Make sure it is publicly reachable over HTTPS and sends CORS headers (for example GitHub Raw, Hugging Face, jsDelivr, or a public R2/S3 bucket).',
    );
  }
  if (!response.ok) {
    throw new Error(`Remote host returned HTTP ${response.status} while downloading the dataset.`);
  }
  const declaredLength = Number(response.headers.get('Content-Length') || 0);
  if (declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Remote dataset exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB browser analysis limit.`);
  }
  const reader = response.body?.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          if (received > maxBytes) {
            throw new Error(`Remote dataset exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB browser analysis limit.`);
          }
          chunks.push(value);
          if (declaredLength > 0) {
            onProgress?.(Math.min(100, Math.round((received / declaredLength) * 100)));
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      throw new Error(`Remote dataset exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB browser analysis limit.`);
    }
    received = buffer.byteLength;
    chunks.push(buffer);
  }
  if (received === 0) {
    throw new Error('The remote dataset URL returned an empty file.');
  }
  const filename = filenameFromExternalUrl(source.url, source.format);
  const mime = source.format === 'parquet'
    ? PARQUET_STORAGE_MIME
    : source.format === 'tsv'
      ? 'text/tab-separated-values'
      : 'text/csv';
  return new File(chunks, filename, { type: mime });
}

export const datasetSourceCacheVersion = ({ versionId }: DatasetStorageSource) => `storage-${versionId.toLowerCase()}`;
export const externalDatasetCacheVersion = ({ url, format }: ExternalDatasetSource) => `external-${format}-${url}`;

export const isDelimitedDataset = (filename: string) => /\.(csv|tsv)$/i.test(filename);
export const isDelimitedStorageMime = (mime: string) => mime === 'text/csv' || mime === 'text/tab-separated-values';
export const isParquetDataset = (filename: string) => /\.(parquet|pq)$/i.test(filename);
export const PARQUET_STORAGE_MIME = 'application/vnd.apache.parquet';

export const isStorageAnalysisDataset = (filename: string) => isDelimitedDataset(filename) || isParquetDataset(filename);

export const noteArtifactVersionPath = (noteId: string, { artifactId, versionId }: DatasetStorageSource) =>
  `/api/notes/${encodeURIComponent(noteId)}/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(versionId)}`;
