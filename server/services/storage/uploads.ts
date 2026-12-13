import { createWriteStream } from 'node:fs';
import { mkdir, rename, unlink, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { query, getOne } from '../../db/pg';
import { modePasswordVersion } from '../../middleware/auth';
import { STORAGE_UPLOAD_TIMEOUT_MS, StorageError, uploadGrantMode } from './config';
import { validateFileHeader } from './fileTypes';
import * as repo from './repository';

export async function receiveUpload(
  uploadId: string,
  body: Readable,
  contentLength: number,
  expectedChecksum?: string,
) {
  const transfer = repo.id();
  const upload = await repo.locked(async () => {
    const row = await repo.getUpload(uploadId);
    if (row.state === 'ready' || ['queued', 'storing'].includes(row.state))
      return row;
    if (row.grant_version !== modePasswordVersion(uploadGrantMode(row.input)))
      throw new StorageError(
        'grant_expired',
        'The Storage password changed; create a new upload',
        401,
      );
    if (!['awaiting_bytes', 'failed', 'receiving'].includes(row.state))
      throw new StorageError(
        'upload_state',
        'Upload cannot receive bytes',
        409,
      );
    if (
      row.state === 'receiving' &&
      new Date(row.transfer_expires_at).getTime() > Date.now()
    )
      throw new StorageError(
        'upload_busy',
        'This upload is already receiving bytes',
        409,
        true,
      );
    if (contentLength !== Number(row.size))
      throw new StorageError(
        'size_mismatch',
        'The upload size does not match its reservation',
        400,
      );
    await repo.folderAvailable(
      (
        await getOne(
          'SELECT folder_id FROM storage_files WHERE id=$1 AND deleted_at IS NULL AND trashed_at IS NULL',
          [row.file_id],
        )
      )?.folder_id ?? null,
    );
    await query(
      "UPDATE storage_uploads SET state='receiving',transfer_token=$2,transfer_expires_at=NOW()+$3::int*INTERVAL '1 millisecond',received_bytes=0,error=NULL,updated_at=NOW() WHERE id=$1",
      [uploadId, transfer, STORAGE_UPLOAD_TIMEOUT_MS],
    );
    return row;
  });
  if (['ready', 'queued', 'storing'].includes(upload.state)) {
    body.resume();
    return repo.uploadDto(upload);
  }
  const part = `${upload.spool_path}.part-${transfer}`;
  let received = 0,
    header = Buffer.alloc(0);
  const hash = createHash('sha256');
  try {
    await mkdir(dirname(part), { recursive: true, mode: 0o700 });
    await pipeline(
      body,
      new Transform({
        transform(chunk, _enc, done) {
          received += chunk.length;
          if (header.length < 1024)
            header = Buffer.concat([
              header,
              chunk.subarray(0, 1024 - header.length),
            ]);
          hash.update(chunk);
          done(
            received > contentLength
              ? new StorageError(
                  'size_mismatch',
                  'Upload exceeds its reservation',
                  413,
                )
              : null,
            chunk,
          );
        },
      }),
      createWriteStream(part, { flags: 'wx', mode: 0o600 }),
    );
    if (received !== contentLength)
      throw new StorageError(
        'size_mismatch',
        'Upload ended before all bytes arrived',
        400,
      );
    const mime = validateFileHeader(upload.input.name, header);
    const sha = hash.digest('hex');
    if (expectedChecksum && sha !== expectedChecksum) throw new StorageError('integrity', 'Source checksum changed during transfer.', 409);
    await repo.locked(async () => {
      const current = await repo.getUpload(uploadId);
      if (
        current.transfer_token !== transfer ||
        current.state !== 'receiving' ||
        current.grant_version !== modePasswordVersion(uploadGrantMode(current.input))
      )
        throw new StorageError(
          'upload_cancelled',
          'Upload was cancelled or authorization changed',
          409,
        );
      const file = await getOne(
        'SELECT * FROM storage_files WHERE id=$1 AND deleted_at IS NULL AND trashed_at IS NULL',
        [current.file_id],
      );
      if (!file)
        throw new StorageError(
          'destination_unavailable',
          'Upload target is no longer available',
          409,
        );
      if (file.sha256 && file.sha256 !== sha)
        throw new StorageError(
          'content_changed',
          'Retry with the original file; the uploaded bytes have changed',
          409,
        );
      await repo.folderAvailable(file.folder_id);
      await rename(part, upload.spool_path);
      await query(
        "UPDATE storage_uploads SET state='queued',received_bytes=size,transfer_token=NULL,error=NULL,updated_at=NOW() WHERE id=$1",
        [uploadId],
      );
      await query('UPDATE storage_files SET sha256=$2,mime=$3 WHERE id=$1', [
        upload.file_id,
        sha,
        mime,
      ]);
      await query('UPDATE storage_objects SET sha256=$2 WHERE file_id=$1', [
        upload.file_id,
        sha,
      ]);
      await query(
        "INSERT INTO storage_jobs(id,kind,file_id,upload_id) VALUES($1,'upload',$2,$3) ON CONFLICT(kind,file_id) DO UPDATE SET state='queued',attempts=0,error=NULL,next_run_at=NOW()",
        [repo.id(), upload.file_id, uploadId],
      );
    });
    return repo.uploadDto(await repo.getUpload(uploadId));
  } catch (e) {
    await query(
      "UPDATE storage_uploads SET state='failed',transfer_token=NULL,error='Transfer failed; reselect the file or retry',updated_at=NOW() WHERE id=$1 AND transfer_token=$2 AND state='receiving'",
      [uploadId, transfer],
    );
    throw e;
  } finally {
    await unlink(part).catch(() => {});
  }
}
export async function retryUpload(uploadId: string) {
  return repo.locked(async () => {
    const row = await repo.getUpload(uploadId);
    if (row.grant_version !== modePasswordVersion(uploadGrantMode(row.input)))
      throw new StorageError(
        'grant_expired',
        'Storage authorization changed; initialize a new upload',
        401,
      );
    if (row.state !== 'failed') return repo.uploadDto(row);
    if (
      await stat(row.spool_path).then(
        (s) => s.size === Number(row.size),
        () => false,
      )
    ) {
      await query(
        "UPDATE storage_uploads SET state='queued',error=NULL,updated_at=NOW() WHERE id=$1",
        [uploadId],
      );
      await query(
        "UPDATE storage_jobs SET state='queued',attempts=0,error=NULL,next_run_at=NOW() WHERE upload_id=$1 AND kind='upload'",
        [uploadId],
      );
    } else
      await query(
        "UPDATE storage_uploads SET state='awaiting_bytes',error=NULL,updated_at=NOW() WHERE id=$1",
        [uploadId],
      );
    return repo.uploadDto(await repo.getUpload(uploadId));
  });
}
