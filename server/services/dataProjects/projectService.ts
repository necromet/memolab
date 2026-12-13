import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { getOne } from '../../db/pg';
import {
  analyticsQuery,
  requireDataProjects,
  withAnalyticsTransaction,
} from '../../db/dataProjects';
import {
  decryptEncryptedDatabasePassword,
  encryptDatabasePassword,
} from '../databaseConnectionService';
import {
  closeProjectScopedPools,
  DataProjectError,
  getOrCreateScopedAnalyticsPool,
  quoteIdent,
  sanitizeAnalyticsError,
} from './config';
import { validateProjectSelectSql } from './sqlValidation';

export interface DataProjectDto {
  id: string;
  displayName: string;
  description: string;
  schemaName: string;
  provisioningState: 'provisioning' | 'ready' | 'failed';
  provisioningError: string | null;
  datasetCount: number;
  viewCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DataProjectRow {
  id: string;
  display_name: string;
  description: string;
  schema_name: string;
  author_role: string;
  author_password_encrypted: string;
  reader_role: string;
  reader_password_encrypted: string;
  provisioning_state: 'provisioning' | 'ready' | 'failed';
  provisioning_error: string | null;
  idempotency_key: string | null;
  created_at: string;
  updated_at: string;
}

const SAFE_PG_ROLE_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const SAFE_PASSWORD_RE = /^[A-Za-z0-9_-]{24,128}$/;

export function normalizeProjectDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new DataProjectError('invalid_name', 'Project name is required.', 400);
  }
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length < 1 || normalized.length > 120) {
    throw new DataProjectError('invalid_name', 'Project name must be between 1 and 120 characters.', 400);
  }
  return normalized;
}

export function normalizeProjectDescription(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new DataProjectError('invalid_description', 'Project description must be text.', 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length > 2000) {
    throw new DataProjectError('invalid_description', 'Project description must be 2,000 characters or fewer.', 400);
  }
  return trimmed;
}

function projectDto(row: any): DataProjectDto {
  return {
    id: row.id,
    displayName: row.display_name,
    description: row.description || '',
    schemaName: row.schema_name,
    provisioningState: row.provisioning_state,
    provisioningError: row.provisioning_error || null,
    datasetCount: Number(row.dataset_count ?? 0),
    viewCount: Number(row.view_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function provisionSchemaAndRoles(
  client: pg.PoolClient,
  row: Pick<DataProjectRow, 'schema_name' | 'author_role' | 'author_password_encrypted' | 'reader_role' | 'reader_password_encrypted'>,
): Promise<void> {
  const schemaIdent = quoteIdent(row.schema_name);
  const authorIdent = quoteIdent(row.author_role);
  const readerIdent = quoteIdent(row.reader_role);

  if (!SAFE_PG_ROLE_RE.test(row.author_role) || !SAFE_PG_ROLE_RE.test(row.reader_role)) {
    throw new DataProjectError('invalid_identifier', 'Invalid project role identifier.', 500);
  }

  const authorPassword = decryptEncryptedDatabasePassword(row.author_password_encrypted);
  const readerPassword = decryptEncryptedDatabasePassword(row.reader_password_encrypted);
  if (!SAFE_PASSWORD_RE.test(authorPassword) || !SAFE_PASSWORD_RE.test(readerPassword)) {
    throw new DataProjectError('invalid_credential', 'Stored project credential has an unexpected format.', 500);
  }

  await client.query('SET LOCAL statement_timeout = 10000');

  for (const [role, password] of [
    [row.author_role, authorPassword],
    [row.reader_role, readerPassword],
  ] as const) {
    const quotedRole = quoteIdent(role);
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
          CREATE ROLE ${quotedRole} WITH LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
        ELSE
          ALTER ROLE ${quotedRole} WITH LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
        END IF;
      END
      $$;
    `);
  }

  await client.query(`CREATE SCHEMA IF NOT EXISTS ${schemaIdent}`);
  await client.query(`REVOKE ALL ON SCHEMA ${schemaIdent} FROM PUBLIC`);
  await client.query(`GRANT USAGE, CREATE ON SCHEMA ${schemaIdent} TO ${authorIdent}`);
  await client.query(`GRANT USAGE ON SCHEMA ${schemaIdent} TO ${readerIdent}`);
  await client.query(`
    DO $$
    BEGIN
      EXECUTE 'REVOKE ALL ON SCHEMA public FROM ${authorIdent}, ${readerIdent}';
    EXCEPTION
      WHEN insufficient_privilege THEN NULL;
    END
    $$;
  `);
}

export async function listProjects(): Promise<DataProjectDto[]> {
  await requireDataProjects();
  const res = await analyticsQuery(`
    SELECT p.id, p.display_name, p.description, p.schema_name, p.provisioning_state,
      p.provisioning_error, p.created_at, p.updated_at,
      (SELECT COUNT(*)::int FROM dp_catalog.datasets d WHERE d.project_id = p.id) AS dataset_count,
      (SELECT COUNT(*)::int FROM dp_catalog.saved_views v WHERE v.project_id = p.id AND v.status = 'ready') AS view_count
    FROM dp_catalog.projects p
    ORDER BY p.created_at DESC, p.id DESC
  `);
  return res.rows.map(projectDto);
}

export async function getProjectRow(projectId: string, requireReady = false): Promise<DataProjectRow> {
  await requireDataProjects();
  if (!/^dp_[a-f0-9]{16}$/.test(projectId)) {
    throw new DataProjectError('project_not_found', 'Data project not found.', 404);
  }
  const res = await analyticsQuery<DataProjectRow>('SELECT * FROM dp_catalog.projects WHERE id = $1', [projectId]);
  const row = res.rows[0];
  if (!row) {
    throw new DataProjectError('project_not_found', 'Data project not found.', 404);
  }
  if (requireReady && row.provisioning_state !== 'ready') {
    throw new DataProjectError(
      'project_not_ready',
      'Data project provisioning is incomplete. Retry provisioning before accessing project data.',
      409,
      true,
    );
  }
  return row;
}

export async function getProjectDto(projectId: string): Promise<DataProjectDto> {
  await requireDataProjects();
  if (!/^dp_[a-f0-9]{16}$/.test(projectId)) {
    throw new DataProjectError('project_not_found', 'Data project not found.', 404);
  }
  const res = await analyticsQuery(
    `SELECT p.id, p.display_name, p.description, p.schema_name, p.provisioning_state,
      p.provisioning_error, p.created_at, p.updated_at,
      (SELECT COUNT(*)::int FROM dp_catalog.datasets d WHERE d.project_id = p.id) AS dataset_count,
      (SELECT COUNT(*)::int FROM dp_catalog.saved_views v WHERE v.project_id = p.id AND v.status = 'ready') AS view_count
     FROM dp_catalog.projects p
     WHERE p.id = $1`,
    [projectId],
  );
  if (!res.rows[0]) {
    throw new DataProjectError('project_not_found', 'Data project not found.', 404);
  }
  return projectDto(res.rows[0]);
}

export async function createProject(input: {
  displayName: unknown;
  description?: unknown;
  idempotencyKey?: unknown;
}): Promise<{ project: DataProjectDto; created: boolean }> {
  await requireDataProjects();
  const displayName = normalizeProjectDisplayName(input.displayName);
  const description = normalizeProjectDescription(input.description);
  const idempotencyKey =
    typeof input.idempotencyKey === 'string' && /^[\w-]{1,120}$/.test(input.idempotencyKey.trim())
      ? input.idempotencyKey.trim()
      : null;

  // Stage metadata first so interrupted provisioning remains visible and recoverable.
  const staged = await withAnalyticsTransaction(async (client) => {
    if (idempotencyKey) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `dp_create:${idempotencyKey}`,
      ]);
      const existing = (
        await client.query<DataProjectRow>('SELECT * FROM dp_catalog.projects WHERE idempotency_key = $1', [
          idempotencyKey,
        ])
      ).rows[0];
      if (existing) {
        if (existing.display_name !== displayName) {
          throw new DataProjectError(
            'idempotency_conflict',
            'This creation request key already belongs to another project name.',
            409,
          );
        }
        return { row: existing, existed: true };
      }
    }

    const suffix = randomBytes(8).toString('hex');
    const id = `dp_${suffix}`;
    const schemaName = `dp_proj_${suffix}`;
    const authorRole = `dp_author_${suffix}`;
    const readerRole = `dp_reader_${suffix}`;
    const authorPassword = randomBytes(24).toString('base64url');
    const readerPassword = randomBytes(24).toString('base64url');

    const inserted = (
      await client.query<DataProjectRow>(
        `INSERT INTO dp_catalog.projects (
          id, display_name, description, schema_name,
          author_role, author_password_encrypted,
          reader_role, reader_password_encrypted,
          provisioning_state, idempotency_key
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'provisioning', $9)
        RETURNING *`,
        [
          id,
          displayName,
          description,
          schemaName,
          authorRole,
          encryptDatabasePassword(authorPassword),
          readerRole,
          encryptDatabasePassword(readerPassword),
          idempotencyKey,
        ],
      )
    ).rows[0];

    return { row: inserted, existed: false };
  });

  if (staged.existed && staged.row.provisioning_state === 'ready') {
    return { project: await getProjectDto(staged.row.id), created: false };
  }

  try {
    await withAnalyticsTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `dp_provision:${staged.row.id}`,
      ]);
      await provisionSchemaAndRoles(client, staged.row);
      await client.query(
        `UPDATE dp_catalog.projects
         SET provisioning_state = 'ready', provisioning_error = NULL, updated_at = NOW()
         WHERE id = $1`,
        [staged.row.id],
      );
    });
    closeProjectScopedPools(staged.row.id);
    return { project: await getProjectDto(staged.row.id), created: !staged.existed };
  } catch (error: any) {
    const safeMsg = sanitizeAnalyticsError(error);
    await analyticsQuery(
      `UPDATE dp_catalog.projects
       SET provisioning_state = 'failed', provisioning_error = $2, updated_at = NOW()
       WHERE id = $1`,
      [staged.row.id, safeMsg],
    ).catch(() => {});
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('provisioning_failed', `Could not provision project schema: ${safeMsg}`, 500, true);
  }
}

export async function retryProvisionProject(projectId: string): Promise<DataProjectDto> {
  const row = await getProjectRow(projectId, false);
  if (row.provisioning_state === 'ready') {
    return getProjectDto(projectId);
  }
  try {
    await withAnalyticsTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dp_provision:${row.id}`]);
      await provisionSchemaAndRoles(client, row);
      await client.query(
        `UPDATE dp_catalog.projects
         SET provisioning_state = 'ready', provisioning_error = NULL, updated_at = NOW()
         WHERE id = $1`,
        [row.id],
      );
    });
    closeProjectScopedPools(row.id);
    return getProjectDto(row.id);
  } catch (error: any) {
    const safeMsg = sanitizeAnalyticsError(error);
    await analyticsQuery(
      `UPDATE dp_catalog.projects
       SET provisioning_state = 'failed', provisioning_error = $2, updated_at = NOW()
       WHERE id = $1`,
      [row.id, safeMsg],
    ).catch(() => {});
    throw new DataProjectError('provisioning_failed', `Retry provisioning failed: ${safeMsg}`, 500, true);
  }
}

async function verifyRestrictedRole(client: pg.PoolClient): Promise<void> {
  const res = await client.query(
    'SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = current_user',
  );
  const role = res.rows[0];
  if (!role || role.rolsuper || role.rolcreaterole || role.rolcreatedb || role.rolbypassrls || role.rolreplication) {
    throw new DataProjectError(
      'unsafe_role',
      'Project SQL execution requires a restricted PostgreSQL role without privileged cluster attributes.',
      500,
    );
  }
}

export async function withScopedProjectClient<T>(
  project: DataProjectRow,
  mode: 'author' | 'reader',
  fn: (client: pg.PoolClient) => Promise<T>,
  options: { readOnly?: boolean; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const role = mode === 'author' ? project.author_role : project.reader_role;
  const encrypted = mode === 'author' ? project.author_password_encrypted : project.reader_password_encrypted;
  const password = decryptEncryptedDatabasePassword(encrypted);
  const { pool, verified, markVerified } = getOrCreateScopedAnalyticsPool(`${project.id}:${mode}`, {
    user: role,
    password,
  });

  options.signal?.throwIfAborted();
  const client = await pool.connect();
  const cancel = () => {
    const pid = (client as any).processID;
    if (pid) {
      void pool.query('SELECT pg_cancel_backend($1)', [pid]).catch(() => {});
    }
  };
  options.signal?.addEventListener('abort', cancel, { once: true });

  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || 15_000, 30_000));
  const schemaIdent = quoteIdent(project.schema_name);

  try {
    if (!verified) {
      await verifyRestrictedRole(client);
      markVerified();
    }
    await client.query(options.readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    await client.query(`SET LOCAL statement_timeout = ${Math.trunc(timeoutMs)}`);
    await client.query(`SET LOCAL search_path = ${schemaIdent}`);
    const result = await fn(client);
    if (options.readOnly) {
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
    }
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', cancel);
    client.release();
  }
}

export async function getProjectDatasets(projectId: string) {
  await getProjectRow(projectId, false);
  const res = await analyticsQuery(
    `SELECT id, project_id, table_name, display_name, columns_json, row_count,
            source_file_id, source_file_name, source_sha256, source_size, import_id,
            created_at, updated_at
     FROM dp_catalog.datasets
     WHERE project_id = $1
     ORDER BY created_at DESC, table_name ASC`,
    [projectId],
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    projectId: r.project_id,
    tableName: r.table_name,
    displayName: r.display_name,
    columns: r.columns_json,
    rowCount: Number(r.row_count),
    sourceFileId: r.source_file_id,
    sourceFileName: r.source_file_name,
    sourceSha256: r.source_sha256,
    sourceSize: Number(r.source_size),
    importId: r.import_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function getProjectSchemaBrowserInfo(projectId: string) {
  const project = await getProjectRow(projectId, true);
  return withScopedProjectClient(
    project,
    'author',
    async (client) => {
      const [tablesRes, colsRes, datasetsMeta, viewsMeta] = await Promise.all([
        client.query(
          `SELECT t.table_schema, t.table_name, t.table_type
           FROM information_schema.tables t
           WHERE t.table_schema = $1
           ORDER BY t.table_type ASC, t.table_name ASC`,
          [project.schema_name],
        ),
        client.query(
          `SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default, c.character_maximum_length
           FROM information_schema.columns c
           WHERE c.table_schema = $1
           ORDER BY c.table_name, c.ordinal_position`,
          [project.schema_name],
        ),
        analyticsQuery(
          'SELECT table_name, row_count FROM dp_catalog.datasets WHERE project_id = $1',
          [project.id],
        ),
        analyticsQuery(
          "SELECT physical_name, display_name, id, revision FROM dp_catalog.saved_views WHERE project_id = $1 AND status = 'ready'",
          [project.id],
        ),
      ]);

      const rowCounts = new Map<string, number>();
      for (const d of datasetsMeta.rows) {
        rowCounts.set(d.table_name, Number(d.row_count));
      }

      const viewsByPhysical = new Map<string, { id: string; displayName: string; revision: number }>();
      for (const v of viewsMeta.rows) {
        viewsByPhysical.set(v.physical_name, {
          id: v.id,
          displayName: v.display_name,
          revision: Number(v.revision),
        });
      }

      const colsByTable = new Map<string, any[]>();
      for (const c of colsRes.rows) {
        let list = colsByTable.get(c.table_name);
        if (!list) {
          list = [];
          colsByTable.set(c.table_name, list);
        }
        list.push({
          name: c.column_name,
          dataType: c.data_type,
          isNullable: c.is_nullable === 'YES',
          isPrimaryKey: false,
          columnDefault: c.column_default,
          characterMaximumLength: c.character_maximum_length,
        });
      }

      const tables = tablesRes.rows.map((t: any) => {
        const viewMeta = viewsByPhysical.get(t.table_name);
        return {
          schema: t.table_schema,
          name: t.table_name,
          type: t.table_type === 'VIEW' ? ('view' as const) : ('table' as const),
          displayName: viewMeta?.displayName,
          viewId: viewMeta?.id,
          viewRevision: viewMeta?.revision,
          rowCount: t.table_type === 'VIEW' ? null : (rowCounts.get(t.table_name) ?? null),
          columns: colsByTable.get(t.table_name) || [],
        };
      });

      return { schemas: [project.schema_name], tables };
    },
    { readOnly: true, timeoutMs: 8000 },
  );
}

export async function executeProjectPreviewQuery(
  projectId: string,
  sql: string,
  options: { maxRows?: number; timeoutMs?: number; signal?: AbortSignal } = {},
) {
  const config = await requireDataProjects();
  const project = await getProjectRow(projectId, true);
  const { cleanedSql } = validateProjectSelectSql(sql);

  const maxRows = Math.max(1, Math.min(Number(options.maxRows) || config.queryMaxRows, config.queryMaxRows));
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || config.queryTimeoutMs, 30_000));
  const started = Date.now();

  try {
    return await withScopedProjectClient(
      project,
      'author',
      async (client) => {
        const boundedSql = `SELECT * FROM (${cleanedSql}\n) AS __dp_preview LIMIT ${maxRows + 1}`;
        const result = await client.query(boundedSql);
        const truncated = result.rows.length > maxRows;
        const slicedRows = result.rows.slice(0, maxRows);
        const columns = (result.fields || []).map((field) => field.name);
        const flatRows = slicedRows.map((row: any) => columns.map((col) => row[col]));
        return {
          columns,
          rows: flatRows,
          rowCount: slicedRows.length,
          truncated,
          executionTime: Date.now() - started,
        };
      },
      { readOnly: true, timeoutMs, signal: options.signal },
    );
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('query_failed', sanitizeAnalyticsError(error), 400);
  }
}

export async function ensureProjectDatasetReaderGrants(project: DataProjectRow): Promise<void> {
  await withAnalyticsTransaction(async (client) => {
    const schemaIdent = quoteIdent(project.schema_name);
    const readerIdent = quoteIdent(project.reader_role);
    const datasets = await client.query(
      `SELECT d.table_name
       FROM dp_catalog.datasets d
       JOIN information_schema.tables t
         ON t.table_schema = $2 AND t.table_name = d.table_name
       WHERE d.project_id = $1`,
      [project.id, project.schema_name],
    );
    for (const row of datasets.rows) {
      await client.query(`GRANT SELECT ON ${schemaIdent}.${quoteIdent(row.table_name)} TO ${readerIdent}`);
    }
  });
}

export async function listAllReadyProjectsForNotes() {
  await requireDataProjects();
  const [projectsRes, datasetsRes, viewsRes] = await Promise.all([
    analyticsQuery(
      `SELECT id, display_name FROM dp_catalog.projects
       WHERE provisioning_state = 'ready'
       ORDER BY display_name ASC, created_at DESC`,
    ),
    analyticsQuery(
      `SELECT id, project_id, table_name, display_name, columns_json, row_count, updated_at
       FROM dp_catalog.datasets
       ORDER BY table_name ASC`,
    ),
    analyticsQuery(
      `SELECT id, project_id, display_name, columns_json, revision, updated_at
       FROM dp_catalog.saved_views
       WHERE status = 'ready'
       ORDER BY display_name ASC`,
    ),
  ]);

  const map = new Map<
    string,
    {
      id: string;
      displayName: string;
      datasets: Array<{
        id: string;
        tableName: string;
        displayName: string;
        rowCount: number;
        columns: Array<{ name: string; type: string; pgType: string; nullable: boolean }>;
        updatedAt: string;
      }>;
      views: Array<{
        id: string;
        displayName: string;
        revision: number;
        columns: Array<{ name: string; dataType?: string }>;
        updatedAt: string;
      }>;
    }
  >();

  for (const p of projectsRes.rows) {
    map.set(p.id, {
      id: p.id,
      displayName: p.display_name,
      datasets: [],
      views: [],
    });
  }

  for (const d of datasetsRes.rows) {
    const entry = map.get(d.project_id);
    if (!entry) continue;
    entry.datasets.push({
      id: d.id,
      tableName: d.table_name,
      displayName: d.display_name,
      rowCount: Number(d.row_count),
      columns: Array.isArray(d.columns_json) ? d.columns_json : [],
      updatedAt: d.updated_at,
    });
  }

  for (const v of viewsRes.rows) {
    const entry = map.get(v.project_id);
    if (!entry) continue;
    entry.views.push({
      id: v.id,
      displayName: v.display_name,
      revision: Number(v.revision),
      columns: Array.isArray(v.columns_json) ? v.columns_json : [],
      updatedAt: v.updated_at,
    });
  }

  return [...map.values()];
}

export async function executeProjectQueryForNote(
  noteId: string,
  projectId: string,
  sql: string,
  options: { maxRows?: number; timeoutMs?: number; signal?: AbortSignal } = {},
) {
  const config = await requireDataProjects();
  if (!(await getOne('SELECT id FROM notes WHERE id = $1', [noteId]))) {
    throw new DataProjectError('note_not_found', 'Note not found.', 404);
  }
  const project = await getProjectRow(projectId, true);
  const { cleanedSql } = validateProjectSelectSql(sql);

  const maxRows = Math.max(1, Math.min(Number(options.maxRows) || config.queryMaxRows, config.queryMaxRows));
  const timeoutMs = Math.max(1000, Math.min(Number(options.timeoutMs) || config.queryTimeoutMs, 30_000));
  const started = Date.now();

  const runAsReader = () =>
    withScopedProjectClient(
      project,
      'reader',
      async (client) => {
        const boundedSql = `SELECT * FROM (${cleanedSql}\n) AS __dp_note_query LIMIT ${maxRows + 1}`;
        const result = await client.query(boundedSql);
        const truncated = result.rows.length > maxRows;
        const slicedRows = result.rows.slice(0, maxRows);
        const columns = (result.fields || []).map((field) => field.name);
        const flatRows = slicedRows.map((row: any) => columns.map((col) => row[col]));
        return {
          columns,
          rows: flatRows,
          rowCount: slicedRows.length,
          truncated,
          executionTime: Date.now() - started,
        };
      },
      { readOnly: true, timeoutMs, signal: options.signal },
    );

  let resultData: Awaited<ReturnType<typeof runAsReader>>;
  try {
    try {
      resultData = await runAsReader();
    } catch (error: any) {
      if (error?.code === '42501') {
        await ensureProjectDatasetReaderGrants(project);
        resultData = await runAsReader();
      } else {
        throw error;
      }
    }
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('query_failed', sanitizeAnalyticsError(error), 400);
  }

  const payloadBytes = Buffer.byteLength(
    JSON.stringify({
      columns: resultData.columns,
      rows: resultData.rows,
      projectName: project.display_name,
    }),
    'utf8',
  );
  if (payloadBytes > config.notePayloadMaxBytes) {
    throw new DataProjectError(
      'result_too_large',
      `The query result is ${Math.ceil(payloadBytes / 1024)} KiB, which exceeds the ${Math.floor(config.notePayloadMaxBytes / 1024)} KiB note snapshot limit. Aggregate rows or lower LIMIT.`,
      413,
    );
  }

  return {
    projectId: project.id,
    projectName: project.display_name,
    columns: resultData.columns,
    rows: resultData.rows,
    rowCount: resultData.rowCount,
    truncated: resultData.truncated,
    executionTime: resultData.executionTime,
    refreshedAt: new Date().toISOString(),
  };
}
