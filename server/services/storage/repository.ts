import { randomUUID, createHash, randomBytes } from 'node:crypto';
import { uploadGrantMode, type Location } from './config';
import { join } from 'node:path';
import { query, getOne, transaction } from '../../db/pg';
import { defaultLocation, storageConfig, StorageError } from './config';
import { fileMime } from './fileTypes';
import { modePasswordVersion } from '../../middleware/auth';
import {
  storageName,
  type StorageTarget,
} from '../../../lib/storage/contracts';

export const id = () => randomUUID();
export const digest = (s: string) =>
  createHash('sha256').update(s).digest('hex');
export const fileDto = (r: any) => ({
  id: r.id,
  name: r.name,
  mime: r.mime,
  size: Number(r.size),
  folderId: r.folder_id,
  revision: r.revision,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  trashedAt: r.trashed_at,
  ownerDomain: r.owner_domain || 'storage',
  ownerId: r.owner_id || undefined,
  ownerVersionId: r.owner_version_id || undefined,
  contentUrl: `/api/storage/files/${r.id}/content`,
  ...(r.has_thumbnail
    ? { thumbnailUrl: `/api/storage/files/${r.id}/thumbnail` }
    : {}),
});
export const folderDto = (r: any) => ({
  id: r.id,
  name: r.name,
  parentId: r.parent_id,
  color: r.color,
  revision: r.revision,
  trashedAt: r.trashed_at,
});
export const projectDto = (r: any) => ({
  id: r.id,
  name: r.owner_domain === 'notes' ? r.name.replace(/^MemoLab — /, 'Memo — ') : r.name,
  description: r.description,
  color: r.color,
  revision: r.revision,
  ownerDomain: r.owner_domain || undefined,
  ownerId: r.owner_id || undefined,
});
export const uploadDto = (r: any) => ({
  id: r.id,
  state: r.state,
  fileId: r.state === 'ready' ? r.file_id : null,
  error: r.error,
  receivedBytes: Number(r.received_bytes),
  size: Number(r.size),
});
export const missing = () =>
  new StorageError('not_found', 'Item not found', 404);
export async function locked<T>(fn: () => Promise<T>): Promise<T> {
  return transaction(async () => {
    await query(
      "SELECT id FROM storage_workspaces WHERE id='default' FOR UPDATE",
    );
    return fn();
  });
}
export async function folderAvailable(folderId: string | null) {
  if (folderId === null) return;
  const row = await getOne(
    'SELECT id FROM storage_folders WHERE id=$1 AND workspace_id=$2 AND trashed_at IS NULL AND deleted_at IS NULL',
    [folderId, 'default'],
  );
  if (!row)
    throw new StorageError(
      'destination_unavailable',
      'Choose an active destination folder',
      409,
    );
}
export async function uniqueName(
  kind: 'file' | 'folder',
  name: string,
  parent: string | null,
  exclude?: string,
) {
  name = storageName.parse(name.normalize('NFC'));
  const table = kind === 'file' ? 'storage_files' : 'storage_folders',
    column = kind === 'file' ? 'folder_id' : 'parent_id';
  const dot = kind === 'file' ? name.lastIndexOf('.') : -1,
    base = dot > 0 ? name.slice(0, dot) : name,
    ext = dot > 0 ? name.slice(dot) : '';
  const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');
  const minPrefixLen = Math.max(0, Math.min(base.length, 200 - ext.length - 8));
  const pattern = `${escapeLike(base.slice(0, minPrefixLen).toLowerCase())}%${escapeLike(ext.toLowerCase())}`;
  const existingRows = (
    await query(
      `SELECT LOWER(name) AS lower_name FROM ${table} WHERE workspace_id='default' AND ${column} IS NOT DISTINCT FROM $1 AND id<>$2 AND trashed_at IS NULL AND deleted_at IS NULL AND LOWER(name) LIKE $3 ESCAPE '\\'`,
      [parent, exclude || '', pattern],
    )
  ).rows;
  const existing = new Set(existingRows.map(r => r.lower_name as string));
  for (let n = 0; n < 10000; n++) {
    const suffix = n ? ` (${n + 1})` : '';
    const candidate =
      base.slice(0, 200 - ext.length - suffix.length) + suffix + ext;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
  throw new StorageError('name_conflict', 'Choose another name', 409);
}
export async function event(
  actor: string,
  action: string,
  target: string | null,
  operationId: string | null = null,
  details: any = {},
) {
  await query(
    'INSERT INTO storage_events(actor,action,target_id,operation_id,details) VALUES($1,$2,$3,$4,$5)',
    [actor, action, target, operationId, JSON.stringify(details)],
  );
}
export async function usage() {
  const r = await getOne(
      "SELECT w.*, (SELECT COUNT(*)::int FROM storage_files WHERE state='ready' AND deleted_at IS NULL AND owner_domain='storage') AS file_count, (SELECT COALESCE(SUM(o.size),0) FROM storage_objects o JOIN storage_files f ON f.id=o.file_id WHERE f.owner_domain='notes' AND o.accounted) AS note_artifact_bytes FROM storage_workspaces w WHERE id='default'",
  );
  return {
    usedBytes: Number(r.used_bytes),
    reservedBytes: Number(r.reserved_bytes),
    quotaBytes: Number(r.quota_bytes),
    fileCount: r.file_count,
    noteArtifactBytes: Number(r.note_artifact_bytes || 0),
  };
}

export async function userUsage(userId: string) {
  const r = await getOne<{ used_bytes: string; reserved_bytes: string }>(
    `SELECT
      (SELECT COALESCE(SUM(o.size), 0)::text
       FROM storage_objects o JOIN storage_files f ON f.id = o.file_id
       WHERE f.uploaded_by_user_id = $1 AND f.deleted_at IS NULL AND o.state = 'stored') AS used_bytes,
      (SELECT COALESCE(SUM(u.reservation), 0)::text
       FROM storage_uploads u JOIN storage_files f ON f.id = u.file_id
       WHERE f.uploaded_by_user_id = $1 AND u.reservation > 0) AS reserved_bytes`,
    [userId],
  );
  return {
    usedBytes: Number(r?.used_bytes || 0),
    reservedBytes: Number(r?.reserved_bytes || 0),
  };
}
export async function files(
  options: {
    folderId?: string | null;
    search?: string;
    offset?: number;
    limit?: number;
    trash?: boolean;
    projectId?: string;
    sort?: string;
    all?: boolean;
    domains?: string[];
  } = {},
) {
  const limit = Math.min(options.limit || 50, 100),
    offset = options.offset || 0;
  const r = await query(
    `SELECT f.*,EXISTS(SELECT 1 FROM storage_objects o WHERE o.file_id=f.id AND o.kind='thumbnail' AND o.state='stored') AS has_thumbnail FROM storage_files f WHERE f.workspace_id='default' AND f.deleted_at IS NULL AND f.state='ready'
    AND f.owner_domain=ANY($7::text[]) AND ${options.trash ? 'f.trashed_at IS NOT NULL' : 'f.trashed_at IS NULL'}
    AND ($1::text IS NULL OR f.name ILIKE $1) AND ($2::boolean OR f.folder_id IS NOT DISTINCT FROM $3)
    AND ($4::text IS NULL OR f.id IN(SELECT file_id FROM storage_project_files WHERE project_id=$4) OR f.folder_id IN(
      WITH RECURSIVE tree AS(SELECT folder_id AS id FROM storage_project_folders WHERE project_id=$4 UNION SELECT s.id FROM storage_folders s JOIN tree t ON s.parent_id=t.id WHERE s.trashed_at IS NULL AND s.deleted_at IS NULL) SELECT id FROM tree))
    ORDER BY ${options.sort === 'name' ? 'LOWER(f.name) ASC' : options.sort === 'size' ? 'f.size DESC' : 'f.updated_at DESC'},f.id LIMIT $5 OFFSET $6`,
    [
      options.search ? `%${options.search.replace(/[\\%_]/g, '\\$&')}%` : null,
      !!(options.trash || options.search || options.projectId || options.all),
      options.folderId || null,
      options.projectId || null,
      limit + 1,
      offset,
      options.domains || ['storage'],
    ],
  );
  return {
    files: r.rows.slice(0, limit).map(fileDto),
    nextOffset: r.rows.length > limit ? offset + limit : null,
  };
}
export async function getFile(fileId: string, includeTrash = false, domains = ['storage']) {
  const row = await getOne(
    `SELECT *,EXISTS(SELECT 1 FROM storage_objects o WHERE o.file_id=storage_files.id AND o.kind='thumbnail' AND o.state='stored') AS has_thumbnail FROM storage_files WHERE id=$1 AND workspace_id='default' AND state='ready' AND deleted_at IS NULL AND owner_domain=ANY($2::text[]) ${includeTrash ? '' : 'AND trashed_at IS NULL'}`,
    [fileId, domains],
  );
  if (!row) throw missing();
  return row;
}
export async function original(fileId: string) {
  const row = await getOne(
    "SELECT * FROM storage_objects WHERE file_id=$1 AND kind='original' AND state='stored'",
    [fileId],
  );
  if (!row) throw missing();
  return row;
}
export async function folders(trash = false) {
  const r = await query(
    `SELECT * FROM storage_folders WHERE workspace_id='default' AND deleted_at IS NULL AND trashed_at IS ${trash ? 'NOT ' : ''}NULL ORDER BY LOWER(name),id LIMIT 1001`,
  );
  return {
    folders: r.rows.slice(0, 1000).map(folderDto),
    truncated: r.rows.length > 1000,
  };
}
export async function saveFolder(input: any, actor: string, folderId?: string) {
  return locked(async () => {
    const current = folderId
      ? await getOne(
          "SELECT * FROM storage_folders WHERE id=$1 AND workspace_id='default' AND deleted_at IS NULL AND trashed_at IS NULL",
          [folderId],
        )
      : undefined;
    if (folderId && !current) throw missing();
    if (current && current.revision !== input.revision)
      throw new StorageError(
        'conflict',
        'Folder changed; refresh and retry',
        409,
      );
    const parent =
      input.parentId === undefined
        ? current?.parent_id || null
        : input.parentId;
    await folderAvailable(parent);
    if (parent) {
      const ancestry = await query(
        'WITH RECURSIVE a AS(SELECT id,parent_id,1 AS depth FROM storage_folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id,a.depth+1 FROM storage_folders f JOIN a ON a.parent_id=f.id WHERE a.depth<65) SELECT * FROM a',
        [parent],
      );
      if (
        ancestry.rows.length >= 64 ||
        ancestry.rows.some((r) => r.id === folderId)
      )
        throw new StorageError(
          'folder_cycle',
          'A folder cannot be moved into itself or its descendants; maximum depth is 64',
          409,
        );
    }
    const name = await uniqueName(
      'folder',
      input.name || current?.name,
      parent,
      folderId,
    );
    const row = current
      ? (
          await query(
            'UPDATE storage_folders SET name=$2,parent_id=$3,color=$4,revision=revision+1,updated_at=NOW() WHERE id=$1 RETURNING *',
            [folderId, name, parent, input.color || current.color],
          )
        ).rows[0]
      : (
          await query(
            "INSERT INTO storage_folders(id,workspace_id,name,parent_id,color) VALUES($1,'default',$2,$3,$4) RETURNING *",
            [id(), name, parent, input.color || '#818cf8'],
          )
        ).rows[0];
    await event(actor, current ? 'folder.update' : 'folder.create', row.id);
    return folderDto(row);
  });
}
export async function updateFile(fileId: string, input: any, actor: string) {
  return locked(async () => {
    const current = await getFile(fileId);
    if (current.revision !== input.revision)
      throw new StorageError(
        'conflict',
        'File changed; refresh and retry',
        409,
      );
    const parent =
      input.folderId === undefined ? current.folder_id : input.folderId;
    await folderAvailable(parent);
    const name = await uniqueName(
      'file',
      input.name || current.name,
      parent,
      fileId,
    );
    const row = (
      await query(
        'UPDATE storage_files SET name=$2,folder_id=$3,revision=revision+1,updated_at=NOW() WHERE id=$1 RETURNING *',
        [fileId, name, parent],
      )
    ).rows[0];
    await event(actor, 'file.update', fileId);
    return fileDto(row);
  });
}
export async function initializeUpload(input: any, actor: string, recordedLocation?: Location) {
  const config = storageConfig();
  const enforceUserQuota = Boolean(input.enforceUserQuota && input.uploadedByUserId);
  if (enforceUserQuota) {
    if (config.userQuotaBytes === 0 || config.userMaxUploadBytes === 0) {
      throw new StorageError(
        'storage_member_disabled',
        'Server file uploads are disabled for member accounts. Use an external HTTPS dataset URL instead.',
        403,
      );
    }
    if (input.size > config.userMaxUploadBytes) {
      throw new StorageError(
        'file_too_large',
        `File exceeds the ${(config.userMaxUploadBytes / 1024 ** 2).toLocaleString()} MiB member upload limit`,
        413,
      );
    }
  }
  if (input.size > config.maxUploadBytes)
    throw new StorageError(
      'file_too_large',
      'File exceeds the upload limit',
      413,
    );
  const mime = fileMime(input.name),
    location = recordedLocation ?? defaultLocation();
  // Validate selected credentials before reserving space, without any provider request.
  const { storageProvider } = await import('./config');
  storageProvider(location);
  return locked(async () => {
    const previous = await getOne(
      "SELECT * FROM storage_uploads WHERE workspace_id='default' AND idempotency_key=$1",
      [input.idempotencyKey],
    );
    if (previous) {
      if (
        ['name', 'size', 'folderId', 'mime'].some(
          (k) => previous.input[k] !== input[k],
        )
      )
        throw new StorageError(
          'idempotency_conflict',
          'Upload identity was already used for another file',
          409,
        );
      return uploadDto(previous);
    }
    await folderAvailable(input.folderId);
    const workspace = await getOne(
      "SELECT * FROM storage_workspaces WHERE id='default'",
    );
    if (
      Number(workspace.used_bytes) +
        Number(workspace.reserved_bytes) +
        input.size >
      Number(workspace.quota_bytes)
    )
      throw new StorageError('quota', 'Storage quota exceeded', 409);
    if (enforceUserQuota) {
      const personal = await userUsage(String(input.uploadedByUserId));
      if (personal.usedBytes + personal.reservedBytes + input.size > config.userQuotaBytes) {
        throw new StorageError(
          'user_quota',
          `Personal storage quota (${(config.userQuotaBytes / 1024 ** 2).toLocaleString()} MiB) exceeded. Delete unused memo files or link an external HTTPS dataset URL.`,
          409,
        );
      }
    }
    const active = await getOne(
      "SELECT COUNT(*)::int AS n FROM storage_uploads WHERE state NOT IN('ready','cancelled','expired')",
    );
    if (active.n >= 1000)
      throw new StorageError('queue_full', 'The upload queue is full', 429);
    const uploadId = id(),
      fileId = id(),
      objectId = id(),
      name = await uniqueName('file', input.name, input.folderId);
    await query(
      "INSERT INTO storage_files(id,workspace_id,folder_id,name,original_name,mime,size,state,owner_domain,owner_id,uploaded_by_user_id) VALUES($1,'default',$2,$3,$4,$5,$6,'storing',$7,$8,$9)",
      [fileId, input.folderId, name, input.name, mime, input.size, input.ownerDomain || 'storage', input.ownerId || null, input.uploadedByUserId || null],
    );
    await query(
      "INSERT INTO storage_objects(id,workspace_id,file_id,kind,location,object_key,size,state) VALUES($1,'default',$2,'original',$3,$4,$5,'pending')",
      [
        objectId,
        fileId,
        JSON.stringify(location),
        `workspaces/default/objects/${objectId}`,
        input.size,
      ],
    );
    const upload = (
      await query(
        "INSERT INTO storage_uploads(id,workspace_id,file_id,idempotency_key,input,size,reservation,spool_path,state,actor,grant_version) VALUES($1,'default',$2,$3,$4,$5,$5,$6,'awaiting_bytes',$7,$8) RETURNING *",
        [
          uploadId,
          fileId,
          input.idempotencyKey,
          JSON.stringify(input),
          input.size,
          join(config.spool, uploadId),
          actor,
          modePasswordVersion(uploadGrantMode(input)),
        ],
      )
    ).rows[0];
    await query(
      "UPDATE storage_workspaces SET reserved_bytes=reserved_bytes+$1 WHERE id='default'",
      [input.size],
    );
    await event(actor, 'upload.initialize', fileId);
    return uploadDto(upload);
  });
}
export async function getUpload(uploadId: string) {
  const r = await getOne(
    "SELECT * FROM storage_uploads WHERE id=$1 AND workspace_id='default'",
    [uploadId],
  );
  if (!r) throw missing();
  return r;
}
export async function requestUploadCancel(uploadId: string, actor: string) {
  return locked(async () => {
    const r = await getUpload(uploadId);
    if (['ready', 'cancelled', 'expired'].includes(r.state))
      return uploadDto(r);
    const updated = (
      await query(
        "UPDATE storage_uploads SET state='cancel_requested',transfer_token=NULL,updated_at=NOW() WHERE id=$1 RETURNING *",
        [uploadId],
      )
    ).rows[0];
    await queueDelete(r.file_id);
    await event(actor, 'upload.cancel', r.file_id);
    return uploadDto(updated);
  });
}
export async function queueDelete(fileId: string) {
  await query(
    "UPDATE storage_files SET state='deleting',deleted_at=COALESCE(deleted_at,NOW()),revision=revision+1 WHERE id=$1 AND state<>'deleted'",
    [fileId],
  );
  await query(
    'UPDATE storage_share_links SET revoked_at=COALESCE(revoked_at,NOW()) WHERE file_id=$1',
    [fileId],
  );
  await query(
    "INSERT INTO storage_jobs(id,kind,file_id) VALUES($1,'delete',$2) ON CONFLICT(kind,file_id) DO UPDATE SET state=CASE WHEN storage_jobs.state='running' THEN 'running' ELSE 'queued' END,next_run_at=NOW()",
    [id(), fileId],
  );
}
async function subtree(folderId: string) {
  return (
    await query(
      "WITH RECURSIVE t AS(SELECT id FROM storage_folders WHERE id=$1 AND workspace_id='default' UNION ALL SELECT f.id FROM storage_folders f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL) SELECT id FROM t",
      [folderId],
    )
  ).rows.map((r) => r.id);
}
export async function operate(input: any, actor: string) {
  return locked(async () => {
    const operationId = `operation_${input.idempotencyKey}`;
    const prev = await getOne(
      'SELECT details FROM storage_events WHERE operation_id=$1',
      [operationId],
    );
    if (prev) {
      const fingerprint = (v: any) =>
        JSON.stringify({
          action: v.action,
          destination:
            v.destinationId === undefined ? 'original' : v.destinationId,
          targets: v.targets
            .map((t: StorageTarget) => `${t.kind}:${t.id}`)
            .sort(),
        });
      if (fingerprint(prev.details.request) !== fingerprint(input))
        throw new StorageError(
          'idempotency_conflict',
          'Operation identity already used',
          409,
        );
      return prev.details.result;
    }
    if (input.destinationId !== undefined)
      await folderAvailable(input.destinationId);
    const results: any[] = [],
      handled = new Set<string>();
    // Normalize overlapping selections before any mutation, including restore operations.
    const selectedFolders = input.targets
      .filter((t: StorageTarget) => t.kind === 'folder')
      .map((t: StorageTarget) => t.id);
    const normalized: StorageTarget[] = [];
    for (const target of input.targets as StorageTarget[]) {
      const parent =
        target.kind === 'folder'
          ? (
              await getOne(
                'SELECT parent_id AS parent FROM storage_folders WHERE id=$1',
                [target.id],
              )
            )?.parent
          : (
              await getOne(
                'SELECT folder_id AS parent FROM storage_files WHERE id=$1',
                [target.id],
              )
            )?.parent;
      const ancestor = parent
        ? await getOne(
            'WITH RECURSIVE a AS(SELECT id,parent_id FROM storage_folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id FROM storage_folders f JOIN a ON a.parent_id=f.id) SELECT id FROM a WHERE id=ANY($2::text[]) LIMIT 1',
            [parent, selectedFolders],
          )
        : null;
      if (!ancestor) normalized.push(target);
    }
    for (const target of normalized.sort((a, b) =>
      a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1,
    )) {
      if (handled.has(`${target.kind}:${target.id}`)) continue;
      const table =
        target.kind === 'file' ? 'storage_files' : 'storage_folders';
      const row = await getOne(
        `SELECT * FROM ${table} WHERE id=$1 AND workspace_id='default' AND deleted_at IS NULL`,
        [target.id],
      );
      if (!row) {
        results.push({ ...target, status: 'failed', error: 'Item not found' });
        continue;
      }
      if (target.kind === 'file' && row.owner_domain !== 'storage') {
        results.push({ ...target, status: 'failed', error: 'Manage this original in its owning feature' });
        continue;
      }
      if (input.action === 'delete' && !row.trashed_at) {
        results.push({
          ...target,
          status: 'failed',
          error: 'Move this item to trash first',
        });
        continue;
      }
      const tree = target.kind === 'folder' ? await subtree(target.id) : [];
      const fileIds =
        target.kind === 'file'
          ? [target.id]
          : (
              await query(
                "SELECT id FROM storage_files WHERE folder_id=ANY($1::text[]) AND deleted_at IS NULL AND owner_domain='storage'",
                [tree],
              )
            ).rows.map((r) => r.id);
      if (input.action === 'trash') {
        await query(
          'UPDATE storage_files SET trashed_at=NOW(),trash_operation=$2,trashed_by=$3,revision=revision+1 WHERE id=ANY($1::text[]) AND trashed_at IS NULL',
          [fileIds, operationId, actor],
        );
        await query(
          'UPDATE storage_folders SET trashed_at=NOW(),trash_operation=$2,trashed_by=$3,revision=revision+1 WHERE id=ANY($1::text[]) AND trashed_at IS NULL',
          [tree, operationId, actor],
        );
      } else if (input.action === 'restore') {
        if (!row.trashed_at) {
          results.push({ ...target, status: 'ready' });
          continue;
        }
        let parent =
          input.destinationId === undefined
            ? target.kind === 'file'
              ? row.folder_id
              : row.parent_id
            : input.destinationId;
        if (
          parent &&
          !(await getOne(
            'SELECT id FROM storage_folders WHERE id=$1 AND trashed_at IS NULL AND deleted_at IS NULL',
            [parent],
          ))
        )
          parent = null;
        if (tree.includes(parent))
          throw new StorageError(
            'folder_cycle',
            'Choose a destination outside the restored subtree',
            409,
          );
        const name = await uniqueName(target.kind, row.name, parent, row.id);
        await query(
          `UPDATE ${table} SET ${target.kind === 'file' ? 'folder_id' : 'parent_id'}=$2,name=$3 WHERE id=$1`,
          [row.id, parent, name],
        );
        // Restore only rows trashed by this operation; retain independently trashed descendants.
        const restoreFolders =
          target.kind === 'folder'
            ? (
                await query(
                  'SELECT * FROM storage_folders WHERE id=ANY($1::text[]) AND trash_operation=$2 AND deleted_at IS NULL ORDER BY created_at,id',
                  [tree, row.trash_operation],
                )
              ).rows
            : [];
        for (const f of restoreFolders) {
          const restoredName =
            f.id === row.id
              ? name
              : await uniqueName('folder', f.name, f.parent_id, f.id);
          await query(
            'UPDATE storage_folders SET name=$2,trashed_at=NULL,trash_operation=NULL,revision=revision+1 WHERE id=$1',
            [f.id, restoredName],
          );
        }
        const restoreFiles = (
          await query(
            'SELECT * FROM storage_files WHERE id=ANY($1::text[]) AND trash_operation=$2 AND deleted_at IS NULL',
            [fileIds, row.trash_operation],
          )
        ).rows;
        for (const f of restoreFiles) {
          const restoredName = await uniqueName(
            'file',
            f.name,
            target.kind === 'file' ? parent : f.folder_id,
            f.id,
          );
          await query(
            'UPDATE storage_files SET name=$2,trashed_at=NULL,trash_operation=NULL,revision=revision+1 WHERE id=$1',
            [f.id, restoredName],
          );
        }
      } else {
        for (const fileId of fileIds) {
          await query(
            "UPDATE storage_uploads SET state='cancel_requested',transfer_token=NULL WHERE file_id=$1 AND state<>'ready'",
            [fileId],
          );
          await queueDelete(fileId);
        }
        await query(
          'UPDATE storage_folders SET deleted_at=NOW(),revision=revision+1 WHERE id=ANY($1::text[])',
          [tree],
        );
      }
      if (input.action !== 'restore')
        await query(
          'UPDATE storage_share_links SET revoked_at=COALESCE(revoked_at,NOW()) WHERE file_id=ANY($1::text[]) OR folder_id=ANY($2::text[])',
          [fileIds, tree],
        );
      fileIds.forEach((v) => handled.add(`file:${v}`));
      tree.forEach((v) => handled.add(`folder:${v}`));
      results.push({ ...target, status: 'ready' });
    }
    const result = {
      id: operationId,
      results,
      succeeded: results.filter((r) => r.status === 'ready').length,
      failed: results.filter((r) => r.status === 'failed').length,
    };
    for (const r of results)
      await query(
        'INSERT INTO storage_job_items(operation_id,kind,target_id,status,error) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
        [operationId, r.kind, r.id, r.status, r.error || null],
      );
    await event(actor, input.action, null, operationId, {
      request: input,
      result,
    });
    return result;
  });
}
export async function projects(domains = ['storage']) {
  return (
    await query(
      "SELECT * FROM storage_projects WHERE workspace_id='default' AND (owner_domain IS NULL OR owner_domain=ANY($1::text[])) ORDER BY LOWER(name),id LIMIT 500", [domains],
    )
  ).rows.map(projectDto);
}
export async function project(projectId: string) {
  const r = await getOne(
    "SELECT * FROM storage_projects WHERE id=$1 AND workspace_id='default'",
    [projectId],
  );
  if (!r) throw missing();
  return r;
}
export async function saveProject(
  input: any,
  actor: string,
  projectId?: string,
) {
  return locked(async () => {
    const old = projectId ? await project(projectId) : null;
    if (old && old.revision !== input.revision)
      throw new StorageError(
        'conflict',
        'Project changed; refresh and retry',
        409,
      );
    const r = old
      ? (
          await query(
            'UPDATE storage_projects SET name=$2,description=$3,color=$4,revision=revision+1,updated_at=NOW() WHERE id=$1 RETURNING *',
            [
              projectId,
              input.name || old.name,
              input.description ?? old.description,
              input.color || old.color,
            ],
          )
        ).rows[0]
      : (
          await query(
            "INSERT INTO storage_projects(id,workspace_id,name,description,color) VALUES($1,'default',$2,$3,$4) RETURNING *",
            [
              id(),
              input.name,
              input.description || '',
              input.color || '#818cf8',
            ],
          )
        ).rows[0];
    await event(actor, old ? 'project.update' : 'project.create', r.id);
    return projectDto(r);
  });
}
export async function projectItems(projectId: string, domains = ['storage'], skipProjectCheck = false) {
  const [, filesResult, foldersResult] = await Promise.all([
    skipProjectCheck ? Promise.resolve() : project(projectId),
    query(
      'SELECT file_id AS id FROM storage_project_files p JOIN storage_files f ON f.id=p.file_id WHERE project_id=$1 AND f.owner_domain=ANY($2::text[])',
      [projectId, domains],
    ),
    query(
      'SELECT folder_id AS id FROM storage_project_folders WHERE project_id=$1',
      [projectId],
    ),
  ]);
  return {
    files: filesResult.rows,
    folders: foldersResult.rows,
  };
}
export async function changeProjectItems(
  projectId: string,
  targets: StorageTarget[],
  remove: boolean,
  domains = ['storage'],
  skipProjectCheck = false,
) {
  return locked(async () => {
    if (!skipProjectCheck) await project(projectId);
    for (const target of targets) {
      const table =
          target.kind === 'file'
            ? 'storage_project_files'
            : 'storage_project_folders',
        col = target.kind === 'file' ? 'file_id' : 'folder_id';
      if (remove)
        await query(`DELETE FROM ${table} WHERE project_id=$1 AND ${col}=$2`, [
          projectId,
          target.id,
        ]);
      else {
        if (target.kind === 'file') await getFile(target.id, false, domains);
        else await folderAvailable(target.id);
        try {
          await query(
            `INSERT INTO ${table}(workspace_id,project_id,${col}) VALUES('default',$1,$2) ON CONFLICT DO NOTHING`,
            [projectId, target.id],
          );
        } catch (err: any) {
          if (err?.code === '23503') throw missing();
          throw err;
        }
      }
    }
  });
}
export async function createShare(
  target: StorageTarget,
  actor: string,
  expiresAt?: string,
) {
  return locked(async () => {
    if (target.kind === 'file') await getFile(target.id);
    else await folderAvailable(target.id);
    const token = randomBytes(32).toString('base64url'),
      shareId = id();
    await query(
      "INSERT INTO storage_share_links(id,workspace_id,file_id,folder_id,token_hash,actor,expires_at) VALUES($1,'default',$2,$3,$4,$5,$6)",
      [
        shareId,
        target.kind === 'file' ? target.id : null,
        target.kind === 'folder' ? target.id : null,
        digest(token),
        actor,
        expiresAt || null,
      ],
    );
    await event(actor, 'share.create', target.id);
    return { id: shareId, url: `/share/storage/${token}` };
  });
}
export async function resolveShare(token: string) {
  if (!/^[\w-]{43}$/.test(token)) throw missing();
  const share = await getOne(
    'SELECT * FROM storage_share_links WHERE token_hash=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>NOW())',
    [digest(token)],
  );
  if (!share) throw missing();
  if (share.file_id) await getFile(share.file_id);
  else await folderAvailable(share.folder_id);
  return share;
}
export async function sharedFiles(token: string, offset = 0) {
  const share = await resolveShare(token);
  const r = share.file_id
    ? { rows: [await getFile(share.file_id)] }
    : await query(
        "WITH RECURSIVE t AS(SELECT id FROM storage_folders WHERE id=$1 AND trashed_at IS NULL AND deleted_at IS NULL UNION ALL SELECT f.id FROM storage_folders f JOIN t ON f.parent_id=t.id WHERE f.trashed_at IS NULL AND f.deleted_at IS NULL) SELECT * FROM storage_files WHERE folder_id IN(SELECT id FROM t) AND state='ready' AND owner_domain='storage' AND trashed_at IS NULL AND deleted_at IS NULL ORDER BY name,id LIMIT 51 OFFSET $2",
        [share.folder_id, offset],
      );
  return {
    name: share.file_id
      ? (r.rows[0] as any).name
      : (
          await getOne('SELECT name FROM storage_folders WHERE id=$1', [
            share.folder_id,
          ])
        ).name,
    files: r.rows.slice(0, 50).map(fileDto),
    nextOffset: r.rows.length > 50 ? offset + 50 : null,
  };
}
export async function authorizeSharedFile(token: string, fileId: string) {
  const share = await resolveShare(token);
  if (share.file_id) {
    if (share.file_id !== fileId) throw missing();
    return getFile(fileId);
  }
  const file = await getFile(fileId);
  const allowed = await getOne(
    'WITH RECURSIVE a AS(SELECT id,parent_id FROM storage_folders WHERE id=$1 UNION ALL SELECT f.id,f.parent_id FROM storage_folders f JOIN a ON a.parent_id=f.id WHERE f.trashed_at IS NULL AND f.deleted_at IS NULL) SELECT id FROM a WHERE id=$2',
    [file.folder_id, share.folder_id],
  );
  if (!allowed) throw missing();
  return file;
}
