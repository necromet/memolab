import { labSession } from '../lib/auth/labSession';
import type {
  StorageFile,
  StorageFolder,
  StorageProject,
  StorageStatus,
  StorageUpload,
  StorageUsage,
  StorageTarget,
  StorageShare,
} from '../lib/storage/contracts';

export class StorageRequestError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function storageRequest<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const { generation } = labSession.getSnapshot();
  const response = await fetch(`/api/storage${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && data.code !== 'consumer_auth' && generation === labSession.getSnapshot().generation) {
      window.dispatchEvent(new CustomEvent('memolab_storage_locked', { detail: { generation } }));
    }
    throw new StorageRequestError(
      data.error || 'Storage request failed',
      data.code || 'request_failed',
      response.status,
    );
  }
  return data;
}
const body = (value: any) => JSON.stringify(value);
export const storageStatus = async (signal?: AbortSignal): Promise<StorageStatus> => {
  const response = await fetch('/api/storage/status', {
    credentials: 'include',
    signal,
  });
  return response.json();
};
export const storageUsage = () => storageRequest<StorageUsage>('/usage');
export const storageFolders = () =>
  storageRequest<{ folders: StorageFolder[]; truncated: boolean }>('/folders');
export const storageFiles = (
  params: Record<string, string | number | undefined> = {},
) =>
  storageRequest<{ files: StorageFile[]; nextOffset: number | null }>(
    `/files?${new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    )}`,
  );
export const storageProjects = () =>
  storageRequest<{ projects: StorageProject[] }>('/projects');
export const storageTrash = (offset = 0) =>
  storageRequest<{
    files: StorageFile[];
    folders: StorageFolder[];
    nextOffset: number | null;
    retentionDays: number;
  }>(`/trash?offset=${offset}`);
export const createStorageFolder = (name: string, parentId: string | null) =>
  storageRequest<{ folder: StorageFolder }>('/folders', {
    method: 'POST',
    body: body({ name, parentId }),
  });
export const saveStorageFolder = (
  f: StorageFolder,
  changes: Partial<StorageFolder>,
) =>
  storageRequest(`/folders/${f.id}`, {
    method: 'PATCH',
    body: body({ ...changes, revision: f.revision }),
  });
export const saveStorageFile = (
  f: StorageFile,
  changes: { name?: string; folderId?: string | null },
) =>
  storageRequest(`/files/${f.id}`, {
    method: 'PATCH',
    body: body({ ...changes, revision: f.revision }),
  });
export const storageOperation = (
  action: 'trash' | 'restore' | 'delete',
  targets: StorageTarget[],
  destinationId?: string | null,
) =>
  storageRequest('/operations', {
    method: 'POST',
    body: body({
      action,
      targets,
      idempotencyKey: crypto.randomUUID(),
      ...(destinationId !== undefined ? { destinationId } : {}),
    }),
  });
export const saveStorageProject = (
  values: { name: string; description?: string; color?: string },
  project?: StorageProject,
) =>
  storageRequest(project ? `/projects/${project.id}` : '/projects', {
    method: project ? 'PATCH' : 'POST',
    body: body({
      ...values,
      ...(project ? { revision: project.revision } : {}),
    }),
  });
export const deleteStorageProject = (id: string) =>
  storageRequest(`/projects/${id}`, { method: 'DELETE' });
export const changeStorageProjectItems = (
  id: string,
  targets: StorageTarget[],
  remove = false,
) =>
  storageRequest(`/projects/${id}/items`, {
    method: remove ? 'DELETE' : 'POST',
    body: body({ targets }),
  });
export const storageShares = () =>
  storageRequest<{ shares: StorageShare[] }>('/shares');
export const createStorageShare = (target: StorageTarget, expiresAt?: string) =>
  storageRequest<{ id: string; url: string }>('/shares', {
    method: 'POST',
    body: body({ target, expiresAt }),
  });
export const revokeStorageShare = (id: string) =>
  storageRequest(`/shares/${id}`, { method: 'DELETE' });
export const initializeStorageUpload = (
  file: { name: string; size: number; type: string },
  folderId: string | null,
  idempotencyKey: string,
) =>
  storageRequest<StorageUpload>('/uploads', {
    method: 'POST',
    body: body({
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      folderId,
      idempotencyKey,
    }),
  });
export const getStorageUpload = (id: string, signal?: AbortSignal) =>
  storageRequest<StorageUpload>(`/uploads/${id}`, { signal });
export const getStorageUploads = (ids: string[], signal?: AbortSignal) =>
  storageRequest<{ uploads: StorageUpload[] }>(
    `/uploads?ids=${encodeURIComponent(ids.join(','))}`,
    { signal },
  );
export const retryStorageUpload = (id: string) =>
  storageRequest<StorageUpload>(`/uploads/${id}/retry`, { method: 'POST' });
export const cancelStorageUpload = (id: string) =>
  storageRequest<StorageUpload>(`/uploads/${id}/cancel`, { method: 'POST' });
export function transferStorageUpload(
  id: string,
  file: File,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  return new Promise<StorageUpload>((resolve, reject) => {
    const xhr = new XMLHttpRequest(),
      abort = () => xhr.abort();
    xhr.open('PUT', `/api/storage/uploads/${id}/content`);
    xhr.withCredentials = true;
    xhr.timeout = 30 * 60 * 1000;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    signal.addEventListener('abort', abort, { once: true });
    const cleanup = () => signal.removeEventListener('abort', abort);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        progress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      cleanup();
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else
          reject(
            new StorageRequestError(
              data.error || 'Upload failed',
              data.code || 'transfer',
              xhr.status,
            ),
          );
      } catch (e) {
        reject(e);
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Transfer interrupted. Retry this upload.'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Upload paused', 'AbortError'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error('Transfer timed out. Retry this upload.'));
    };
    if (signal.aborted) {
      cleanup();
      reject(new DOMException('Upload paused', 'AbortError'));
      return;
    }
    xhr.send(file);
  });
}
export const notifyStorageChanged = () =>
  window.dispatchEvent(new Event('memolab_storage_changed'));
