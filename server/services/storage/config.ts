import { resolve } from 'node:path';
import { appRoot } from '../../lib/environment';
import {
  LocalObjectStorage,
  S3ObjectStorage,
  ObjectStorageError,
  normalizeR2PublicUrl,
} from '../object-storage';

export const StorageError = ObjectStorageError;
export const DEFAULT_STORAGE_MAX_UPLOAD_BYTES = 1024 ** 3;
export const STORAGE_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;
export type Location =
  | { backend: 'local'; root: string }
  | {
      backend: 's3' | 'r2';
      bucket: string;
      prefix: string;
      region: string;
      endpoint?: string;
      publicUrl?: string;
      schemaVersion: 1;
    };
export function storageConfig() {
  const integer = (
    name: string,
    fallback: number,
    max = Number.MAX_SAFE_INTEGER,
  ) => {
    const n = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1 || n > max)
      throw new StorageError('configuration', `Invalid ${name}`);
    return n;
  };
  const nonNegativeInteger = (
    name: string,
    fallback: number,
    max = Number.MAX_SAFE_INTEGER,
  ) => {
    const raw = process.env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 0 || n > max)
      throw new StorageError('configuration', `Invalid ${name}`);
    return n;
  };
  return {
    enabled: process.env.STORAGE_ENABLED === 'true',
    maxUploadBytes: integer('STORAGE_MAX_UPLOAD_BYTES', DEFAULT_STORAGE_MAX_UPLOAD_BYTES),
    quota: integer('STORAGE_MAX_BYTES', 5 * 1024 ** 3),
    userQuotaBytes: nonNegativeInteger('STORAGE_USER_QUOTA_BYTES', 50 * 1024 ** 2),
    userMaxUploadBytes: nonNegativeInteger('STORAGE_USER_MAX_UPLOAD_BYTES', 10 * 1024 ** 2),
    retentionDays: integer('STORAGE_TRASH_RETENTION_DAYS', 30, 3650),
    concurrency: integer('STORAGE_WORKER_CONCURRENCY', 2, 8),
    spool: resolve(
      appRoot,
      process.env.STORAGE_SPOOL_PATH || 'data/storage/spool',
    ),
  };
}
export function normalizeLocation(v: any): Location {
  if (
    v?.backend === 'local' &&
    typeof v.root === 'string' &&
    v.root.startsWith('/')
  )
    return { backend: 'local', root: v.root };
  if (
    !['s3', 'r2'].includes(v?.backend) ||
    v.schemaVersion !== 1 ||
    !/^[a-zA-Z0-9._-]{1,255}$/.test(v.bucket || '') ||
    !/^[\w-]+(?:\/[\w-]+)*$/.test(v.prefix || '') ||
    !/^[\w-]+$/.test(v.region || '')
  )
    throw new StorageError('configuration', 'Invalid Storage location');
  if (
    v.backend === 'r2' &&
    (v.region !== 'auto' ||
      !/^https:\/\/[a-f0-9]{32}(?:\.(?:eu|us|fedramp))?\.r2\.cloudflarestorage\.com$/.test(
        v.endpoint || '',
      ))
  )
    throw new StorageError(
      'configuration',
      'Configure a valid Storage R2 S3 endpoint',
    );
  return {
    schemaVersion: 1,
    backend: v.backend,
    bucket: v.bucket,
    prefix: v.prefix,
    region: v.region,
    ...(v.backend === 'r2' ? { endpoint: v.endpoint } : {}),
    ...(v.backend === 'r2' && v.publicUrl ? { publicUrl: normalizeR2PublicUrl(v.publicUrl) } : {}),
  };
}
export function defaultLocation(): Location {
  const backend = process.env.STORAGE_BACKEND || 'local';
  if (backend === 'local')
    return normalizeLocation({
      backend,
      root: resolve(
        appRoot,
        process.env.STORAGE_LOCAL_PATH || 'data/storage/objects',
      ),
    });
  const kind = backend.toUpperCase();
  return normalizeLocation({
    schemaVersion: 1,
    backend,
    bucket: process.env[`STORAGE_${kind}_BUCKET`],
    prefix: process.env[`STORAGE_${kind}_PREFIX`] || 'storage',
    region: backend === 'r2' ? 'auto' : process.env.STORAGE_S3_REGION,
    publicUrl: backend === 'r2' ? process.env.STORAGE_R2_PUBLIC_URL : undefined,
    endpoint: (
      process.env.STORAGE_R2_ENDPOINT ||
      `https://${process.env.STORAGE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    )
      .trim()
      .replace(/\/$/, '')
      .toLowerCase(),
  });
}
export function uploadGrantMode(input: { ownerDomain?: string }) {
  if (input?.ownerDomain === 'notes') return 'notes';
  if (input?.ownerDomain === 'agent') return 'agent-builder';
  if (input?.ownerDomain === 'database') return 'database';
  return 'storage';
}

export function storageProvider(
  recorded: Location = defaultLocation(),
  { authenticatedReads = false }: { authenticatedReads?: boolean } = {},
) {
  const location = normalizeLocation(recorded);
  if (location.backend === 'local')
    return new LocalObjectStorage(location.root);
  const accessKeyId = process.env.STORAGE_R2_ACCESS_KEY_ID,
    secretAccessKey = process.env.STORAGE_R2_SECRET_ACCESS_KEY;
  const credentials = () => {
    if (!accessKeyId?.trim() || !secretAccessKey?.trim())
      throw new StorageError(
        'configuration',
        'Configure STORAGE_R2_ACCESS_KEY_ID and STORAGE_R2_SECRET_ACCESS_KEY for uploads and deletion',
      );
    return { accessKeyId, secretAccessKey };
  };
  return new S3ObjectStorage(location.bucket, location.prefix, {
    region: location.region,
    maxAttempts: 3,
    ...(location.backend === 'r2'
      ? {
          endpoint: location.endpoint,
          credentials: location.publicUrl ? async () => credentials() : credentials(),
          forcePathStyle: true,
          requestChecksumCalculation: 'WHEN_REQUIRED',
          responseChecksumValidation: 'WHEN_REQUIRED',
        }
      : {}),
  }, undefined, location.backend === 'r2' && !authenticatedReads ? location.publicUrl : undefined);
}

export function storageReadProvider(recorded: Location) {
  // App previews should read directly from R2 when server credentials exist.
  // Read-only public configurations can still serve without API credentials.
  return storageProvider(recorded, {
    authenticatedReads: !!process.env.STORAGE_R2_ACCESS_KEY_ID?.trim() &&
      !!process.env.STORAGE_R2_SECRET_ACCESS_KEY?.trim(),
  });
}
