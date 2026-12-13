import { createHash, randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { getOne } from '../../db/pg';
import { requireStorage } from '../../db/storage';
import {
  analyticsQuery,
  requireDataProjects,
  withAnalyticsTransaction,
} from '../../db/dataProjects';
import { modePasswordVersion } from '../../middleware/auth';
import {
  defaultLocation,
  storageConfig,
  StorageError,
  storageProvider,
  storageReadProvider,
} from '../storage/config';
import * as storageRepo from '../storage/repository';
import { receiveUpload, retryUpload } from '../storage/uploads';
import { DataProjectError, quoteIdent, sanitizeAnalyticsError } from './config';
import {
  coerceCsvValue,
  type CsvColumnMapping,
  CsvValidationError,
  iterateCsvRecords,
  PG_TYPE_BY_CSV_TYPE,
  previewCsv,
  validateColumnMapping,
  validateSqlIdentifier,
} from './csv';
import { getProjectRow } from './projectService';

export interface ProjectImportDto {
  id: string;
  projectId: string;
  sourceMode: 'upload' | 'storage';
  fileName: string;
  fileSize: number;
  storageFileId: string | null;
  storageUploadId: string | null;
  sourceSha256: string | null;
  state: 'uploading' | 'storing' | 'uploaded' | 'importing' | 'ready' | 'failed' | 'cancelled';
  receivedBytes: number;
  tableName: string | null;
  displayName: string | null;
  datasetId: string | null;
  rowCount: number | null;
  error: string | null;
  errorRow: number | null;
  errorColumn: string | null;
  canRetryUpload: boolean;
  canRetryCommit: boolean;
  createdAt: string;
  updatedAt: string;
}

async function ensureStorageReady(requireWorker: boolean): Promise<void> {
  await requireStorage(4);
  const location = defaultLocation();
  storageProvider(location, { authenticatedReads: true });
  if (requireWorker) {
    const worker = await getOne(
      "SELECT id FROM storage_workers WHERE heartbeat_at > NOW() - INTERVAL '45 seconds' LIMIT 1",
    );
    if (!worker) {
      throw new DataProjectError(
        'storage_worker_unavailable',
        'Start the Storage worker before uploading CSV files for import.',
        503,
        true,
      );
    }
  }
}

function assertCsvFilename(name: string): string {
  const trimmed = name.trim();
  if (!/\.csv$/i.test(trimmed)) {
    throw new DataProjectError('unsupported_file_type', 'Only UTF-8 .csv files are supported for Data project import.', 400);
  }
  return trimmed;
}

function normalizeDatasetDisplayName(raw: unknown, fallbackTableName: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallbackTableName;
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length > 120) {
    throw new DataProjectError('invalid_name', 'Dataset display name must be 120 characters or fewer.', 400);
  }
  return normalized;
}

async function formatProjectImportDto(row: any): Promise<ProjectImportDto> {
  let state: ProjectImportDto['state'] = row.state;
  let receivedBytes = Number(row.file_size);
  let error = row.error || null;
  let storageSha = row.source_sha256 || null;
  let canRetryUpload = false;
  let canRetryCommit = false;

  if (row.source_mode === 'upload' && row.storage_upload_id) {
    const upload = await getOne('SELECT * FROM storage_uploads WHERE id = $1', [row.storage_upload_id]).catch(() => null);
    const file = row.storage_file_id
      ? await getOne('SELECT * FROM storage_files WHERE id = $1', [row.storage_file_id]).catch(() => null)
      : null;

    if (upload) {
      receivedBytes = Number(upload.received_bytes ?? 0);
      if (file?.sha256) storageSha = file.sha256;
    }

    if (row.state === 'ready' || row.state === 'importing') {
      state = row.state;
    } else if (row.state === 'failed') {
      state = 'failed';
      if (upload?.state === 'ready' && file?.state === 'ready' && !file.deleted_at && !file.trashed_at) {
        canRetryCommit = true;
      } else {
        canRetryUpload = true;
      }
    } else if (!upload || ['cancel_requested', 'cancelled', 'expired'].includes(upload.state) || file?.deleted_at || file?.trashed_at) {
      state = 'cancelled';
    } else if (upload.state === 'failed') {
      state = 'failed';
      error = upload.error || error || 'File transfer failed.';
      canRetryUpload = true;
    } else if (upload.state === 'ready' && file?.state === 'ready') {
      state = 'uploaded';
      receivedBytes = Number(row.file_size);
    } else if (['queued', 'storing'].includes(upload.state)) {
      state = 'storing';
    } else {
      state = 'uploading';
    }
  } else if (row.source_mode === 'storage') {
    if (row.state === 'failed') {
      canRetryCommit = true;
    }
  }

  return {
    id: row.id,
    projectId: row.project_id,
    sourceMode: row.source_mode,
    fileName: row.file_name,
    fileSize: Number(row.file_size),
    storageFileId: row.storage_file_id || null,
    storageUploadId: row.storage_upload_id || null,
    sourceSha256: storageSha,
    state,
    receivedBytes,
    tableName: row.table_name || null,
    displayName: row.display_name || null,
    datasetId: row.dataset_id || null,
    rowCount: row.row_count !== null && row.row_count !== undefined ? Number(row.row_count) : null,
    error,
    errorRow: row.error_row !== null && row.error_row !== undefined ? Number(row.error_row) : null,
    errorColumn: row.error_column || null,
    canRetryUpload,
    canRetryCommit,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listProjectImports(projectId: string): Promise<ProjectImportDto[]> {
  await getProjectRow(projectId, false);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 ORDER BY created_at DESC LIMIT 30',
    [projectId],
  );
  return Promise.all(res.rows.map(formatProjectImportDto));
}

export async function getProjectImport(projectId: string, importId: string): Promise<ProjectImportDto> {
  await getProjectRow(projectId, false);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  if (!res.rows[0]) {
    throw new DataProjectError('import_not_found', 'CSV import record not found.', 404);
  }
  return formatProjectImportDto(res.rows[0]);
}

export async function initializeProjectImport(
  projectId: string,
  input: {
    idempotencyKey: string;
    name?: string;
    size?: number;
    sourceFileId?: string;
  },
  actor: string,
  sessionModes: string[],
): Promise<ProjectImportDto> {
  const config = await requireDataProjects();
  await getProjectRow(projectId, true);
  await ensureStorageReady(!input.sourceFileId);

  if (input.sourceFileId && !sessionModes.includes('storage')) {
    throw new DataProjectError('storage_auth', 'Unlock Storage to import an existing Storage file.', 401);
  }

  let fileName: string;
  let fileSize: number;
  let sourceFileId: string | null = null;
  let sourceSha256: string | null = null;
  let sourceMode: 'upload' | 'storage';

  if (input.sourceFileId) {
    const source = await storageRepo.getFile(input.sourceFileId, false, ['storage']);
    fileName = assertCsvFilename(source.original_name || source.name);
    fileSize = Number(source.size);
    if (fileSize > config.maxCsvBytes) {
      throw new DataProjectError(
        'csv_too_large',
        `CSV exceeds the ${Math.round(config.maxCsvBytes / (1024 * 1024))} MiB limit.`,
        413,
      );
    }
    sourceFileId = source.id;
    sourceSha256 = source.sha256 || null;
    sourceMode = 'storage';
  } else {
    if (!input.name || !Number.isSafeInteger(input.size) || Number(input.size) <= 0) {
      throw new DataProjectError('validation', 'Provide a CSV filename and byte size.', 400);
    }
    fileName = assertCsvFilename(input.name);
    fileSize = Number(input.size);
    const effectiveLimit = Math.min(config.maxCsvBytes, storageConfig().maxUploadBytes);
    if (fileSize > effectiveLimit) {
      throw new DataProjectError(
        'csv_too_large',
        `CSV exceeds the ${Math.round(effectiveLimit / (1024 * 1024))} MiB upload limit.`,
        413,
      );
    }
    sourceMode = 'upload';
  }

  const existing = (
    await analyticsQuery(
      'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND idempotency_key = $2',
      [projectId, input.idempotencyKey],
    )
  ).rows[0];

  if (existing) {
    if (
      existing.file_name !== fileName ||
      Number(existing.file_size) !== fileSize ||
      existing.source_mode !== sourceMode ||
      (sourceMode === 'storage' && existing.storage_file_id !== sourceFileId)
    ) {
      throw new DataProjectError('idempotency_conflict', 'This import key already belongs to a different file.', 409);
    }
    return formatProjectImportDto(existing);
  }

  let storageUploadId: string | null = null;
  if (sourceMode === 'upload') {
    const upload = await storageRepo.initializeUpload(
      {
        name: fileName,
        size: fileSize,
        mime: 'text/csv',
        folderId: null,
        ownerDomain: 'database',
        ownerId: projectId,
        idempotencyKey: `dp-${storageRepo.digest(`${projectId}:${input.idempotencyKey}`)}`,
      },
      actor,
    );
    const uploadRow = await storageRepo.getUpload(upload.id);
    storageUploadId = upload.id;
    sourceFileId = uploadRow.file_id;
  }

  const importId = `imp_${randomBytes(8).toString('hex')}`;
  try {
    const inserted = (
      await analyticsQuery(
        `INSERT INTO dp_catalog.dataset_imports (
          id, project_id, idempotency_key, source_mode, storage_upload_id, storage_file_id,
          file_name, file_size, source_sha256, state
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (project_id, idempotency_key) DO NOTHING
        RETURNING *`,
        [
          importId,
          projectId,
          input.idempotencyKey,
          sourceMode,
          storageUploadId,
          sourceFileId,
          fileName,
          fileSize,
          sourceSha256,
          sourceMode === 'storage' ? 'uploaded' : 'uploading',
        ],
      )
    ).rows[0];

    if (!inserted) {
      const winner = (
        await analyticsQuery(
          'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND idempotency_key = $2',
          [projectId, input.idempotencyKey],
        )
      ).rows[0];
      if (!winner) throw new DataProjectError('import_failed', 'Could not initialize import.', 500);
      return formatProjectImportDto(winner);
    }

    return formatProjectImportDto(inserted);
  } catch (error) {
    if (storageUploadId) {
      await storageRepo.requestUploadCancel(storageUploadId, actor).catch(() => {});
    }
    throw error;
  }
}

export async function receiveProjectImportBytes(
  projectId: string,
  importId: string,
  body: Readable,
  contentLength: number,
): Promise<ProjectImportDto> {
  await requireDataProjects();
  await ensureStorageReady(true);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  const row = res.rows[0];
  if (!row || row.source_mode !== 'upload' || !row.storage_upload_id) {
    throw new DataProjectError('import_not_found', 'CSV upload import was not found.', 404);
  }
  await receiveUpload(row.storage_upload_id, body, contentLength);
  return getProjectImport(projectId, importId);
}

export async function retryProjectImport(
  projectId: string,
  importId: string,
): Promise<ProjectImportDto> {
  await requireDataProjects();
  await ensureStorageReady(false);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new DataProjectError('import_not_found', 'CSV import was not found.', 404);
  }
  if (row.source_mode === 'upload' && row.storage_upload_id) {
    const upload = await storageRepo.getUpload(row.storage_upload_id);
    if (upload.state === 'failed') {
      await ensureStorageReady(true);
      await retryUpload(row.storage_upload_id);
    }
    if (row.state === 'failed') {
      await analyticsQuery(
        `UPDATE dp_catalog.dataset_imports
         SET state = $3, error = NULL, error_row = NULL, error_column = NULL, updated_at = NOW()
         WHERE id = $1 AND project_id = $2`,
        [importId, projectId, upload.state === 'ready' ? 'uploaded' : 'uploading'],
      );
    }
  } else if (row.state === 'failed') {
    await analyticsQuery(
      `UPDATE dp_catalog.dataset_imports
       SET state = 'uploaded', error = NULL, error_row = NULL, error_column = NULL, updated_at = NOW()
       WHERE id = $1 AND project_id = $2`,
      [importId, projectId],
    );
  }
  return getProjectImport(projectId, importId);
}

export async function cancelProjectImport(
  projectId: string,
  importId: string,
  actor: string,
): Promise<ProjectImportDto> {
  await requireDataProjects();
  await requireStorage(4);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new DataProjectError('import_not_found', 'CSV import was not found.', 404);
  }
  if (row.state === 'ready' || row.state === 'importing') {
    throw new DataProjectError('cannot_cancel', 'Completed or active dataset imports cannot be cancelled.', 409);
  }
  if (row.source_mode === 'upload' && row.storage_upload_id) {
    await storageRepo.requestUploadCancel(row.storage_upload_id, actor);
  }
  await analyticsQuery(
    "UPDATE dp_catalog.dataset_imports SET state = 'cancelled', updated_at = NOW() WHERE id = $1 AND project_id = $2",
    [importId, projectId],
  );
  return getProjectImport(projectId, importId);
}

async function authorizeImportCsv(
  projectId: string,
  importRow: any,
  sessionModes: string[],
) {
  const config = await requireDataProjects();
  await requireStorage(4);

  if (!importRow.storage_file_id) {
    throw new DataProjectError('source_unavailable', 'No stored source file is associated with this import.', 409);
  }

  let file: any;
  if (importRow.source_mode === 'storage') {
    if (!sessionModes.includes('storage')) {
      throw new DataProjectError('storage_auth', 'Unlock Storage to access this source CSV file.', 401);
    }
    file = await storageRepo.getFile(importRow.storage_file_id, false, ['storage']);
  } else {
    if (!sessionModes.includes('database')) {
      throw new DataProjectError('database_auth', 'Unlock Database Lab to access this import file.', 401);
    }
    const upload = await storageRepo.getUpload(importRow.storage_upload_id);
    if (upload.grant_version !== modePasswordVersion('database')) {
      throw new DataProjectError(
        'grant_expired',
        'Database authorization changed after this upload; upload the CSV again.',
        401,
      );
    }
    if (upload.state !== 'ready') {
      throw new DataProjectError(
        'source_not_ready',
        'Wait for the Storage upload to reach Ready before reading the CSV.',
        409,
        true,
      );
    }
    file = await storageRepo.getFile(importRow.storage_file_id, false, ['database']);
    if (file.owner_domain !== 'database' || file.owner_id !== projectId) {
      throw new DataProjectError('forbidden_source', 'This file is not associated with the selected project.', 403);
    }
  }

  if (Number(file.size) > config.maxCsvBytes) {
    throw new DataProjectError(
      'csv_too_large',
      `CSV exceeds the ${Math.round(config.maxCsvBytes / (1024 * 1024))} MiB limit.`,
      413,
    );
  }

  return file;
}

async function* readStoredCsv(file: any, maxBytes: number): AsyncGenerator<Buffer> {
  const object = await storageRepo.original(file.id);
  const provider = storageReadProvider(object.location);
  const stream = await provider.openReadStream(object.object_key);
  let totalBytes = 0;
  const hash = createHash('sha256');
  try {
    for await (const rawChunk of stream) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        throw new DataProjectError(
          'csv_too_large',
          `CSV exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB limit.`,
          413,
        );
      }
      hash.update(chunk);
      yield chunk;
    }
  } finally {
    stream.destroy();
  }

  if (totalBytes !== Number(file.size) || hash.digest('hex') !== file.sha256) {
    throw new StorageError('integrity', 'Stored CSV failed integrity verification.', 503);
  }
}

export async function previewProjectImport(
  projectId: string,
  importId: string,
  sessionModes: string[],
  candidateMapping?: CsvColumnMapping[],
) {
  const config = await requireDataProjects();
  await getProjectRow(projectId, true);
  const res = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  const importRow = res.rows[0];
  if (!importRow) {
    throw new DataProjectError('import_not_found', 'CSV import not found.', 404);
  }

  const file = await authorizeImportCsv(projectId, importRow, sessionModes);
  try {
    const preview = await previewCsv(
      readStoredCsv(file, config.maxCsvBytes),
      {
        maxBytes: config.maxCsvBytes,
        maxRows: config.maxCsvRows,
        maxColumns: config.maxCsvColumns,
        maxFieldChars: config.maxFieldChars,
        previewSampleRows: config.previewSampleRows,
      },
      candidateMapping,
    );
    return {
      importId,
      fileId: file.id,
      fileName: importRow.file_name,
      fileSize: Number(file.size),
      sourceSha256: file.sha256,
      ...preview,
    };
  } catch (error) {
    if (error instanceof CsvValidationError) {
      throw new DataProjectError(error.code, error.message, 400, false, {
        row: error.row,
        column: error.column,
        columnName: error.columnName,
      });
    }
    throw error;
  }
}

export function columnsSchemaMatches(existingColsRaw: unknown, mapping: CsvColumnMapping[]): boolean {
  if (!Array.isArray(existingColsRaw) || existingColsRaw.length !== mapping.length) return false;
  return mapping.every((col, idx) => {
    const prev = existingColsRaw[idx];
    return Boolean(
      prev &&
        typeof prev === 'object' &&
        prev.name === col.columnName &&
        prev.pgType === PG_TYPE_BY_CSV_TYPE[col.type] &&
        Boolean(prev.nullable) === Boolean(col.nullable),
    );
  });
}

export async function commitProjectImport(
  projectId: string,
  importId: string,
  input: {
    tableName: string;
    displayName?: string;
    mapping: unknown;
    idempotencyKey: string;
    mode?: 'create' | 'replace';
  },
  sessionModes: string[],
) {
  const config = await requireDataProjects();
  const project = await getProjectRow(projectId, true);
  const tableName = validateSqlIdentifier(input.tableName, 'table');
  const displayName = normalizeDatasetDisplayName(input.displayName, tableName);
  const mode = input.mode === 'replace' ? 'replace' : 'create';
  const commitIdempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (!/^[\w-]{1,120}$/.test(commitIdempotencyKey)) {
    throw new DataProjectError('invalid_idempotency_key', 'Provide a valid import commit idempotencyKey.', 400);
  }

  const importRes = await analyticsQuery(
    'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2',
    [projectId, importId],
  );
  const initialImport = importRes.rows[0];
  if (!initialImport) {
    throw new DataProjectError('import_not_found', 'CSV import not found.', 404);
  }

  const file = await authorizeImportCsv(projectId, initialImport, sessionModes);

  let validatedMapping: CsvColumnMapping[];
  let headerFields: string[] = [];
  const iterator = iterateCsvRecords(readStoredCsv(file, config.maxCsvBytes), {
    maxBytes: config.maxCsvBytes,
    maxRows: config.maxCsvRows,
    maxColumns: config.maxCsvColumns,
    maxFieldChars: config.maxFieldChars,
  });

  try {
    const first = await iterator.next();
    if (first.done) {
      throw new CsvValidationError('empty_csv', 'CSV has no header row.');
    }
    headerFields = first.value.fields.map((h) => h.trim());
    if (headerFields.some((h) => !h)) {
      const idx = headerFields.findIndex((h) => !h);
      throw new CsvValidationError('empty_header', `Header column ${idx + 1} is empty.`, 1, idx + 1);
    }
    validatedMapping = validateColumnMapping(input.mapping, headerFields.length, config.maxCsvColumns);
  } catch (error) {
    await iterator.return(undefined);
    if (error instanceof CsvValidationError) {
      throw new DataProjectError(error.code, error.message, 400, false, {
        row: error.row,
        column: error.column,
        columnName: error.columnName,
      });
    }
    throw error;
  }

  const mappingFingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        projectId,
        storageFileId: file.id,
        sourceSha256: file.sha256,
        tableName,
        mode,
        columns: validatedMapping.map((c) => ({
          sourceIndex: c.sourceIndex,
          columnName: c.columnName,
          type: c.type,
          nullable: c.nullable,
        })),
      }),
    )
    .digest('hex');

  try {
    const committed = await withAnalyticsTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dp_import:${projectId}`]);
      await client.query(`SET LOCAL statement_timeout = ${Math.trunc(config.importTimeoutMs)}`);

      const replay = (
        await client.query(
          `SELECT * FROM dp_catalog.dataset_imports
           WHERE project_id = $1 AND commit_idempotency_key = $2`,
          [projectId, commitIdempotencyKey],
        )
      ).rows[0];

      if (replay) {
        if (
          replay.id !== importId ||
          replay.mapping_fingerprint !== mappingFingerprint ||
          replay.table_name !== tableName
        ) {
          throw new DataProjectError(
            'idempotency_conflict',
            'This commit idempotency key already belongs to a different file, table, or column mapping.',
            409,
          );
        }
        if (replay.state === 'ready' && replay.dataset_id) {
          const ds = (await client.query('SELECT * FROM dp_catalog.datasets WHERE id = $1', [replay.dataset_id])).rows[0];
          if (ds) {
            for await (const _record of iterator) { /* Verify the original before returning an idempotent result. */ }
            return { dataset: ds, importRow: replay, idempotent: true };
          }
        }
      }

      const lockedImport = (
        await client.query(
          'SELECT * FROM dp_catalog.dataset_imports WHERE project_id = $1 AND id = $2 FOR UPDATE',
          [projectId, importId],
        )
      ).rows[0];

      if (!lockedImport) {
        throw new DataProjectError('import_not_found', 'CSV import not found.', 404);
      }
      if (lockedImport.state === 'cancelled') {
        throw new DataProjectError('import_cancelled', 'This CSV import was cancelled.', 409);
      }
      if (lockedImport.state === 'ready' && lockedImport.dataset_id) {
        if (lockedImport.mapping_fingerprint === mappingFingerprint && lockedImport.table_name === tableName) {
          const ds = (await client.query('SELECT * FROM dp_catalog.datasets WHERE id = $1', [lockedImport.dataset_id])).rows[0];
          if (ds) {
            for await (const _record of iterator) { /* Verify the original before returning an idempotent result. */ }
            return { dataset: ds, importRow: lockedImport, idempotent: true };
          }
        }
        throw new DataProjectError(
          'already_imported',
          'This source upload has already been committed as a dataset.',
          409,
        );
      }

      const existingDataset = (
        await client.query(
          'SELECT id, columns_json FROM dp_catalog.datasets WHERE project_id = $1 AND table_name = $2 FOR UPDATE',
          [projectId, tableName],
        )
      ).rows[0];
      const existingPgTable = (
        await client.query(
          'SELECT table_type FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2',
          [project.schema_name, tableName],
        )
      ).rows[0];

      if (mode === 'create' && (existingDataset || existingPgTable)) {
        throw new DataProjectError(
          'table_exists',
          `A table or view named "${tableName}" already exists in this project. Choose a different table name or switch to Replace mode.`,
          409,
        );
      }
      if (mode === 'replace' && existingPgTable && (!existingDataset || existingPgTable.table_type === 'VIEW')) {
        throw new DataProjectError(
          'table_not_managed',
          `"${tableName}" is not a replaceable CSV dataset table in this project.`,
          409,
        );
      }

      const schemaIdent = quoteIdent(project.schema_name);
      const tableIdent = quoteIdent(tableName);
      const colDefs = validatedMapping.map((col) => {
        const colIdent = quoteIdent(col.columnName);
        const pgType = PG_TYPE_BY_CSV_TYPE[col.type];
        return `${colIdent} ${pgType}${col.nullable ? '' : ' NOT NULL'}`;
      });

      const isReplacingTable = mode === 'replace' && Boolean(existingDataset) && Boolean(existingPgTable);
      if (isReplacingTable) {
        if (columnsSchemaMatches(existingDataset.columns_json, validatedMapping)) {
          await client.query(`TRUNCATE TABLE ${schemaIdent}.${tableIdent}`);
        } else {
          const deps = await client.query(
            `SELECT DISTINCT vtu.view_name, sv.display_name
             FROM information_schema.view_table_usage vtu
             LEFT JOIN dp_catalog.saved_views sv
               ON sv.project_id = $3 AND sv.physical_name = vtu.view_name AND sv.status = 'ready'
             WHERE vtu.table_schema = $1 AND vtu.table_name = $2 AND vtu.view_schema = $1`,
            [project.schema_name, tableName, projectId],
          );
          if (deps.rows.length > 0) {
            const viewNames = deps.rows.map((r: any) => r.display_name || r.view_name);
            throw new DataProjectError(
              'view_dependency_conflict',
              `Cannot replace "${tableName}" with different columns while Saved Views (${viewNames.join(', ')}) depend on it. Keep matching columns or import under a new table name.`,
              409,
              false,
              { dependentViews: viewNames },
            );
          }
          await client.query(`DROP TABLE ${schemaIdent}.${tableIdent}`);
          await client.query(`CREATE TABLE ${schemaIdent}.${tableIdent} (${colDefs.join(', ')})`);
        }
      } else {
        await client.query(`CREATE TABLE ${schemaIdent}.${tableIdent} (${colDefs.join(', ')})`);
      }

      const colListSql = validatedMapping.map((c) => quoteIdent(c.columnName)).join(', ');
      const batchSize = Math.max(1, Math.min(500, Math.floor(60000 / validatedMapping.length)));
      const maxBatchBytes = 8 * 1024 ** 2;
      const emptyCounts = new Array<number>(validatedMapping.length).fill(0);
      let rowCount = 0;
      let batch: any[][] = [];
      let batchBytes = 0;

      const flushBatch = async () => {
        if (batch.length === 0) return;
        const values: any[] = [];
        const tuples: string[] = [];
        let paramIdx = 1;
        for (const rowValues of batch) {
          const placeholders: string[] = [];
          for (const v of rowValues) {
            values.push(v);
            placeholders.push(`$${paramIdx++}`);
          }
          tuples.push(`(${placeholders.join(', ')})`);
        }
        await client.query(
          `INSERT INTO ${schemaIdent}.${tableIdent} (${colListSql}) VALUES ${tuples.join(', ')}`,
          values,
        );
        batch = [];
        batchBytes = 0;
      };

      for await (const record of iterator) {
        rowCount++;
        let rowBytes = 0;
        const converted = validatedMapping.map((col, idx) => {
          const val = coerceCsvValue(record.fields[col.sourceIndex] ?? '', col, record.rowNumber);
          if (val === null) emptyCounts[idx]++;
          rowBytes += 4 + (typeof val === 'string' ? Buffer.byteLength(val) : 1);
          return val;
        });
        if (batch.length && batchBytes + rowBytes > maxBatchBytes) await flushBatch();
        batch.push(converted);
        batchBytes += rowBytes;
        if (batch.length >= batchSize || batchBytes >= maxBatchBytes) {
          await flushBatch();
        }
      }
      await flushBatch();

      if (rowCount === 0) {
        throw new CsvValidationError('no_data_rows', 'CSV contains headers but zero data rows.');
      }

      const authorIdent = quoteIdent(project.author_role);
      const readerIdent = quoteIdent(project.reader_role);
      await client.query(`GRANT SELECT ON ${schemaIdent}.${tableIdent} TO ${authorIdent}, ${readerIdent}`);

      const datasetId = existingDataset ? existingDataset.id : `ds_${randomBytes(8).toString('hex')}`;
      const columnsMeta = validatedMapping.map((col, idx) => ({
        name: col.columnName,
        sourceName: headerFields[col.sourceIndex] ?? col.sourceName,
        type: col.type,
        pgType: PG_TYPE_BY_CSV_TYPE[col.type],
        nullable: col.nullable,
        emptyCount: emptyCounts[idx],
      }));

      const datasetRow = existingDataset
        ? (
            await client.query(
              `UPDATE dp_catalog.datasets
               SET display_name = $2,
                   columns_json = $3::jsonb,
                   row_count = $4,
                   source_file_id = $5,
                   source_file_name = $6,
                   source_sha256 = $7,
                   source_size = $8,
                   import_id = $9,
                   updated_at = NOW()
               WHERE id = $1
               RETURNING *`,
              [
                datasetId,
                displayName,
                JSON.stringify(columnsMeta),
                rowCount,
                file.id,
                initialImport.file_name,
                file.sha256,
                Number(file.size),
                importId,
              ],
            )
          ).rows[0]
        : (
            await client.query(
              `INSERT INTO dp_catalog.datasets (
                id, project_id, table_name, display_name, columns_json, row_count,
                source_file_id, source_file_name, source_sha256, source_size, import_id
              ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)
              RETURNING *`,
              [
                datasetId,
                projectId,
                tableName,
                displayName,
                JSON.stringify(columnsMeta),
                rowCount,
                file.id,
                initialImport.file_name,
                file.sha256,
                Number(file.size),
                importId,
              ],
            )
          ).rows[0];

      const updatedImport = (
        await client.query(
          `UPDATE dp_catalog.dataset_imports
           SET state = 'ready',
               table_name = $3,
               display_name = $4,
               mapping_json = $5::jsonb,
               mapping_fingerprint = $6,
               commit_idempotency_key = $7,
               source_sha256 = $8,
               dataset_id = $9,
               row_count = $10,
               error = NULL,
               error_row = NULL,
               error_column = NULL,
               updated_at = NOW()
           WHERE id = $1 AND project_id = $2
           RETURNING *`,
          [
            importId,
            projectId,
            tableName,
            displayName,
            JSON.stringify(validatedMapping),
            mappingFingerprint,
            commitIdempotencyKey,
            file.sha256,
            datasetId,
            rowCount,
          ],
        )
      ).rows[0];

      return { dataset: datasetRow, importRow: updatedImport, idempotent: false };
    });

    return {
      idempotent: committed.idempotent,
      dataset: {
        id: committed.dataset.id,
        projectId: committed.dataset.project_id,
        tableName: committed.dataset.table_name,
        displayName: committed.dataset.display_name,
        columns: committed.dataset.columns_json,
        rowCount: Number(committed.dataset.row_count),
        sourceFileId: committed.dataset.source_file_id,
        sourceFileName: committed.dataset.source_file_name,
        sourceSha256: committed.dataset.source_sha256,
        sourceSize: Number(committed.dataset.source_size),
        importId: committed.dataset.import_id,
        createdAt: committed.dataset.created_at,
        updatedAt: committed.dataset.updated_at,
      },
      import: await formatProjectImportDto(committed.importRow),
    };
  } catch (error: any) {
    if (error instanceof StorageError) throw error;
    const isCsvErr = error instanceof CsvValidationError;
    const isDpErr = error instanceof DataProjectError;
    const message = isCsvErr
      ? error.message
      : isDpErr
        ? error.message
        : sanitizeAnalyticsError(error);
    const errorRow = isCsvErr ? error.row ?? null : (error as DataProjectError)?.details?.row ?? null;
    const errorCol = isCsvErr ? error.columnName ?? null : (error as DataProjectError)?.details?.columnName ?? null;

    if (!(isDpErr && error.code === 'idempotency_conflict')) {
      await analyticsQuery(
        `UPDATE dp_catalog.dataset_imports
         SET state = 'failed',
             table_name = $3,
             display_name = $4,
             mapping_json = $5::jsonb,
             mapping_fingerprint = $6,
             error = $7,
             error_row = $8,
             error_column = $9,
             updated_at = NOW()
         WHERE id = $1 AND project_id = $2 AND state <> 'ready'`,
        [
          importId,
          projectId,
          tableName,
          displayName,
          JSON.stringify(validatedMapping),
          mappingFingerprint,
          message.slice(0, 500),
          errorRow,
          errorCol,
        ],
      ).catch(() => {});
    }

    if (isCsvErr) {
      throw new DataProjectError(error.code, error.message, 400, false, {
        row: error.row,
        column: error.column,
        columnName: error.columnName,
      });
    }
    if (isDpErr) throw error;
    throw new DataProjectError('import_commit_failed', message, 400);
  } finally {
    await iterator.return(undefined);
  }
}
