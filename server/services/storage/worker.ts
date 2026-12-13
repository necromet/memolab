import { collectNoteArtifacts, processNoteArtifactJob } from '../noteArtifacts/jobs';
import { uploadGrantMode } from './config';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { unlink, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { query, getOne } from '../../db/pg';
import { modePasswordVersion } from '../../middleware/auth';
import { storageProvider, storageConfig, StorageError } from './config';
import { providerError } from '../object-storage';
import * as repo from './repository';

export async function claimStorageJob() {
  return (
    await query(
      `UPDATE storage_jobs SET state='running',lease_token=$1,lease_expires_at=NOW()+INTERVAL '120 seconds',attempts=attempts+1,updated_at=NOW()
    WHERE id=(SELECT id FROM storage_jobs WHERE (state='queued' OR (state='running' AND lease_expires_at<NOW())) AND next_run_at<=NOW() ORDER BY CASE kind WHEN 'delete' THEN 0 ELSE 1 END,created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
      [repo.id()],
    )
  ).rows[0];
}
async function lease(job: any) {
  if (
    !(await getOne(
      "SELECT id FROM storage_jobs WHERE id=$1 AND lease_token=$2 AND state='running' AND lease_expires_at>NOW()",
      [job.id, job.lease_token],
    ))
  )
    throw new StorageError('lease_lost', 'Job was reclaimed', 409);
}
async function hashObject(
  provider: ReturnType<typeof storageProvider>,
  key: string,
) {
  const stream = await provider.openReadStream(key),
    hash = createHash('sha256');
  let size = 0;
  for await (const chunk of stream) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { hash: hash.digest('hex'), size };
}
async function store(job: any) {
  const upload = await repo.getUpload(job.upload_id);
  if (upload.state === 'ready') return;
  const file = await getOne('SELECT * FROM storage_files WHERE id=$1', [
    job.file_id,
  ]);
  if (
    upload.grant_version !== modePasswordVersion(uploadGrantMode(upload.input)) ||
    upload.state === 'cancel_requested' ||
    file.deleted_at ||
    file.trashed_at
  ) {
    await repo.locked(() => repo.queueDelete(job.file_id));
    throw new StorageError('cancelled', 'Upload was cancelled', 409);
  }
  const object = await getOne(
    "SELECT * FROM storage_objects WHERE file_id=$1 AND kind='original'",
    [job.file_id],
  );
  // Verify the write at its origin; public URLs may be cached or unavailable.
  const provider = storageProvider(object.location, { authenticatedReads: true });
  await query(
    "UPDATE storage_uploads SET state='storing',updated_at=NOW() WHERE id=$1 AND state IN('queued','storing','failed')",
    [upload.id],
  );
  await query(
    "UPDATE storage_jobs SET stage='storing',progress=20 WHERE id=$1 AND lease_token=$2",
    [job.id, job.lease_token],
  );
  // The same immutable key is safe to overwrite on retry. A full read verifies ambiguous prior writes.
  await provider.put(
    object.object_key,
    createReadStream(upload.spool_path),
    Number(upload.size),
  );
  const result = await hashObject(provider, object.object_key);
  if (result.size !== Number(upload.size) || result.hash !== file.sha256)
    throw new StorageError(
      'integrity',
      'Stored file failed integrity verification',
    );
  await repo.locked(async () => {
    await lease(job);
    const current = await repo.getUpload(upload.id);
    const target = await getOne('SELECT * FROM storage_files WHERE id=$1', [
      job.file_id,
    ]);
    if (
      current.state === 'cancel_requested' ||
      current.grant_version !== modePasswordVersion(uploadGrantMode(current.input)) ||
      target.deleted_at ||
      target.trashed_at
    ) {
      await repo.queueDelete(job.file_id);
      return;
    }
    await repo.folderAvailable(target.folder_id);
    const changed = (
      await query(
        "UPDATE storage_objects SET state='stored',accounted=TRUE WHERE id=$1 AND accounted=FALSE RETURNING size",
        [object.id],
      )
    ).rows[0];
    if (changed)
      await query(
        "UPDATE storage_workspaces SET used_bytes=used_bytes+$1,reserved_bytes=reserved_bytes-$2 WHERE id='default'",
        [Number(changed.size), Number(current.reservation)],
      );
    await query(
      "UPDATE storage_uploads SET state='ready',reservation=0,error=NULL,updated_at=NOW() WHERE id=$1",
      [upload.id],
    );
    await query(
      "UPDATE storage_files SET state='ready',updated_at=NOW() WHERE id=$1",
      [job.file_id],
    );
    if (target.owner_domain === 'notes') {
      await query("INSERT INTO storage_jobs(id,kind,file_id,upload_id) VALUES($1,'note-preview',$2,$3) ON CONFLICT(kind,file_id) DO NOTHING", [repo.id(), job.file_id, upload.id]);
    } else if (
      target.mime.startsWith('image/') &&
      target.mime !== 'image/svg+xml' &&
      Number(target.size) <= 20 * 1024 ** 2
    )
      await query(
        "INSERT INTO storage_jobs(id,kind,file_id) VALUES($1,'thumbnail',$2) ON CONFLICT(kind,file_id) DO NOTHING",
        [repo.id(), job.file_id],
      );
    await repo.event(upload.actor, 'upload.ready', job.file_id);
  });
  await unlink(upload.spool_path).catch(() => {});
}
async function thumbnail(job: any) {
  const file = await repo.getFile(job.file_id),
    original = await repo.original(job.file_id);
  const sharp = (await import('sharp')).default;
  const transform = sharp({
    limitInputPixels: 40000000,
    animated: false,
    failOn: 'error',
  })
    .resize(384, 384, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 70 });
  const output: Buffer[] = [];
  let length = 0;
  await pipeline(
    await storageProvider(original.location, { authenticatedReads: true }).openReadStream(
      original.object_key,
    ),
    transform,
    async function (source) {
      for await (const chunk of source) {
        length += chunk.length;
        if (length > 512 * 1024)
          throw new StorageError(
            'preview_limit',
            'Thumbnail exceeds its budget',
          );
        output.push(Buffer.from(chunk));
      }
    },
  );
  const bytes = Buffer.concat(output);
  const object = await repo.locked(async () => {
    await lease(job);
    await repo.getFile(file.id);
    const existing = await getOne(
      "SELECT * FROM storage_objects WHERE file_id=$1 AND kind='thumbnail'",
      [file.id],
    );
    if (existing) return existing;
    const usage = await repo.usage();
    if (usage.usedBytes + usage.reservedBytes + bytes.length > usage.quotaBytes)
      throw new StorageError('quota', 'Insufficient space for thumbnail', 409);
    const objectId = repo.id();
    await query(
      "UPDATE storage_workspaces SET reserved_bytes=reserved_bytes+$1 WHERE id='default'",
      [bytes.length],
    );
    return (
      await query(
        "INSERT INTO storage_objects(id,workspace_id,file_id,kind,location,object_key,size,sha256,state,reservation) VALUES($1,'default',$2,'thumbnail',$3,$4,$5,$6,'pending',$5) RETURNING *",
        [
          objectId,
          file.id,
          JSON.stringify(original.location),
          `workspaces/default/objects/${objectId}`,
          bytes.length,
          createHash('sha256').update(bytes).digest('hex'),
        ],
      )
    ).rows[0];
  });
  if (object.state === 'stored') return;
  if (Number(object.size) !== bytes.length)
    throw new StorageError(
      'integrity',
      'Thumbnail output changed; cleanup and regenerate',
    );
  const provider = storageProvider(object.location, { authenticatedReads: true });
  await provider.put(object.object_key, Readable.from(bytes), bytes.length);
  const verified = await hashObject(provider, object.object_key);
  if (verified.hash !== object.sha256)
    throw new StorageError('integrity', 'Thumbnail verification failed');
  await repo.locked(async () => {
    await lease(job);
    const current = await getOne('SELECT * FROM storage_files WHERE id=$1', [
      file.id,
    ]);
    if (current.deleted_at) {
      await repo.queueDelete(file.id);
      return;
    }
    const updated = (
      await query(
        "UPDATE storage_objects SET state='stored',accounted=TRUE,reservation=0 WHERE id=$1 AND accounted=FALSE RETURNING *",
        [object.id],
      )
    ).rows[0];
    if (updated)
      await query(
        "UPDATE storage_workspaces SET used_bytes=used_bytes+$1,reserved_bytes=reserved_bytes-$2 WHERE id='default'",
        [bytes.length, Number(object.reservation)],
      );
  });
}
async function remove(job: any) {
  if (
    await getOne(
      "SELECT id FROM storage_jobs WHERE file_id=$1 AND kind IN('upload','thumbnail','note-preview','note-copy') AND state='running' AND lease_expires_at>NOW()",
      [job.file_id],
    )
  )
    throw new StorageError(
      'busy',
      'Waiting for active file processing to finish',
      503,
      true,
    );
  const objects = (
    await query(
      "SELECT * FROM storage_objects WHERE file_id=$1 AND state<>'deleted'",
      [job.file_id],
    )
  ).rows;
  for (const object of objects) {
    await lease(job);
    await storageProvider(object.location).delete(object.object_key);
  }
  await repo.locked(async () => {
    await lease(job);
    const freed = (
      await query(
        "UPDATE storage_objects SET state='deleted',accounted=FALSE WHERE file_id=$1 AND accounted=TRUE RETURNING size",
        [job.file_id],
      )
    ).rows.reduce((n, r) => n + Number(r.size), 0);
    await query("UPDATE storage_objects SET state='deleted' WHERE file_id=$1", [
      job.file_id,
    ]);
    const uploads = (
      await query('SELECT * FROM storage_uploads WHERE file_id=$1 FOR UPDATE', [
        job.file_id,
      ])
    ).rows;
    const reservation =
      uploads.reduce((n, r) => n + Number(r.reservation), 0) +
      objects.reduce((n, r) => n + Number(r.reservation), 0);
    await query('UPDATE storage_objects SET reservation=0 WHERE file_id=$1', [
      job.file_id,
    ]);
    await query(
      "UPDATE storage_workspaces SET used_bytes=used_bytes-$1,reserved_bytes=reserved_bytes-$2 WHERE id='default'",
      [freed, reservation],
    );
    await query(
      "UPDATE storage_uploads SET state=CASE WHEN state='ready' THEN 'ready' ELSE 'cancelled' END,reservation=0,transfer_token=NULL,updated_at=NOW() WHERE file_id=$1",
      [job.file_id],
    );
    await query("UPDATE storage_files SET state='deleted' WHERE id=$1", [
      job.file_id,
    ]);
    await query('DELETE FROM storage_project_files WHERE file_id=$1', [
      job.file_id,
    ]);
    await query('DELETE FROM storage_share_links WHERE file_id=$1', [
      job.file_id,
    ]);
    for (const upload of uploads)
      await unlink(upload.spool_path).catch(() => {});
  });
}
export async function processStorageJob(job: any) {
  const heartbeat = setInterval(() => {
    void query(
      "UPDATE storage_jobs SET lease_expires_at=NOW()+INTERVAL '120 seconds' WHERE id=$1 AND lease_token=$2 AND state='running'",
      [job.id, job.lease_token],
    ).catch(() => {});
  }, 30000);
  heartbeat.unref();
  try {
    await lease(job);
    if (job.kind === 'upload') await store(job);
    else if (job.kind === 'thumbnail') await thumbnail(job);
    else if (job.kind === 'note-copy' || job.kind === 'note-preview') await processNoteArtifactJob(job, () => lease(job));
    else await remove(job);
    await query(
      "UPDATE storage_jobs SET state='ready',stage='complete',progress=100,error=NULL,lease_token=NULL,updated_at=NOW() WHERE id=$1 AND lease_token=$2",
      [job.id, job.lease_token],
    );
  } catch (e: any) {
    if (e.code === 'lease_lost') return;
    const failure = providerError(e);
    const cancelled = e.code === 'cancelled';
    const retry = !cancelled && (job.kind === 'delete' || (failure.retryable && job.attempts < 5));
    const message = cancelled
      ? 'Upload cancelled'
      : job.kind === 'delete'
        ? 'Cleanup will retry; storage is unavailable'
        : failure.code === 'storage_denied'
          ? 'Storage access denied. Check bucket write permissions and server credentials, then retry.'
          : failure.message;
    console.error(`[storage] ${job.kind} job failed: ${failure.code}`);
    await query(
      "UPDATE storage_jobs SET state=$3,error=$4,lease_token=NULL,next_run_at=NOW()+($5*INTERVAL '1 second'),updated_at=NOW() WHERE id=$1 AND lease_token=$2",
      [
        job.id,
        job.lease_token,
        cancelled ? 'cancelled' : retry ? 'queued' : 'failed',
        message,
        Math.min(300, 2 ** Math.min(job.attempts, 8)),
      ],
    );
    if (job.kind.startsWith('note-') && (cancelled || !retry)) {
      await repo.locked(async () => {
        if (cancelled) await query("UPDATE storage_uploads SET state='cancel_requested' WHERE id=$1", [job.upload_id]);
        // Retry attempts reserve new bytes after the failed attempt is cleaned.
        await repo.queueDelete(job.file_id);
      });
    }
    if (job.kind === 'upload') {
      await query(
        "UPDATE storage_uploads SET state=$2,error=$3,updated_at=NOW() WHERE id=$1 AND state IN('queued','storing','failed')",
        [
          job.upload_id,
          cancelled ? 'cancel_requested' : retry ? 'queued' : 'failed',
          message,
        ],
      );
      if (cancelled || job.file_id && !retry && (await repo.getUpload(job.upload_id)).input?.ownerDomain === 'notes') await repo.locked(() => repo.queueDelete(job.file_id));
    }
  } finally {
    clearInterval(heartbeat);
  }
}
export async function maintainStorage() {
  await collectNoteArtifacts();
  await repo.locked(async () => {
    const stale = (
      await query(
        "SELECT * FROM storage_uploads WHERE state NOT IN('ready','cancelled','expired') AND (expires_at<NOW() OR grant_version<>CASE input->>'ownerDomain' WHEN 'agent' THEN $2 WHEN 'notes' THEN $3 WHEN 'database' THEN $4 ELSE $1 END)",
        [modePasswordVersion('storage') || 'disabled', modePasswordVersion('agent-builder') || 'disabled', modePasswordVersion('notes') || 'disabled', modePasswordVersion('database') || 'disabled'],
      )
    ).rows;
    for (const upload of stale) {
      await query(
        "UPDATE storage_uploads SET state='cancel_requested',transfer_token=NULL WHERE id=$1",
        [upload.id],
      );
      await repo.queueDelete(upload.file_id);
    }
    await query(
      "UPDATE storage_uploads SET state='failed',transfer_token=NULL,error='Transfer interrupted; reselect the file',updated_at=NOW() WHERE state='receiving' AND transfer_expires_at<NOW()",
    );
  });
  if (process.env.STORAGE_RETENTION_ENABLED === 'true') {
    const days = storageConfig().retentionDays;
    const targets = [
      ...(
        await query(
          "SELECT id,'folder' AS kind FROM storage_folders WHERE deleted_at IS NULL AND trashed_at<NOW()-($1*INTERVAL '1 day') LIMIT 100",
          [days],
        )
      ).rows,
      ...(
        await query(
          "SELECT id,'file' AS kind FROM storage_files WHERE deleted_at IS NULL AND trashed_at<NOW()-($1*INTERVAL '1 day') LIMIT 100",
          [days],
        )
      ).rows,
    ];
    if (targets.length)
      await repo.operate(
        { action: 'delete', targets, idempotencyKey: repo.id() },
        'retention',
      );
  }
  // Folder tombstones remain as parent/reference history; remove active collection/share references.
  await query(
    'DELETE FROM storage_project_folders WHERE folder_id IN(SELECT id FROM storage_folders WHERE deleted_at IS NOT NULL)',
  );
  await query(
    'DELETE FROM storage_share_links WHERE folder_id IN(SELECT id FROM storage_folders WHERE deleted_at IS NOT NULL)',
  );
  const spool = storageConfig().spool;
  for (const name of (await readdir(spool).catch(() => [])) as string[]) {
    if (!/^[\w-]{36}\.part-[\w-]{36}$/.test(name)) continue;
    const path = join(spool, name),
      s = await stat(path).catch(() => null);
    if (
      s &&
      s.mtimeMs < Date.now() - 3600000 &&
      !(await getOne(
        "SELECT id FROM storage_uploads WHERE id=$1 AND state='receiving' AND transfer_expires_at>NOW()",
        [name.slice(0, 36)],
      ))
    )
      await unlink(path).catch(() => {});
  }
}
export async function runStorageWorker(signal: AbortSignal) {
  const workerId = repo.id();
  let maintenance = 0;
  const heartbeat = setInterval(() => {
    void query(
      'INSERT INTO storage_workers(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET heartbeat_at=NOW()',
      [workerId],
    ).catch(() => {});
  }, 15000);
  heartbeat.unref();
  try {
    while (!signal.aborted) {
      await query(
        'INSERT INTO storage_workers(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET heartbeat_at=NOW()',
        [workerId],
      );
      if (Date.now() - maintenance > 60000) {
        await maintainStorage();
        maintenance = Date.now();
      }
      const jobs = [];
      for (let n = 0; n < storageConfig().concurrency; n++) {
        const job = await claimStorageJob();
        if (job) jobs.push(job);
      }
      if (jobs.length) await Promise.all(jobs.map(processStorageJob));
      else
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, 1000);
          signal.addEventListener('abort', done, { once: true });
        });
    }
  } finally {
    clearInterval(heartbeat);
    await query('DELETE FROM storage_workers WHERE id=$1', [workerId]);
  }
}
