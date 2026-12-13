import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, realpath, rename, stat, unlink, lstat } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isIP } from 'node:net';
import type { S3ClientConfig } from '@aws-sdk/client-s3';

export type ByteRange = { start: number; end: number };
export interface ObjectStorage {
  put(key: string, source: Readable, size: number): Promise<void>;
  openReadStream(key: string, range?: ByteRange): Promise<Readable>;
  stat(key: string): Promise<{ size: number }>;
  delete(key: string): Promise<void>;
}
export class ObjectStorageError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 503,
    public retryable = false,
  ) {
    super(message);
  }
}
export function validateObjectKey(key: string) {
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(key))
    throw new ObjectStorageError('storage_key', 'Invalid artifact key', 400);
  return key;
}
export function normalizeR2PublicUrl(value: unknown): string {
  const invalid = () => new ObjectStorageError(
    'configuration',
    'R2 public URL must be an HTTPS public bucket origin without a path, port, credentials or query',
  );
  if (typeof value !== 'string' || !/^https:\/\/[a-z\d.-]+\/?$/i.test(value.trim()))
    throw invalid();
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw invalid(); }
  if (
    isIP(url.hostname) || !url.hostname.includes('.') ||
    url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local') ||
    url.hostname.endsWith('.r2.cloudflarestorage.com') ||
    !url.hostname.split('.').every(part => /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(part))
  ) throw invalid();
  return url.origin;
}
export function providerError(e: any): ObjectStorageError {
  if (e instanceof ObjectStorageError) return e;
  const status = e?.$metadata?.httpStatusCode,
    name = e?.code || e?.name;
  if (name === 'NoSuchBucket')
    return new ObjectStorageError(
      'storage_bucket',
      'Storage bucket is unavailable',
    );
  if (status === 404 || ['NoSuchKey', 'NotFound', 'ENOENT'].includes(name))
    return new ObjectStorageError('storage_missing', 'File is missing', 404);
  if (
    [401, 403].includes(status) ||
    [
      'AccessDenied',
      'InvalidAccessKeyId',
      'SignatureDoesNotMatch',
      'CredentialsProviderError',
      'ExpiredToken',
    ].includes(name)
  )
    return new ObjectStorageError(
      'storage_denied',
      'Storage access denied; check server credentials',
    );
  return new ObjectStorageError(
    'storage_unavailable',
    'Storage is temporarily unavailable',
    503,
    true,
  );
}
export class LocalObjectStorage implements ObjectStorage {
  constructor(protected root: string) {}
  protected async path(key: string, create = false) {
    const parts = validateObjectKey(key).split('/');
    if (create) await mkdir(this.root, { recursive: true, mode: 0o700 });
    const root = await realpath(this.root);
    let parent = root;
    for (const part of parts.slice(0, -1)) {
      parent = resolve(parent, part);
      if (create)
        await mkdir(parent, { mode: 0o700 }).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
      if ((await lstat(parent)).isSymbolicLink())
        throw new ObjectStorageError(
          'storage_key',
          'Invalid artifact path',
          400,
        );
      const actual = await realpath(parent);
      if (!actual.startsWith(root + sep))
        throw new ObjectStorageError(
          'storage_key',
          'Invalid artifact path',
          400,
        );
    }
    const path = resolve(parent, parts.at(-1)!);
    try {
      if ((await lstat(path)).isSymbolicLink())
        throw new ObjectStorageError(
          'storage_key',
          'Invalid artifact path',
          400,
        );
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e;
    }
    return path;
  }
  async put(key: string, source: Readable, size?: number) {
    const path = await this.path(key, true),
      temp = `${path}-${randomUUID()}`;
    let received = 0;
    try {
      await pipeline(
        source,
        new Transform({
          transform(chunk, _enc, done) {
            received += chunk.length;
            done(
              size !== undefined && received > size
                ? new ObjectStorageError(
                    'storage_size',
                    'Content length mismatch',
                    400,
                  )
                : null,
              chunk,
            );
          },
        }),
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
      );
      if (size !== undefined && received !== size)
        throw new ObjectStorageError(
          'storage_size',
          'Content length mismatch',
          400,
        );
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
  async openReadStream(key: string, range?: ByteRange) {
    return createReadStream(await this.path(key), range);
  }
  async stat(key: string) {
    return { size: (await stat(await this.path(key))).size };
  }
  async delete(key: string) {
    try {
      await unlink(await this.path(key));
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}
export class S3ObjectStorage implements ObjectStorage {
  protected client: any;
  constructor(
    protected bucket: string,
    protected prefix: string,
    protected options: S3ClientConfig,
    protected mapError: (e: any) => Error = providerError,
    protected publicUrl?: string,
  ) {
    if (publicUrl) this.publicUrl = normalizeR2PublicUrl(publicUrl);
  }
  protected async publicRead(key: string, method: 'HEAD' | 'GET', range?: ByteRange) {
    try {
      const response = await fetch(`${this.publicUrl}/${this.key(key)}`, {
        method,
        headers: {
          'Accept-Encoding': 'identity',
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw { $metadata: { httpStatusCode: response.status } };
      }
      if (range && (
        response.status !== 206 ||
        !new RegExp(`^bytes ${range.start}-${range.end}/[0-9]+$`).test(response.headers.get('content-range') || '')
      )) {
        await response.body?.cancel();
        throw new ObjectStorageError('storage_range', 'Storage returned an invalid byte range');
      }
      return response;
    } catch (error) {
      throw this.mapError((error as any)?.cause || error);
    }
  }
  protected async send(
    command: string,
    input: object,
    abortSignal?: AbortSignal,
  ) {
    const sdk = await import('@aws-sdk/client-s3');
    this.client ||= new sdk.S3Client(this.options);
    try {
      return await this.client.send(
        new (sdk as any)[command]({ Bucket: this.bucket, ...input }),
        { abortSignal },
      );
    } catch (e) {
      throw this.mapError(e);
    }
  }
  protected key(key: string) {
    return `${this.prefix}/${validateObjectKey(key)}`;
  }
  async put(key: string, source: Readable, size: number) {
    if (!Number.isSafeInteger(size) || size < 0)
      throw new ObjectStorageError(
        'storage_size',
        'Original upload requires a valid content length',
        400,
      );
    const controller = new AbortController();
    let sourceError: unknown;
    const interrupted = (e: Error) => {
      sourceError = e;
      controller.abort();
    };
    source.once('error', interrupted);
    try {
      if (source.errored) throw source.errored;
      await this.send(
        'PutObjectCommand',
        { Key: this.key(key), Body: source, ContentLength: size },
        controller.signal,
      );
    } catch (e) {
      throw this.mapError(sourceError || e);
    } finally {
      source.destroy();
      source.off('error', interrupted);
    }
  }
  async openReadStream(key: string, range?: ByteRange) {
    if (this.publicUrl) {
      const response = await this.publicRead(key, 'GET', range);
      if (!response.body)
        throw this.mapError(new ObjectStorageError('storage_unavailable', 'Storage returned an empty response', 503, true));
      const mapError = this.mapError;
      return Readable.from((async function* () {
        try {
          for await (const chunk of Readable.fromWeb(response.body as any)) yield chunk;
        } catch (error) { throw mapError(error); }
      })(), { objectMode: false });
    }
    const result = await this.send('GetObjectCommand', {
      Key: this.key(key),
      ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
    });
    const mapError = this.mapError;
    return Readable.from(
      (async function* () {
        try {
          for await (const chunk of result.Body) yield chunk;
        } catch (e) {
          throw mapError(e);
        }
      })(),
      { objectMode: false },
    );
  }
  async stat(key: string) {
    if (this.publicUrl) {
      const response = await this.publicRead(key, 'HEAD');
      const length = response.headers.get('content-length');
      await response.body?.cancel();
      if (length === null || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))
        throw this.mapError(new ObjectStorageError('storage_size', 'Storage returned an invalid content length'));
      return { size: Number(length) };
    }
    const result = await this.send('HeadObjectCommand', { Key: this.key(key) });
    if (!Number.isSafeInteger(result.ContentLength) || result.ContentLength < 0)
      throw new ObjectStorageError(
        'storage_size',
        'Storage returned an invalid content length',
      );
    return { size: result.ContentLength };
  }
  async delete(key: string) {
    try {
      await this.send('DeleteObjectCommand', { Key: this.key(key) });
    } catch (e: any) {
      if (e.code !== 'storage_missing') throw e;
    }
  }
}
