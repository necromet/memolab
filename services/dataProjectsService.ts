import type {
  CsvImportColumnMapping,
  CsvPreview,
  DataProject,
  DataProjectDataset,
  DataProjectImport,
  DataProjectStatus,
  ManagedViewRefreshResult,
  ManagedViewStatusResult,
  NoteDataProjectQueryResult,
  NotesDataProjectGroup,
  NotesDataViewProjectGroup,
  QueryResult,
  SavedDataView,
  SchemaInfo,
} from '../types';

export interface DataProjectError extends Error {
  status?: number;
  code?: string;
  detail?: Record<string, any>;
}

async function dpFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });
  if (!response.ok) {
    const raw = await response.text();
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Fall back to plain response text when error body is not JSON.
    }
    const err: DataProjectError = Object.assign(
      new Error(parsed.error || raw || `Request failed (HTTP ${response.status})`),
      {
        status: response.status,
        code: typeof parsed.code === 'string' ? parsed.code : undefined,
        detail: parsed,
      }
    );
    throw err;
  }
  return response.json();
}

export async function getDataProjectsStatus(signal?: AbortSignal): Promise<DataProjectStatus> {
  return dpFetch<DataProjectStatus>('/database/projects/status', { signal });
}

export async function listDataProjects(signal?: AbortSignal): Promise<DataProject[]> {
  const data = await dpFetch<{ projects: DataProject[] }>('/database/projects', { signal });
  return data.projects;
}

export async function createDataProject(input: {
  displayName: string;
  description?: string;
  idempotencyKey?: string;
}): Promise<{ project: DataProject; created: boolean }> {
  return dpFetch<{ project: DataProject; created: boolean }>('/database/projects', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getDataProjectDetail(projectId: string, signal?: AbortSignal): Promise<{
  project: DataProject;
  datasets: DataProjectDataset[];
  views: SavedDataView[];
  imports: DataProjectImport[];
}> {
  return dpFetch(`/database/projects/${encodeURIComponent(projectId)}`, { signal });
}

export async function retryDataProjectProvision(projectId: string): Promise<DataProject> {
  const data = await dpFetch<{ project: DataProject }>(`/database/projects/${encodeURIComponent(projectId)}/retry-provision`, {
    method: 'POST',
  });
  return data.project;
}

export async function getDataProjectSchema(projectId: string, signal?: AbortSignal): Promise<SchemaInfo> {
  return dpFetch<SchemaInfo>(`/database/projects/${encodeURIComponent(projectId)}/schema`, { signal });
}

export async function executeDataProjectQuery(
  projectId: string,
  sql: string,
  maxRows = 1000,
  timeout = 30000,
  signal?: AbortSignal
): Promise<QueryResult & { truncated?: boolean }> {
  return dpFetch<QueryResult & { truncated?: boolean }>(`/database/projects/${encodeURIComponent(projectId)}/query`, {
    method: 'POST',
    body: JSON.stringify({ sql, maxRows, timeout }),
    signal,
  });
}

export async function initializeDataProjectImport(
  projectId: string,
  input: { idempotencyKey: string; name?: string; size?: number; sourceFileId?: string }
): Promise<DataProjectImport> {
  const data = await dpFetch<{ import: DataProjectImport }>(
    `/database/projects/${encodeURIComponent(projectId)}/imports`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return data.import;
}

export async function getDataProjectImport(
  projectId: string,
  importId: string,
  signal?: AbortSignal
): Promise<DataProjectImport> {
  const data = await dpFetch<{ import: DataProjectImport }>(
    `/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}`,
    { signal }
  );
  return data.import;
}

export function uploadDataProjectImportContent(
  projectId: string,
  importId: string,
  file: File | Blob,
  onProgress?: (loaded: number, total: number, phase: 'uploading' | 'storing') => void,
  signal?: AbortSignal
): Promise<DataProjectImport> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'PUT',
      `/api/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}/content`
    );
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    const cleanup = () => {
      signal?.removeEventListener('abort', handleAbort);
    };
    const handleAbort = () => {
      xhr.abort();
      cleanup();
      reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
    };

    if (signal?.aborted) {
      reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
      return;
    }
    signal?.addEventListener('abort', handleAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable ? event.total : file.size || 0;
      const loaded = event.loaded;
      const phase = total > 0 && loaded >= total ? 'storing' : 'uploading';
      onProgress?.(loaded, total, phase);
    };
    xhr.upload.onload = () => {
      onProgress?.(file.size, file.size, 'storing');
    };
    xhr.onload = () => {
      cleanup();
      let parsed: any = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        // Leave parsed empty when response is non-JSON.
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed.import) {
        resolve(parsed.import);
        return;
      }
      reject(
        Object.assign(new Error(parsed.error || `Upload failed (HTTP ${xhr.status})`), {
          status: xhr.status,
          code: parsed.code,
          detail: parsed,
        })
      );
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error('Network error during CSV upload'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(Object.assign(new Error('Upload cancelled'), { name: 'AbortError' }));
    };
    xhr.send(file);
  });
}

export async function retryDataProjectImport(projectId: string, importId: string): Promise<DataProjectImport> {
  const data = await dpFetch<{ import: DataProjectImport }>(
    `/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}/retry`,
    { method: 'POST' }
  );
  return data.import;
}

export async function cancelDataProjectImport(projectId: string, importId: string): Promise<DataProjectImport> {
  const data = await dpFetch<{ import: DataProjectImport }>(
    `/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}/cancel`,
    { method: 'POST' }
  );
  return data.import;
}

export async function previewDataProjectImport(
  projectId: string,
  importId: string,
  mapping?: CsvImportColumnMapping[]
): Promise<CsvPreview> {
  const data = await dpFetch<{ preview: CsvPreview }>(
    `/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}/preview`,
    {
      method: 'POST',
      body: JSON.stringify(mapping ? { mapping } : {}),
    }
  );
  return data.preview;
}

export async function commitDataProjectImport(
  projectId: string,
  importId: string,
  input: {
    tableName: string;
    displayName?: string;
    mapping: CsvImportColumnMapping[];
    idempotencyKey: string;
    mode?: 'create' | 'replace';
  }
): Promise<{ dataset: DataProjectDataset; import: DataProjectImport; idempotent: boolean }> {
  return dpFetch(
    `/database/projects/${encodeURIComponent(projectId)}/imports/${encodeURIComponent(importId)}/commit`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
}

export async function listDataProjectViews(projectId: string, signal?: AbortSignal): Promise<SavedDataView[]> {
  const data = await dpFetch<{ views: SavedDataView[] }>(
    `/database/projects/${encodeURIComponent(projectId)}/views`,
    { signal }
  );
  return data.views;
}

export async function createDataProjectView(
  projectId: string,
  input: { displayName: string; sql: string }
): Promise<SavedDataView> {
  const data = await dpFetch<{ view: SavedDataView }>(
    `/database/projects/${encodeURIComponent(projectId)}/views`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return data.view;
}

export async function updateDataProjectView(
  projectId: string,
  viewId: string,
  input: { displayName?: string; sql: string; expectedRevision: number }
): Promise<SavedDataView> {
  const data = await dpFetch<{ view: SavedDataView }>(
    `/database/projects/${encodeURIComponent(projectId)}/views/${encodeURIComponent(viewId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(input),
    }
  );
  return data.view;
}

export async function listNoteDataViews(
  noteId: string,
  signal?: AbortSignal
): Promise<NotesDataViewProjectGroup[]> {
  const data = await dpFetch<{ projects: NotesDataViewProjectGroup[] }>(
    `/notes/${encodeURIComponent(noteId)}/data-views`,
    { signal }
  );
  return data.projects;
}

export async function getNoteDataViewStatus(
  noteId: string,
  projectId: string,
  viewId: string,
  signal?: AbortSignal
): Promise<ManagedViewStatusResult> {
  return dpFetch<ManagedViewStatusResult>(
    `/notes/${encodeURIComponent(noteId)}/data-views/${encodeURIComponent(projectId)}/${encodeURIComponent(viewId)}/status`,
    { signal }
  );
}

export async function refreshNoteDataView(
  noteId: string,
  projectId: string,
  viewId: string,
  signal?: AbortSignal
): Promise<ManagedViewRefreshResult> {
  return dpFetch<ManagedViewRefreshResult>(
    `/notes/${encodeURIComponent(noteId)}/data-views/refresh`,
    {
      method: 'POST',
      body: JSON.stringify({ projectId, viewId }),
      signal,
    }
  );
}

export async function listNoteDataProjects(
  noteId: string,
  signal?: AbortSignal
): Promise<NotesDataProjectGroup[]> {
  const data = await dpFetch<{ projects: NotesDataProjectGroup[] }>(
    `/notes/${encodeURIComponent(noteId)}/data-projects`,
    { signal }
  );
  return data.projects;
}

export async function executeNoteDataProjectQuery(
  noteId: string,
  projectId: string,
  sql: string,
  maxRows = 1000,
  signal?: AbortSignal
): Promise<NoteDataProjectQueryResult> {
  return dpFetch<NoteDataProjectQueryResult>(
    `/notes/${encodeURIComponent(noteId)}/data-projects/query`,
    {
      method: 'POST',
      body: JSON.stringify({ projectId, sql, maxRows }),
      signal,
    }
  );
}
