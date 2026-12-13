import { randomBytes } from 'node:crypto';
import { getAll, getOne } from '../../db/pg';
import {
  analyticsQuery,
  requireDataProjects,
  withAnalyticsTransaction,
} from '../../db/dataProjects';
import { getNoteDocument } from '@memolab/ui/note-document-data';
import { DataProjectError, quoteIdent, sanitizeAnalyticsError } from './config';
import { getProjectRow, withScopedProjectClient } from './projectService';
import { validateProjectSelectSql } from './sqlValidation';

export interface SavedViewColumn {
  name: string;
  dataType: string;
  dataTypeId: number;
}

export interface SavedViewDto {
  id: string;
  projectId: string;
  displayName: string;
  physicalName: string;
  sql: string;
  columns: SavedViewColumn[];
  revision: number;
  status: 'staging' | 'ready' | 'failed';
  createdAt: string;
  updatedAt: string;
}

function viewDto(row: any): SavedViewDto {
  return {
    id: row.id,
    projectId: row.project_id,
    displayName: row.display_name,
    physicalName: row.physical_name,
    sql: row.sql_text,
    columns: Array.isArray(row.columns_json) ? row.columns_json : [],
    revision: Number(row.revision),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeViewDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new DataProjectError('invalid_name', 'View name is required.', 400);
  }
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length < 1 || normalized.length > 120) {
    throw new DataProjectError('invalid_name', 'View name must be between 1 and 120 characters.', 400);
  }
  return normalized;
}

function columnTypeGroup(dataType: string): 'numeric' | 'boolean' | 'date' | 'text' {
  const lower = dataType.toLowerCase();
  if (
    lower.includes('int') ||
    lower.includes('numeric') ||
    lower.includes('decimal') ||
    lower.includes('double') ||
    lower.includes('real') ||
    lower.includes('float')
  ) {
    return 'numeric';
  }
  if (lower.includes('bool')) return 'boolean';
  if (lower.includes('date') || lower.includes('time')) return 'date';
  return 'text';
}

async function probeSelectColumns(
  project: Awaited<ReturnType<typeof getProjectRow>>,
  cleanedSql: string,
): Promise<SavedViewColumn[]> {
  return withScopedProjectClient(
    project,
    'author',
    async (client) => {
      const probe = await client.query(`SELECT * FROM (${cleanedSql}\n) AS __dp_view_probe LIMIT 0`);
      const fields = probe.fields || [];
      if (fields.length === 0) {
        throw new DataProjectError('empty_columns', 'A saved view must return at least one column.', 400);
      }
      const seen = new Set<string>();
      const typeIds = [...new Set(fields.map((f) => f.dataTypeID).filter((id) => Number.isInteger(id) && id > 0))];
      const typeNames = new Map<number, string>();
      if (typeIds.length > 0) {
        const typeRes = await client.query(
          'SELECT oid, pg_catalog.format_type(oid, NULL) AS type_name FROM pg_type WHERE oid = ANY($1::oid[])',
          [typeIds],
        );
        for (const r of typeRes.rows) {
          typeNames.set(Number(r.oid), r.type_name);
        }
      }
      return fields.map((field) => {
        if (seen.has(field.name)) {
          throw new DataProjectError(
            'duplicate_column',
            `Duplicate output column "${field.name}". Alias duplicate columns in your SELECT statement.`,
            400,
          );
        }
        seen.add(field.name);
        return {
          name: field.name,
          dataType: typeNames.get(field.dataTypeID) || 'unknown',
          dataTypeId: field.dataTypeID,
        };
      });
    },
    { readOnly: true, timeoutMs: 10_000 },
  );
}

async function findNotesReferencingView(viewId: string): Promise<Array<{ noteId: string; title: string; usedColumns: string[] }>> {
  let rows: any[] = [];
  try {
    rows = await getAll('SELECT id, title, blocks_json FROM notes WHERE blocks_json LIKE $1', [`%${viewId}%`]);
  } catch {
    return [];
  }
  const refs: Array<{ noteId: string; title: string; usedColumns: string[] }> = [];
  for (const row of rows) {
    let parsed: any;
    try {
      parsed = typeof row.blocks_json === 'string' ? JSON.parse(row.blocks_json) : row.blocks_json;
    } catch {
      continue;
    }
    const doc = getNoteDocument(parsed);
    const usedCols = new Set<string>();
    let found = false;
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (
        (node.type === 'sqlCell' || node.type === 'evidenceCell') &&
        node.attrs?.sourceKind === 'data-project-view' &&
        node.attrs?.viewId === viewId
      ) {
        found = true;
        if (typeof node.attrs.xAxis === 'string' && node.attrs.xAxis) usedCols.add(node.attrs.xAxis);
        if (Array.isArray(node.attrs.yAxes)) {
          for (const col of node.attrs.yAxes) {
            if (typeof col === 'string' && col) usedCols.add(col);
          }
        }
      }
      if (Array.isArray(node.content)) node.content.forEach(visit);
    };
    visit(doc);
    if (found) {
      refs.push({ noteId: row.id, title: row.title || 'Untitled', usedColumns: [...usedCols] });
    }
  }
  return refs;
}

function detectBreakingSchemaChange(
  previousColumns: SavedViewColumn[],
  nextColumns: SavedViewColumn[],
): {
  breakingForNotes: boolean;
  requiresRecreate: boolean;
  missingColumns: string[];
  changedColumns: string[];
} {
  const nextByName = new Map(nextColumns.map((c, idx) => [c.name, { col: c, idx }]));
  const missingColumns: string[] = [];
  const changedColumns: string[] = [];
  let requiresRecreate = false;

  for (let i = 0; i < previousColumns.length; i++) {
    const prev = previousColumns[i];
    const nextEntry = nextByName.get(prev.name);
    if (!nextEntry) {
      missingColumns.push(prev.name);
      requiresRecreate = true;
      continue;
    }
    if (nextEntry.idx !== i) {
      requiresRecreate = true;
    }
    if (prev.dataType !== nextEntry.col.dataType) {
      requiresRecreate = true;
      if (columnTypeGroup(prev.dataType) !== columnTypeGroup(nextEntry.col.dataType)) {
        changedColumns.push(`${prev.name} (${prev.dataType} -> ${nextEntry.col.dataType})`);
      }
    }
  }

  return {
    breakingForNotes: missingColumns.length > 0 || changedColumns.length > 0 || requiresRecreate,
    requiresRecreate,
    missingColumns,
    changedColumns,
  };
}

export async function listProjectViews(projectId: string): Promise<SavedViewDto[]> {
  await getProjectRow(projectId, false);
  const res = await analyticsQuery(
    `SELECT * FROM dp_catalog.saved_views
     WHERE project_id = $1 AND status = 'ready'
     ORDER BY updated_at DESC, display_name ASC`,
    [projectId],
  );
  return res.rows.map(viewDto);
}

export async function getProjectView(projectId: string, viewId: string): Promise<SavedViewDto> {
  await getProjectRow(projectId, false);
  const res = await analyticsQuery(
    "SELECT * FROM dp_catalog.saved_views WHERE project_id = $1 AND id = $2 AND status = 'ready'",
    [projectId, viewId],
  );
  if (!res.rows[0]) {
    throw new DataProjectError('view_not_found', 'Saved view not found.', 404);
  }
  return viewDto(res.rows[0]);
}

export async function createProjectView(
  projectId: string,
  input: { displayName: unknown; sql: unknown },
): Promise<SavedViewDto> {
  await requireDataProjects();
  const project = await getProjectRow(projectId, true);
  const displayName = normalizeViewDisplayName(input.displayName);
  const { cleanedSql } = validateProjectSelectSql(String(input.sql || ''));

  let probedColumns: SavedViewColumn[];
  try {
    probedColumns = await probeSelectColumns(project, cleanedSql);
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('invalid_view_sql', sanitizeAnalyticsError(error), 400);
  }

  const suffix = randomBytes(8).toString('hex');
  const viewId = `vw_${suffix}`;
  const physicalName = `v_${suffix}`;
  const revisionId = `vr_${randomBytes(8).toString('hex')}`;

  await withAnalyticsTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dp_view_proj:${projectId}`]);
    const nameCollision = (
      await client.query(
        "SELECT id FROM dp_catalog.saved_views WHERE project_id = $1 AND LOWER(display_name) = LOWER($2) AND status <> 'failed'",
        [projectId, displayName],
      )
    ).rows[0];
    if (nameCollision) {
      throw new DataProjectError(
        'duplicate_view_name',
        `A view named "${displayName}" already exists in this project.`,
        409,
      );
    }

    await client.query(
      `INSERT INTO dp_catalog.saved_views (
        id, project_id, display_name, physical_name, sql_text, columns_json, revision, status
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 0, 'staging')`,
      [viewId, projectId, displayName, physicalName, cleanedSql, JSON.stringify(probedColumns)],
    );
    await client.query(
      `INSERT INTO dp_catalog.saved_view_revisions (
        id, view_id, project_id, revision, display_name, sql_text, columns_json, status
      ) VALUES ($1, $2, $3, 1, $4, $5, $6::jsonb, 'staged')`,
      [revisionId, viewId, projectId, displayName, cleanedSql, JSON.stringify(probedColumns)],
    );
  });

  const schemaIdent = quoteIdent(project.schema_name);
  const viewIdent = quoteIdent(physicalName);
  const readerIdent = quoteIdent(project.reader_role);

  try {
    await withScopedProjectClient(
      project,
      'author',
      async (client) => {
        await client.query(`CREATE OR REPLACE VIEW ${schemaIdent}.${viewIdent} AS ${cleanedSql}`);
        await client.query(`GRANT SELECT ON ${schemaIdent}.${viewIdent} TO ${readerIdent}`);
      },
      { readOnly: false, timeoutMs: 15_000 },
    );

    await withScopedProjectClient(
      project,
      'reader',
      async (client) => {
        await client.query(`SELECT * FROM ${schemaIdent}.${viewIdent} LIMIT 0`);
      },
      { readOnly: true, timeoutMs: 5_000 },
    );

    const activated = await withAnalyticsTransaction(async (client) => {
      await client.query(
        `UPDATE dp_catalog.saved_view_revisions
         SET status = 'active', activated_at = NOW()
         WHERE id = $1`,
        [revisionId],
      );
      return (
        await client.query(
          `UPDATE dp_catalog.saved_views
           SET status = 'ready', revision = 1, sql_text = $2, columns_json = $3::jsonb, error = NULL, updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [viewId, cleanedSql, JSON.stringify(probedColumns)],
        )
      ).rows[0];
    });

    return viewDto(activated);
  } catch (error: any) {
    const safeMsg = sanitizeAnalyticsError(error);
    await withAnalyticsTransaction(async (client) => {
      await client.query(
        "UPDATE dp_catalog.saved_view_revisions SET status = 'failed', error = $2 WHERE id = $1",
        [revisionId, safeMsg],
      );
      await client.query(
        "UPDATE dp_catalog.saved_views SET status = 'failed', error = $2, updated_at = NOW() WHERE id = $1",
        [viewId, safeMsg],
      );
    }).catch(() => {});

    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('view_create_failed', `Could not create saved view: ${safeMsg}`, 400);
  }
}

export async function updateProjectView(
  projectId: string,
  viewId: string,
  input: { displayName?: unknown; sql: unknown; expectedRevision: unknown },
): Promise<SavedViewDto> {
  await requireDataProjects();
  const project = await getProjectRow(projectId, true);
  const expectedRevision = Number(input.expectedRevision);
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw new DataProjectError('invalid_revision', 'Provide expectedRevision when saving view changes.', 400);
  }

  const { cleanedSql } = validateProjectSelectSql(String(input.sql || ''));
  let probedColumns: SavedViewColumn[];
  try {
    probedColumns = await probeSelectColumns(project, cleanedSql);
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('invalid_view_sql', sanitizeAnalyticsError(error), 400);
  }

  const noteRefs = await findNotesReferencingView(viewId);

  const staged = await withAnalyticsTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dp_view:${viewId}`]);
    const current = (
      await client.query(
        "SELECT * FROM dp_catalog.saved_views WHERE project_id = $1 AND id = $2 AND status = 'ready' FOR UPDATE",
        [projectId, viewId],
      )
    ).rows[0];

    if (!current) {
      throw new DataProjectError('view_not_found', 'Saved view not found.', 404);
    }
    if (Number(current.revision) !== expectedRevision) {
      throw new DataProjectError(
        'stale_view_revision',
        `This view was updated to revision ${current.revision}. Reload it before saving changes.`,
        409,
        false,
        { currentRevision: Number(current.revision) },
      );
    }

    const nextDisplayName =
      input.displayName !== undefined ? normalizeViewDisplayName(input.displayName) : current.display_name;

    if (nextDisplayName.toLowerCase() !== String(current.display_name).toLowerCase()) {
      const nameCollision = (
        await client.query(
          "SELECT id FROM dp_catalog.saved_views WHERE project_id = $1 AND LOWER(display_name) = LOWER($2) AND id <> $3 AND status <> 'failed'",
          [projectId, nextDisplayName, viewId],
        )
      ).rows[0];
      if (nameCollision) {
        throw new DataProjectError(
          'duplicate_view_name',
          `A view named "${nextDisplayName}" already exists in this project.`,
          409,
        );
      }
    }

    const prevColumns: SavedViewColumn[] = Array.isArray(current.columns_json) ? current.columns_json : [];
    const schemaDiff = detectBreakingSchemaChange(prevColumns, probedColumns);

    if (noteRefs.length > 0 && schemaDiff.breakingForNotes) {
      const reasons: string[] = [];
      if (schemaDiff.missingColumns.length > 0) {
        reasons.push(`removed or renamed columns: ${schemaDiff.missingColumns.join(', ')}`);
      }
      if (schemaDiff.changedColumns.length > 0) {
        reasons.push(`changed column types: ${schemaDiff.changedColumns.join(', ')}`);
      }
      if (reasons.length === 0 && schemaDiff.requiresRecreate) {
        reasons.push('changed output column order or types');
      }
      throw new DataProjectError(
        'view_schema_breaking_change',
        `Cannot update "${current.display_name}" in place because it is used by ${noteRefs.length} note${noteRefs.length === 1 ? '' : 's'} and ${reasons.join('; ')}. Save this SQL as a new view instead.`,
        409,
        false,
        {
          missingColumns: schemaDiff.missingColumns,
          changedColumns: schemaDiff.changedColumns,
          noteCount: noteRefs.length,
        },
      );
    }

    const nextRevision = Number(current.revision) + 1;
    const revisionId = `vr_${randomBytes(8).toString('hex')}`;
    await client.query(
      `INSERT INTO dp_catalog.saved_view_revisions (
        id, view_id, project_id, revision, display_name, sql_text, columns_json, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'staged')
      ON CONFLICT (view_id, revision) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        sql_text = EXCLUDED.sql_text,
        columns_json = EXCLUDED.columns_json,
        status = 'staged',
        error = NULL,
        created_at = NOW(),
        activated_at = NULL`,
      [revisionId, viewId, projectId, nextRevision, nextDisplayName, cleanedSql, JSON.stringify(probedColumns)],
    );

    return {
      current,
      revisionId,
      nextRevision,
      nextDisplayName,
      requiresRecreate: schemaDiff.requiresRecreate,
    };
  });

  const schemaIdent = quoteIdent(project.schema_name);
  const viewIdent = quoteIdent(staged.current.physical_name);
  const readerIdent = quoteIdent(project.reader_role);

  try {
    await withScopedProjectClient(
      project,
      'author',
      async (client) => {
        if (staged.requiresRecreate) {
          await client.query(`DROP VIEW IF EXISTS ${schemaIdent}.${viewIdent}`);
          await client.query(`CREATE VIEW ${schemaIdent}.${viewIdent} AS ${cleanedSql}`);
        } else {
          await client.query(`CREATE OR REPLACE VIEW ${schemaIdent}.${viewIdent} AS ${cleanedSql}`);
        }
        await client.query(`GRANT SELECT ON ${schemaIdent}.${viewIdent} TO ${readerIdent}`);
      },
      { readOnly: false, timeoutMs: 15_000 },
    );

    await withScopedProjectClient(
      project,
      'reader',
      async (client) => {
        await client.query(`SELECT * FROM ${schemaIdent}.${viewIdent} LIMIT 0`);
      },
      { readOnly: true, timeoutMs: 5_000 },
    );

    const activated = await withAnalyticsTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`dp_view:${viewId}`]);
      await client.query(
        "UPDATE dp_catalog.saved_view_revisions SET status = 'superseded' WHERE view_id = $1 AND status = 'active'",
        [viewId],
      );
      await client.query(
        "UPDATE dp_catalog.saved_view_revisions SET status = 'active', activated_at = NOW() WHERE id = $1",
        [staged.revisionId],
      );
      const updated = (
        await client.query(
          `UPDATE dp_catalog.saved_views
           SET display_name = $3, sql_text = $4, columns_json = $5::jsonb, revision = $6, updated_at = NOW()
           WHERE id = $1 AND project_id = $2 AND revision = $7
           RETURNING *`,
          [
            viewId,
            projectId,
            staged.nextDisplayName,
            cleanedSql,
            JSON.stringify(probedColumns),
            staged.nextRevision,
            expectedRevision,
          ],
        )
      ).rows[0];
      if (!updated) {
        throw new DataProjectError('stale_view_revision', 'View revision changed concurrently during activation.', 409);
      }
      return updated;
    });

    return viewDto(activated);
  } catch (error: any) {
    const safeMsg = sanitizeAnalyticsError(error);
    await analyticsQuery(
      "UPDATE dp_catalog.saved_view_revisions SET status = 'failed', error = $2 WHERE id = $1",
      [staged.revisionId, safeMsg],
    ).catch(() => {});

    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('view_update_failed', `Could not update saved view: ${safeMsg}`, 400);
  }
}

export async function listAllReadyViewsForNotes() {
  await requireDataProjects();
  const res = await analyticsQuery(
    `SELECT v.id, v.project_id, v.display_name, v.columns_json, v.revision, v.updated_at,
            p.display_name AS project_display_name
     FROM dp_catalog.saved_views v
     JOIN dp_catalog.projects p ON p.id = v.project_id
     WHERE p.provisioning_state = 'ready' AND v.status = 'ready'
     ORDER BY p.display_name ASC, v.display_name ASC`,
  );

  const projects = new Map<
    string,
    {
      id: string;
      displayName: string;
      views: Array<{
        id: string;
        projectId: string;
        displayName: string;
        columns: SavedViewColumn[];
        revision: number;
        updatedAt: string;
      }>;
    }
  >();

  for (const row of res.rows) {
    let project = projects.get(row.project_id);
    if (!project) {
      project = {
        id: row.project_id,
        displayName: row.project_display_name,
        views: [],
      };
      projects.set(row.project_id, project);
    }
    project.views.push({
      id: row.id,
      projectId: row.project_id,
      displayName: row.display_name,
      columns: Array.isArray(row.columns_json) ? row.columns_json : [],
      revision: Number(row.revision),
      updatedAt: row.updated_at,
    });
  }

  return [...projects.values()];
}

export async function getManagedViewStatus(projectId: string, viewId: string) {
  await requireDataProjects();
  const res = await analyticsQuery(
    `SELECT v.id, v.project_id, v.display_name, v.revision, v.status, p.display_name AS project_display_name, p.provisioning_state
     FROM dp_catalog.saved_views v
     JOIN dp_catalog.projects p ON p.id = v.project_id
     WHERE v.project_id = $1 AND v.id = $2`,
    [projectId, viewId],
  );
  const row = res.rows[0];
  if (!row || row.provisioning_state !== 'ready' || row.status !== 'ready') {
    return { exists: false as const };
  }
  return {
    exists: true as const,
    projectId: row.project_id,
    projectName: row.project_display_name,
    viewId: row.id,
    viewName: row.display_name,
    revision: Number(row.revision),
  };
}

export async function queryManagedViewForNote(
  noteId: string,
  projectId: string,
  viewId: string,
  signal?: AbortSignal,
) {
  const config = await requireDataProjects();
  if (!(await getOne('SELECT id FROM notes WHERE id = $1', [noteId]))) {
    throw new DataProjectError('note_not_found', 'Note not found.', 404);
  }
  const project = await getProjectRow(projectId, true);
  const viewRes = await analyticsQuery(
    "SELECT * FROM dp_catalog.saved_views WHERE project_id = $1 AND id = $2 AND status = 'ready'",
    [projectId, viewId],
  );
  const view = viewRes.rows[0];
  if (!view) {
    throw new DataProjectError('view_not_found', 'Saved database view no longer exists.', 404);
  }

  const schemaIdent = quoteIdent(project.schema_name);
  const viewIdent = quoteIdent(view.physical_name);
  const maxRows = config.queryMaxRows;
  const started = Date.now();

  let resultData: {
    columns: string[];
    rows: any[][];
    rowCount: number;
    truncated: boolean;
    executionTime: number;
  };

  try {
    resultData = await withScopedProjectClient(
      project,
      'reader',
      async (client) => {
        const res = await client.query(`SELECT * FROM ${schemaIdent}.${viewIdent} LIMIT ${maxRows + 1}`);
        const truncated = res.rows.length > maxRows;
        const slicedRows = res.rows.slice(0, maxRows);
        const columns = (res.fields || []).map((field) => field.name);
        const flatRows = slicedRows.map((row: any) => columns.map((col) => row[col]));
        return {
          columns,
          rows: flatRows,
          rowCount: slicedRows.length,
          truncated,
          executionTime: Date.now() - started,
        };
      },
      { readOnly: true, timeoutMs: config.queryTimeoutMs, signal },
    );
  } catch (error: any) {
    if (error instanceof DataProjectError) throw error;
    throw new DataProjectError('view_query_failed', sanitizeAnalyticsError(error), 400);
  }

  const payloadBytes = Buffer.byteLength(
    JSON.stringify({
      columns: resultData.columns,
      rows: resultData.rows,
      projectName: project.display_name,
      viewName: view.display_name,
    }),
    'utf8',
  );
  if (payloadBytes > config.notePayloadMaxBytes) {
    throw new DataProjectError(
      'result_too_large',
      `The view result is ${Math.ceil(payloadBytes / 1024)} KiB, which exceeds the ${Math.floor(config.notePayloadMaxBytes / 1024)} KiB note snapshot limit. Aggregate or limit rows in your saved view.`,
      413,
    );
  }

  return {
    projectId: project.id,
    projectName: project.display_name,
    viewId: view.id,
    viewName: view.display_name,
    viewRevision: Number(view.revision),
    columns: resultData.columns,
    rows: resultData.rows,
    rowCount: resultData.rowCount,
    truncated: resultData.truncated,
    executionTime: resultData.executionTime,
    refreshedAt: new Date().toISOString(),
  };
}
