import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createHash } from 'node:crypto';
import { storageReadProvider, StorageError } from './config';
import * as repo from './repository';
import { getOne, query } from '../../db/pg';

async function readableOriginal(file: any) {
  const object = await repo.original(file.id);
  return { object, provider: storageReadProvider(object.location) };
}

export async function withOriginal<T>(
  fileId: string,
  maxBytes: number,
  fn: (file: any, path: string) => Promise<T>,
  progress?: (bytes: number) => void,
  domains = ['storage'],
) {
  const file = await repo.getFile(fileId, false, domains);
  if (Number(file.size) > maxBytes)
    throw new StorageError(
      'consumer_limit',
      'This file exceeds the destination feature’s size limit',
      413,
    );
  const { object, provider } = await readableOriginal(file),
    directory = await mkdtemp(join(tmpdir(), 'storage-import-')),
    path = join(directory, 'original');
  let received = 0;
  const hash = createHash('sha256');
  try {
    await pipeline(
      await provider.openReadStream(object.object_key),
      new Transform({
        transform(chunk, _encoding, done) {
          received += chunk.length;
          hash.update(chunk);
          progress?.(received);
          done(
            received > maxBytes
              ? new StorageError(
                  'consumer_limit',
                  'File exceeds the destination size limit',
                  413,
                )
              : null,
            chunk,
          );
        },
      }),
      createWriteStream(path, { flags: 'wx', mode: 0o600 }),
    );
    if (received !== Number(file.size) || hash.digest('hex') !== file.sha256)
      throw new StorageError(
        'integrity',
        'Source file failed integrity verification',
      );
    return await fn(file, path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
export async function importToNote(
  fileId: string,
  noteId: string,
  actor: string,
) {
  if (!(await getOne('SELECT id FROM notes WHERE id=$1', [noteId])))
    throw repo.missing();
  const { MAX_NOTE_IMAGE_BYTES, storeNoteImage, noteImageResult } =
    await import('../noteImageAssets');
  return withOriginal(fileId, MAX_NOTE_IMAGE_BYTES, async (file, path) => {
    // Stable per-source/content identity makes retry safe and leaves an independently owned copy.
    const imageId = `image_${repo.digest(`${noteId}:${fileId}:${file.sha256}`).slice(0, 40)}`;
    const row = await storeNoteImage({
      id: imageId,
      noteId,
      bytes: await readFile(path),
      mimeType: file.mime,
      filename: file.name,
    });
    await repo.event(actor, 'import.note', fileId, null, { noteId, imageId });
    return noteImageResult(row);
  });
}
