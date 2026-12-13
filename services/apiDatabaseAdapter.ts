import type { DatabaseConnection, DatabaseConnectionInput, Note, NoteSummary } from '../types';
import { cacheFetch, cacheGet, cacheInvalidatePrefix, cacheSet } from './cacheService';
import { labSession } from '../lib/auth/labSession';
import { MAX_ENCODED_IMAGE_FILENAME, NOTE_IMAGE_FILENAME_HEADER } from '../lib/native-agent/noteImagePaths';

const API_BASE = '/api';

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  });
  if (!response.ok) {
    const errorText = await response.text();
    let message = errorText;
    try { message = JSON.parse(errorText).error || errorText; } catch {}
    throw Object.assign(new Error(message || `Request failed (HTTP ${response.status})`), { status: response.status });
  }
  return response.json();
}

export const getDatabase = async () => {
  await apiFetch<any>('/health');
};

// ===== Database Explorer =====

let pendingDbConnections: Promise<DatabaseConnection[]> | undefined;

export const getDbConnections = (signal?: AbortSignal) => {
  const read = () => apiFetch<{ connections: DatabaseConnection[] }>('/database/connections', { signal })
    .then(data => data.connections);
  if (signal) return read();
  if (pendingDbConnections) return pendingDbConnections;

  const request = read().finally(() => {
    if (pendingDbConnections === request) pendingDbConnections = undefined;
  });
  pendingDbConnections = request;
  return request;
};

export const getDbConnection = async (id: string) => {
  const data = await apiFetch<{ connection: any }>(`/database/connections/${id}`);
  return data.connection;
};

export const saveDbConnection = async (conn: DatabaseConnectionInput) => {
  const data = await apiFetch<{ id: string }>('/database/connections', {
    method: 'POST',
    body: JSON.stringify(conn),
  });
  pendingDbConnections = undefined;
  return data.id;
};

export const updateDbConnection = async (id: string, updates: Partial<DatabaseConnectionInput>) => {
  await apiFetch<any>(`/database/connections/${id}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
  pendingDbConnections = undefined;
};

export const deleteDbConnection = async (id: string) => {
  await apiFetch<any>(`/database/connections/${id}`, { method: 'DELETE' });
  pendingDbConnections = undefined;
};

export const testDbConnection = async (conn: {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
}) => {
  return await apiFetch<{ success: boolean; version?: string; error?: string }>('/database/test', {
    method: 'POST',
    body: JSON.stringify(conn),
  });
};

export const getDbSchema = async (connectionId: string, signal?: AbortSignal) => {
  return await apiFetch<{ schemas: string[]; tables: any[] }>('/database/schema', {
    method: 'POST',
    body: JSON.stringify({ connectionId }),
    signal,
  });
};

export const executeDbQuery = async (connectionId: string, sql: string, maxRows?: number, timeout?: number, signal?: AbortSignal) => {
  return await apiFetch<{ columns: string[]; rows: any[][]; rowCount: number; executionTime: number; error?: string; truncated?: boolean }>('/database/query', {
    method: 'POST',
    body: JSON.stringify({ connectionId, sql, maxRows, timeout }),
    signal,
  });
};

export const releaseDbPool = async (connectionId: string) => {
  await apiFetch<any>(`/database/connections/${connectionId}/pool`, { method: 'DELETE' });
};

export const pingDbConnection = async (connectionId: string) => {
  return await apiFetch<{ reachable: boolean; error?: string }>(`/database/connections/${connectionId}/ping`, {
    method: 'POST',
  });
};

// ===== Notes =====

let pendingSummaries: { generation: number; request: Promise<NoteSummary[]> } | undefined;

export function invalidateNoteLists() {
  pendingSummaries = undefined;
  cacheInvalidatePrefix('notes:');
}

export function getNoteSummaries(): Promise<NoteSummary[]> {
  const { generation } = labSession.getSnapshot();
  const key = `notes:summary:${generation}`;
  const cached = cacheGet<NoteSummary[]>(key);
  if (cached) return Promise.resolve(cached);
  if (pendingSummaries?.generation === generation) return pendingSummaries.request;

  const request = apiFetch<{ notes: NoteSummary[] }>('/notes/summary').then(({ notes }) => {
    if (labSession.getSnapshot().generation !== generation) {
      throw new DOMException('The account changed while loading memos.', 'AbortError');
    }
    if (pendingSummaries?.request !== request) return getNoteSummaries();
    cacheSet(key, notes);
    return notes;
  }).finally(() => {
    if (pendingSummaries?.request === request) pendingSummaries = undefined;
  });
  pendingSummaries = { generation, request };
  return request;
}

export const getNotes = async () => {
  return cacheFetch('notes:tree', async () => {
    const data = await apiFetch<{ notes: any[] }>('/notes');
    return data.notes;
  });
};

export const getNotesFlat = async () => {
  return cacheFetch('notes:flat', async () => {
    const data = await apiFetch<{ notes: any[] }>('/notes/flat');
    return data.notes;
  });
};

export const getNote = async (id: string, signal?: AbortSignal) => {
  const data = await apiFetch<{ note: Note }>(`/notes/${encodeURIComponent(id)}`, { signal });
  return data.note;
};

async function postNote(input: { title?: string; icon?: string; parentId?: string | null; blocks?: any[]; reuseRecentBlank?: boolean } |
  { portfolioDraft: import('../lib/notes/portfolioDraft').PortfolioDraft }) {
  const data = await apiFetch<{ note: import('../types').Note; reused?: boolean }>('/notes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  invalidateNoteLists();
  return data;
}

export const createNote = async (title?: string, icon?: string, parentId?: string | null, blocks?: any[]) =>
  (await postNote({ title, icon, parentId, blocks })).note;

export const openOrCreateBlankNote = (parentId: string | null) => postNote({ parentId, reuseRecentBlank: true });

export const importPortfolioDraft = async (portfolioDraft: import('../lib/notes/portfolioDraft').PortfolioDraft) =>
  (await postNote({ portfolioDraft })).note;

export const saveNote = async (id: string, updates: {
  title?: string;
  icon?: string;
  iconColor?: string | null;
  coverUrl?: string;
  parentId?: string | null;
  sortOrder?: number;
  blocks?: any[];
  isFavorite?: boolean;
  portfolioKind?: 'project' | 'article';
  portfolioProjectKey?: string | null;
  portfolioMetadata?: import('@memolab/config').PortfolioMetadata;
  isPublished?: boolean;
  slug?: string | null;
  summary?: string | null;
  expectedUpdatedAt?: string;
}) => {
  const data = await apiFetch<{ note: any }>(`/notes/${id}`, {
    method: 'PUT',
    body: JSON.stringify(updates),
  });
  if (updates.iconColor !== undefined && data.note.iconColor !== updates.iconColor) {
    throw new Error('The API did not save the icon color. Restart the lab backend to load the latest version, then try again.');
  }
  invalidateNoteLists();
  return data.note;
};

export const deleteNote = async (id: string) => {
  await apiFetch<any>(`/notes/${id}`, { method: 'DELETE' });
  invalidateNoteLists();
};

export const moveNote = async (id: string, parentId: string | null, sortOrder?: number) => {
  const data = await apiFetch<{ note: any }>(`/notes/${id}/move`, {
    method: 'PUT',
    body: JSON.stringify({ parentId, sortOrder }),
  });
  invalidateNoteLists();
  return data.note;
};

export const reorderNotes = async (order: { id: string; sortOrder: number }[]) => {
  await apiFetch<any>('/notes/batch/reorder', {
    method: 'PUT',
    body: JSON.stringify({ order }),
  });
  invalidateNoteLists();
};

export async function publishNote(id: string, expectedUpdatedAt: string, publish = true, expectedOutlineRevision?: number, linkedPages?: import('../types').NoteLinkedPublicationSelection) {
  const data = await apiFetch<{ note: any }>(`/notes/${encodeURIComponent(id)}/${publish ? 'publish' : 'unpublish'}`, {
    method: 'POST', body: JSON.stringify({ expectedUpdatedAt, expectedOutlineRevision, linkedPages }),
  });
  invalidateNoteLists();
  return data.note;
}

export function getNoteLinkedPublication(id: string, signal: AbortSignal) {
  return apiFetch<import('../types').NoteLinkedPublicationReview>(`/notes/${encodeURIComponent(id)}/linked-publication`, { cache: 'no-store', signal });
}

export function getNoteProjectOutline(id: string) {
  return apiFetch<import('../types').NoteProjectOutline>(`/notes/${encodeURIComponent(id)}/project-pages`);
}

export async function saveNoteProjectOutline(id: string, expectedRevision: number, entries: import('@memolab/config').ProjectPageEntry[]) {
  const outline = await apiFetch<import('../types').NoteProjectOutline>(`/notes/${encodeURIComponent(id)}/project-pages`, {
    method: 'PUT', body: JSON.stringify({ expectedRevision, entries }),
  });
  invalidateNoteLists();
  return outline;
}

export async function createNoteProjectSubpage(id: string, expectedRevision: number, title: string, parentId: string) {
  const result = await apiFetch<{ outline: import('../types').NoteProjectOutline; childId: string }>(`/notes/${encodeURIComponent(id)}/project-pages`, {
    method: 'POST', body: JSON.stringify({ expectedRevision, title, parentId }),
  });
  invalidateNoteLists();
  return result;
}

export async function uploadNoteImage(noteId: string, file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('Use a PNG, JPEG, WebP or GIF up to 5 MiB');
  const filename = encodeURIComponent(file.name.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'));
  const headers = { 'Content-Type': file.type, ...(filename.length <= MAX_ENCODED_IMAGE_FILENAME && { [NOTE_IMAGE_FILENAME_HEADER]: filename }) };
  const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}/images`, { method: 'POST', headers, body: file });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Image upload failed');
  return result.src as string;
}

export * from './dataProjectsService';
