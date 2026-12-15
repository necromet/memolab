import { validateNoteLayouts } from '../../lib/notes/noteLayouts';
import { validateNoteTabs } from '../../lib/notes/noteTabs';
import { dashboardBlocks, dashboardDescriptor, dashboardPath, publicDashboard } from './noteArtifacts/dashboards';
import { noteStorageReferences, pinArtifactReferences, publicArtifactPath, validateArtifactReferences } from './noteArtifacts/service';
import { createHash } from 'node:crypto';
import { defaultPublicOrigin, isListedPortfolioEntry, PORTFOLIO_RESOURCE_LABELS, portfolioLinkedEntryPath, portfolioSourceFile, validatePortfolioMetadata } from '@memolab/config';
import { getNoteDocument, noteCellSourceVersion, normalizeNoteLinks } from '@memolab/ui/note-document-data';
import { getAll, getOne, query, transaction } from '../db/pg';
import { guardedResourceSave } from '../db/guardedResourceSave';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument';
import { noteToMarkdown, type TipTapNode } from '../../lib/notes/noteMarkdown';
import { noteImagePath, publicNoteImagePath } from '../../lib/native-agent/noteImagePaths';
import { storeNoteImage } from './noteImageAssets';
import { dataProjectsConfig } from './dataProjects/config';
import { getProjectDto } from './dataProjects/projectService';
import { validateProjectSelectSql } from './dataProjects/sqlValidation';
import { getManagedViewStatus } from './dataProjects/viewService';
import { activateProjectOutline, checkProjectPlacement, lockProjectPages, projectOutlineChanged, releaseProjectOutline } from './noteProjectPages';
import { directlyLinkedNotes, includedPageAssets, includedPageChanged, linkedPublicationAssetPath, type LinkedPublicationInput, type LinkedPublicationScope } from './notePublicationInclusions';
import { isAllowedUrl } from '../lib/urlSafety';
import { externalDatasetConfig } from '../lib/securityConfig';
import { isExternalDatasetSource, validateExternalDatasetUrl } from '../../lib/notes/datasetStorage';

const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });
const publicationConflict = (message: string) => Object.assign(new Error(message), { status: 409 });
export function parseNoteJson(value: any, fallback: any = {}) {
  if (typeof value !== 'string') return value ?? fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

/** Preserve legacy article bodies while retiring the old collection association. */
export function notePortfolioMetadata(value: any) {
  const metadata = { ...parseNoteJson(value) };
  delete metadata.relatedProject;
  return metadata;
}

export function noteFingerprint(row: any) {
  return createHash('sha256').update(JSON.stringify([
    row.title, row.icon, row.icon_color ?? null, row.cover_url ?? null,
    row.slug || row.id, row.summary ?? null, row.portfolio_kind || 'article',
    row.portfolio_project_key ?? null, parseNoteJson(row.portfolio_metadata), parseNoteJson(row.blocks_json, []),
  ])).digest('hex');
}

export const NOTE_PUBLICATION_SELECT = `SELECT n.*, p.source_fingerprint AS published_fingerprint,
  p.snapshot_json->>'slug' AS published_slug, ${projectOutlineChanged} AS outline_changed,
  ${includedPageChanged} AS included_page_changed,
  (SELECT root_id FROM note_project_pages WHERE child_id=n.id ORDER BY stage LIMIT 1) AS project_root_id
  FROM notes n LEFT JOIN note_publications p ON p.note_id=n.id`;

export function validatePortfolioFields(kind: unknown, projectKey: unknown, metadata: unknown) {
  if (!['project', 'article'].includes(String(kind))) throw badRequest('Choose Project or Article');
  if (projectKey && (kind !== 'project' || typeof projectKey !== 'string' || !/^[\w.-]{1,160}$/.test(projectKey))) throw badRequest('Choose a valid project association');
  let fields;
  try {
    fields = validatePortfolioMetadata(metadata);
  } catch (error: any) { throw badRequest(error.message); }
  if (fields.supporting && (kind === 'project' || fields.projectName || fields.featured)) {
    throw badRequest('Supporting articles are available through links only');
  }
  if (kind !== 'project') delete fields.listed;
  return fields;
}

/** All media locations supported by the reader, including covers and outputs. */
export async function mapPublicationMedia(entry: any, convert: (src: string) => Promise<string>, retainSharedDatasetSource = false) {
  const visit = async (node: any): Promise<any> => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return Promise.all(node.map(visit));
    const next = { ...node, ...(node.attrs ? { attrs: { ...node.attrs } } : {}) };
    if (next.attrs) {
      delete next.attrs.originalDownloadUrl;
      if (next.type === 'datasetCard') {
        delete next.attrs.publicDatasetUrl;
        delete next.attrs.publicDatasetExternal;
        const hasSharedExternal = isExternalDatasetSource(next.attrs.externalSource) && next.attrs.shareExternalSource !== false;
        const hasSharedStorage = Boolean(next.attrs.publicDataset);
        if (!retainSharedDatasetSource || !hasSharedStorage) {
          delete next.attrs.storageSource;
          delete next.attrs.sourceVersion;
        }
        if (!hasSharedExternal) {
          delete next.attrs.externalSource;
          delete next.attrs.shareExternalSource;
        }
        if (!hasSharedStorage && !hasSharedExternal) {
          delete next.attrs.sampleRows;
          delete next.attrs.profile;
        }
      }
    }
    if (next.type === 'evidenceCell') next.type = 'sqlCell';
    if (next.type === 'image' && typeof next.attrs?.src === 'string') next.attrs.src = await convert(next.attrs.src);
    if (next.type === 'video' && next.attrs?.poster) next.attrs.poster = await convert(next.attrs.poster);
    if (next.type === 'pythonCell' && Array.isArray(next.attrs?.images)) next.attrs.images = await Promise.all(next.attrs.images.map(convert));
    if (next.content) next.content = await visit(next.content);
    return next;
  };
  return { ...entry, coverUrl: entry.coverUrl ? await convert(entry.coverUrl) : undefined, blocks: await visit(entry.blocks) };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function projectPublicBiPresentationAttrs(attrs: Record<string, any> = {}) {
  return {
    ...(typeof attrs.chartType === 'string' ? { chartType: attrs.chartType } : {}),
    ...(typeof attrs.xAxis === 'string' ? { xAxis: attrs.xAxis } : {}),
    ...(Array.isArray(attrs.yAxes) ? { yAxes: attrs.yAxes } : {}),
    ...(typeof attrs.chartTitle === 'string' ? { chartTitle: attrs.chartTitle } : {}),
    ...(typeof attrs.viewMode === 'string' ? { viewMode: attrs.viewMode } : {}),
    ...(typeof attrs.isSqlCollapsed === 'boolean' ? { isSqlCollapsed: attrs.isSqlCollapsed } : {}),
    ...(attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3' || attrs.layoutWidth === 'full' ? { layoutWidth: attrs.layoutWidth } : {}),
    ...(attrs.hideOnPublish === true ? { hideOnPublish: true } : {}),
    ...(isPlainObject(attrs.chartConfig) ? { chartConfig: attrs.chartConfig } : {}),
    ...(isPlainObject(attrs.kpiConfig) ? { kpiConfig: attrs.kpiConfig } : {}),
    ...(isPlainObject(attrs.columnFormats) ? { columnFormats: attrs.columnFormats } : {}),
    ...(typeof attrs.showSearch === 'boolean' ? { showSearch: attrs.showSearch } : {}),
    ...(Array.isArray(attrs.filterColumns) && attrs.filterColumns.length ? { filterColumns: attrs.filterColumns } : {}),
  };
}

function projectPublicManagedSqlCellAttrs(attrs: Record<string, any> = {}) {
  const projected: Record<string, any> = {
    sourceKind: 'data-project-view',
    ...(typeof attrs.queryName === 'string' && attrs.queryName.trim() ? { queryName: attrs.queryName.trim() } : {}),
    ...(typeof attrs.projectName === 'string' && attrs.projectName ? { projectName: attrs.projectName } : {}),
    ...(typeof attrs.viewName === 'string' && attrs.viewName ? { viewName: attrs.viewName } : {}),
    ...projectPublicBiPresentationAttrs(attrs),
    columns: Array.isArray(attrs.columns) ? attrs.columns : [],
    rows: Array.isArray(attrs.rows) ? attrs.rows : [],
    rowCount: typeof attrs.rowCount === 'number' ? attrs.rowCount : Array.isArray(attrs.rows) ? attrs.rows.length : 0,
    ...(attrs.executionTime != null ? { executionTime: attrs.executionTime } : {}),
    ...(typeof attrs.refreshedAt === 'string' ? { refreshedAt: attrs.refreshedAt } : {}),
  };
  if (attrs.run) {
    projected.run = {
      source: noteCellSourceVersion('sqlCell', projected),
      ...(attrs.run?.diagnostic ? { diagnostic: attrs.run.diagnostic } : {}),
      ...(attrs.run?.truncated ? { truncated: true } : {}),
    };
  }
  return projected;
}

export function projectPublicDataProjectSqlCellAttrs(attrs: Record<string, any> = {}) {
  const projected: Record<string, any> = {
    sourceKind: 'data-project',
    ...(typeof attrs.queryName === 'string' && attrs.queryName.trim() ? { queryName: attrs.queryName.trim() } : {}),
    ...(typeof attrs.projectName === 'string' && attrs.projectName ? { projectName: attrs.projectName } : {}),
    ...projectPublicBiPresentationAttrs(attrs),
    columns: Array.isArray(attrs.columns) ? attrs.columns : [],
    rows: Array.isArray(attrs.rows) ? attrs.rows : [],
    rowCount: typeof attrs.rowCount === 'number' ? attrs.rowCount : Array.isArray(attrs.rows) ? attrs.rows.length : 0,
    ...(attrs.executionTime != null ? { executionTime: attrs.executionTime } : {}),
    ...(typeof attrs.refreshedAt === 'string' ? { refreshedAt: attrs.refreshedAt } : {}),
  };
  if (attrs.run) {
    projected.run = {
      source: noteCellSourceVersion('sqlCell', projected),
      ...(attrs.run?.diagnostic ? { diagnostic: attrs.run.diagnostic } : {}),
      ...(attrs.run?.truncated ? { truncated: true } : {}),
    };
  }
  return projected;
}

export function projectPublicLocalDuckDbSqlCellAttrs(attrs: Record<string, any> = {}) {
  const projected: Record<string, any> = {
    sourceKind: 'local-duckdb',
    ...(typeof attrs.queryName === 'string' && attrs.queryName.trim() ? { queryName: attrs.queryName.trim() } : {}),
    ...(typeof attrs.sql === 'string' ? { sql: attrs.sql } : {}),
    connectionName: 'DuckDB (Local WASM)',
    ...projectPublicBiPresentationAttrs(attrs),
    columns: Array.isArray(attrs.columns) ? attrs.columns : [],
    rows: Array.isArray(attrs.rows) ? attrs.rows : [],
    rowCount: typeof attrs.rowCount === 'number' ? attrs.rowCount : Array.isArray(attrs.rows) ? attrs.rows.length : 0,
    ...(attrs.executionTime != null ? { executionTime: attrs.executionTime } : {}),
    ...(typeof attrs.refreshedAt === 'string' ? { refreshedAt: attrs.refreshedAt } : {}),
  };
  if (attrs.run) {
    projected.run = {
      source: noteCellSourceVersion('sqlCell', projected),
      ...(attrs.run?.diagnostic ? { diagnostic: attrs.run.diagnostic } : {}),
      ...(attrs.run?.truncated ? { truncated: true } : {}),
    };
  }
  return projected;
}

export function projectPublicNoteQuerySqlCellAttrs(attrs: Record<string, any> = {}) {
  const projected: Record<string, any> = {
    sourceKind: 'note-query',
    sourceQueryName: typeof attrs.sourceQueryName === 'string' ? attrs.sourceQueryName.trim() : '',
    ...projectPublicBiPresentationAttrs(attrs),
  };
  projected.run = {
    source: noteCellSourceVersion('sqlCell', projected),
  };
  return projected;
}

export async function prepareManagedSqlCellsForPublication(blocks: any): Promise<any> {
  const checkEnabled = dataProjectsConfig().enabled;
  const producers = new Map<string, { hasData: boolean; failed: boolean }>();

  const visitProducers = async (node: any): Promise<any> => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return Promise.all(node.map(visitProducers));
    const next = { ...node };
    if (next.type === 'sqlCell' && next.attrs?.sourceKind !== 'note-query') {
      const attrs = next.attrs || {};
      const qName = typeof attrs.queryName === 'string' ? attrs.queryName.trim() : '';
      if (qName && producers.has(qName)) {
        throw Object.assign(new Error(`Duplicate named query "${qName}" in this note. Give each named query a unique name before publishing.`), { status: 409 });
      }
      if (attrs.sourceKind === 'local-duckdb') {
        const hasColumns = Array.isArray(attrs.columns) && attrs.columns.length > 0;
        const staleRun = Boolean(attrs.run && attrs.run.source !== noteCellSourceVersion('sqlCell', attrs));
        const failed = Boolean(attrs.run?.diagnostic || staleRun);
        next.attrs = projectPublicLocalDuckDbSqlCellAttrs(attrs);
        if (qName) producers.set(qName, { hasData: hasColumns, failed });
        return next;
      }
      if (attrs.sourceKind === 'data-project-view') {
        const validRevision = Number.isInteger(attrs.viewRevision) && attrs.viewRevision >= 1;
        const hasColumns = Array.isArray(attrs.columns) && attrs.columns.length > 0;
        const staleRun = attrs.run && attrs.run.source !== noteCellSourceVersion('sqlCell', attrs);
        if (!attrs.projectId || !attrs.viewId || !validRevision || !hasColumns || attrs.refreshError || attrs.run?.diagnostic || staleRun) {
          throw Object.assign(new Error('Refresh each saved database view until it succeeds before publishing this note.'), { status: 409 });
        }
        let projectName = attrs.projectName;
        let viewName = attrs.viewName;
        if (checkEnabled) {
          const live = await getManagedViewStatus(attrs.projectId, attrs.viewId);
          if (!live.exists) {
            throw Object.assign(new Error('A saved database view in this note no longer exists. Refresh or replace it before publishing.'), { status: 409 });
          }
          if (live.revision !== attrs.viewRevision) {
            throw Object.assign(new Error('A saved database view has changed since it was last refreshed. Refresh the block before publishing.'), { status: 409 });
          }
          projectName = live.projectName || projectName;
          viewName = live.viewName || viewName;
        }
        next.attrs = projectPublicManagedSqlCellAttrs({ ...attrs, projectName, viewName });
        if (qName) producers.set(qName, { hasData: true, failed: false });
        return next;
      }
      if (attrs.sourceKind === 'data-project') {
        const hasColumns = Array.isArray(attrs.columns) && attrs.columns.length > 0;
        const staleRun = attrs.run && attrs.run.source !== noteCellSourceVersion('sqlCell', attrs);
        if (!attrs.projectId || !hasColumns || attrs.refreshError || attrs.run?.diagnostic || staleRun) {
          throw Object.assign(new Error('Run or refresh each Data Project query until it succeeds before publishing this note.'), { status: 409 });
        }
        try {
          validateProjectSelectSql(typeof attrs.sql === 'string' ? attrs.sql : '');
        } catch {
          throw Object.assign(new Error('Data Project SQL cells must contain a valid SELECT query before publishing.'), { status: 409 });
        }
        let projectName = attrs.projectName;
        if (checkEnabled) {
          const project = await getProjectDto(attrs.projectId).catch(() => null);
          if (!project || project.provisioningState !== 'ready') {
            throw Object.assign(new Error('A Data Project referenced in this note is unavailable. Refresh or replace it before publishing.'), { status: 409 });
          }
          projectName = project.displayName || projectName;
        }
        next.attrs = projectPublicDataProjectSqlCellAttrs({ ...attrs, projectName });
        if (qName) producers.set(qName, { hasData: true, failed: false });
        return next;
      }
      if (qName) {
        const hasColumns = Array.isArray(attrs.columns) && attrs.columns.length > 0;
        const staleRun = Boolean(attrs.run && attrs.run.source !== noteCellSourceVersion('sqlCell', attrs));
        const failed = Boolean(attrs.run?.diagnostic || staleRun);
        producers.set(qName, { hasData: hasColumns, failed });
      }
      return next;
    }
    if (next.content) next.content = await visitProducers(next.content);
    return next;
  };

  const withProducers = await visitProducers(blocks);

  const visitConsumers = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(visitConsumers);
    const next = { ...node };
    if (next.type === 'sqlCell' && next.attrs?.sourceKind === 'note-query') {
      const targetName = typeof next.attrs.sourceQueryName === 'string' ? next.attrs.sourceQueryName.trim() : '';
      const producer = targetName ? producers.get(targetName) : undefined;
      if (!targetName || !producer) {
        throw Object.assign(
          new Error(`A linked visualization references missing named query "${targetName || '(unnamed)'}". Reconnect it to an existing query before publishing.`),
          { status: 409 },
        );
      }
      if (!producer.hasData || producer.failed) {
        throw Object.assign(
          new Error(`Run or refresh named query "${targetName}" until it succeeds before publishing visualizations linked to it.`),
          { status: 409 },
        );
      }
      next.attrs = projectPublicNoteQuerySqlCellAttrs(next.attrs);
      return next;
    }
    if (next.content) next.content = visitConsumers(next.content);
    return next;
  };

  return visitConsumers(withProducers);
}

async function noteAuthor(userId: string | null | undefined) {
  if (!userId) return undefined;
  const user = await getOne<{ username: string; display_name: string }>(
    'SELECT username, display_name FROM users WHERE id = $1 LIMIT 1',
    [userId],
  );
  if (!user) return undefined;
  return { username: user.username, displayName: user.display_name || user.username };
}

async function snapshotFromNote(row: any) {
  const metadata = validatePortfolioFields(row.portfolio_kind || 'article', row.portfolio_project_key, notePortfolioMetadata(row.portfolio_metadata));
  const slug = row.slug || row.id;
  if (typeof slug !== 'string' || !/^[\w.-]+$/.test(slug) || slug.length > 160) throw badRequest('Use a slug of up to 160 letters, numbers, hyphens, underscores or dots');
  const author = await noteAuthor(row.user_id);
  const canonicalPath = author
    ? `/p/${encodeURIComponent(author.username)}/${encodeURIComponent(slug)}`
    : `/p/${encodeURIComponent(slug)}`;
  let entry: any = {
    id: row.id, kind: row.portfolio_kind || 'article', projectKey: row.portfolio_project_key || undefined,
    title: String(row.title || 'Untitled'), summary: row.summary || '', slug,
    canonicalPath,
    ...(author ? { author } : {}),
    icon: row.icon || 'FileText', iconColor: row.icon_color || null,
    coverUrl: row.cover_url || undefined,
    ...metadata, blocks: getNoteDocument(parseNoteJson(row.blocks_json, [])),
  };
  const imageIds = new Set<string>();
  const imagePrefix = noteImagePath(row.id, '');
  entry = await mapPublicationMedia(entry, async src => {
    if (src.startsWith('data:image/')) {
      const match = src.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/);
      if (!match) throw badRequest('An embedded image has an unsupported format. Replace it with PNG, JPEG, WebP or GIF.');
      const bytes = Buffer.from(match[2], 'base64');
      const id = `image_${createHash('sha256').update(row.id).update(bytes).digest('hex').slice(0, 40)}`;
      await storeNoteImage({ id, noteId: row.id, bytes, mimeType: match[1], filename: 'Published image' });
      imageIds.add(id);
      return noteImagePath(row.id, id);
    }
    if (/^https:\/\//i.test(src) && !/[\s\\]/.test(src)) {
      try { const url = new URL(src); if (!url.username && !url.password && url.hostname) return url.href; } catch { /* Show a media-specific publication error below. */ }
    }
    if (src.startsWith(imagePrefix) && /^[\w-]+$/.test(src.slice(imagePrefix.length))) {
      const id = src.slice(imagePrefix.length);
      if (!(await getOne('SELECT id FROM note_image_assets WHERE note_id=$1 AND id=$2', [row.id, id]))) throw badRequest('An image is missing. Upload it again before publishing.');
      imageIds.add(id);
      return src;
    }
    throw badRequest('Images must use HTTPS URLs or images uploaded to this note');
  }, true);
  const extCfg = externalDatasetConfig();
  const validateExternalDatasets = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(validateExternalDatasets); return; }
    if (node.type === 'datasetCard' && node.attrs?.externalSource != null) {
      if (!extCfg.enabled) throw badRequest('External HTTPS datasets are disabled on this instance.');
      const ext = node.attrs.externalSource;
      try {
        const validated = validateExternalDatasetUrl(String(ext?.url || ''), {
          format: ext?.format,
          allowedHosts: extCfg.allowedHosts,
        });
        if (!isAllowedUrl(validated.url)) {
          throw new Error('External dataset URL must point to a public hostname.');
        }
        node.attrs.externalSource = validated;
      } catch (error: any) {
        throw badRequest(error?.message || 'Invalid external dataset URL.');
      }
    }
    if (node.content) validateExternalDatasets(node.content);
  };
  validateExternalDatasets(entry.blocks);
  entry = { ...entry, blocks: await prepareManagedSqlCellsForPublication(entry.blocks) };
  try {
    validateNoteDocument(entry.blocks);
    validateNoteTabs(entry.blocks, true);
    validateNoteLayouts(entry.blocks, true);
  } catch (error: any) {
    if (String(error?.message || '').includes('256 KiB')) {
      throw badRequest('Published note snapshot exceeds 256 KiB. Narrow the saved view columns/rows or split large visualizations across notes.');
    }
    throw badRequest(error.message);
  }
  return { entry, imageIds: [...imageIds] };
}

async function prepareIncludedPages(row: any, entry: any, selection?: LinkedPublicationInput) {
  const directIds = directlyLinkedNotes(entry.blocks, row.id);
  if (!selection) {
    // Legacy callers may keep the reviewed snapshots, but cannot expose newer draft versions.
    const retained = directIds.length ? await getAll(`SELECT child_id, snapshot_json FROM note_publication_inclusions
      WHERE parent_id=$1 AND child_id=ANY($2::text[])`, [row.id, directIds]) : [];
    return { retainedIds: retained.map(page => page.child_id), pages: [],
      artifacts: retained.flatMap(page => noteStorageReferences(page.snapshot_json.blocks).presentations) };
  }
  const publication = await getOne('SELECT revision FROM note_publications WHERE note_id=$1', [row.id]);
  if ((publication?.revision ?? 0) !== selection.expectedPublicationRevision) {
    throw publicationConflict('The portfolio release changed. Reload linked drafts and review them again.');
  }
  const selected = new Map(selection.pages.map(page => [page.id, page.updatedAt]));
  if (selected.size !== selection.pages.length || [...selected.keys()].some(id => !directIds.includes(id))) {
    throw badRequest('Choose only drafts directly linked from this memo.');
  }
  const children = selected.size ? await getAll('SELECT * FROM notes WHERE id=ANY($1::text[]) AND user_id IS NOT DISTINCT FROM $2 ORDER BY id FOR UPDATE', [[...selected.keys()], row.user_id ?? null]) : [];
  if (children.length !== selected.size || children.some(child => child.is_published || child.updated_at !== selected.get(child.id))) {
    throw publicationConflict('A selected draft changed, was published, or was removed. Reload linked drafts and review them again.');
  }
  const pages = [];
  const artifacts = [];
  for (const child of children) {
    try {
      const { entry: snapshot, imageIds } = await snapshotFromNote(child);
      artifacts.push(...await validatePublicationAssets(child.id, snapshot.blocks));
      const { fingerprint } = await includedPageAssets(child.id, child.blocks_json);
      pages.push({ child, snapshot, imageIds, fingerprint });
    } catch (error: any) {
      if (error.status && error.status < 500) error.message = `${child.title || 'Untitled'}: ${error.message}`;
      throw error;
    }
  }
  return { retainedIds: [], pages, artifacts };
}

async function validatePublicationAssets(noteId: string, blocks: any) {
  const artifacts = await validateArtifactReferences(noteId, blocks);
  for (const dashboard of dashboardBlocks(blocks)) {
    if (!dashboard.blockId) throw badRequest('Save the dashboard block before publishing.');
    dashboardDescriptor(dashboard);
  }
  return artifacts;
}

async function saveIncludedPages(parentId: string, revision: number, included: Awaited<ReturnType<typeof prepareIncludedPages>>) {
  if (included.retainedIds.length) {
    await query('UPDATE note_publication_inclusions SET revision=$2 WHERE parent_id=$1 AND child_id=ANY($3::text[])', [parentId, revision, included.retainedIds]);
  }
  await query('DELETE FROM note_publication_inclusions WHERE parent_id=$1 AND revision<>$2', [parentId, revision]);
  for (const { child, snapshot, imageIds, fingerprint } of included.pages) {
    await query(`INSERT INTO note_publication_inclusions(parent_id,child_id,revision,source_updated_at,assets_fingerprint,snapshot_json)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)`, [parentId, child.id, revision, child.updated_at, fingerprint, JSON.stringify(snapshot)]);
    if (imageIds.length) {
      const images = await query(`INSERT INTO note_publication_inclusion_images(parent_id,child_id,image_id,mime_type,image_data)
        SELECT $1,$2,id,mime_type,image_data FROM note_image_assets WHERE note_id=$2 AND id=ANY($3::text[])`, [parentId, child.id, imageIds]);
      if (images.rowCount !== imageIds.length) throw badRequest('An included image is missing. Upload it again before publishing.');
    }
  }
}

/** Called within the note's locked save transaction, including legacy publishing. */
export async function writeNotePublication(row: any, preserveDate = false, expectedOutlineRevision?: number, selection?: LinkedPublicationInput) {
  const { entry } = await snapshotFromNote(row);
  await checkProjectPlacement(row.id, entry.kind, entry.supporting, true);
  const included = await prepareIncludedPages(row, entry, selection);
  const artifacts = await validatePublicationAssets(row.id, entry.blocks);
  // Resolve artifact references before taking the author-scoped slug lock.
  const ownerUsername = entry.author?.username || '';
  await query("SELECT pg_advisory_xact_lock(hashtext($1))", [`portfolio-publication-paths:${ownerUsername.toLowerCase()}`]);
  const paths = [entry.slug, entry.projectKey].filter((path): path is string => !!path).map(p => p.toLowerCase());
  const conflict = await getOne(
    'SELECT note_id FROM portfolio_publication_paths WHERE LOWER(username)=LOWER($1) AND LOWER(slug)=ANY($2::text[]) AND note_id<>$3',
    [ownerUsername, paths, row.id],
  );
  const idConflict = await getOne(
    'SELECT id FROM notes WHERE user_id IS NOT DISTINCT FROM $1 AND (LOWER(id)=ANY($2::text[]) OR LOWER(portfolio_project_key)=ANY($2::text[])) AND id<>$3',
    [row.user_id ?? null, paths, row.id],
  );
  const aliasConflict = await getOne(
    'SELECT note_id FROM portfolio_publication_paths WHERE LOWER(username)=LOWER($1) AND LOWER(slug)=LOWER($2) AND note_id<>$3',
    [ownerUsername, row.id, row.id],
  );
  if (conflict || idConflict || aliasConflict) throw Object.assign(new Error('This URL is already reserved. Choose another slug.'), { status: 409 });
  const published = await getOne(`INSERT INTO note_publications(note_id,snapshot_json,source_fingerprint,published_at)
    VALUES($1,$2::jsonb,$3,COALESCE($4::timestamptz,NOW())) ON CONFLICT(note_id) DO UPDATE
    SET snapshot_json=EXCLUDED.snapshot_json,source_fingerprint=EXCLUDED.source_fingerprint,revision=note_publications.revision+1,updated_at=clock_timestamp() RETURNING *`,
  [row.id, JSON.stringify(entry), noteFingerprint(row), preserveDate ? row.published_at || row.updated_at : null]);
  await saveIncludedPages(row.id, published.revision, included);
  await pinArtifactReferences(row.id, published.revision, [...artifacts, ...included.artifacts]);
  if (entry.kind === 'project') await activateProjectOutline(row.id, expectedOutlineRevision);
  await query('UPDATE portfolio_publication_paths SET is_canonical=FALSE WHERE note_id=$1', [row.id]);
  await query(
    `INSERT INTO portfolio_publication_paths(username,slug,note_id,is_canonical) VALUES($1,$2,$3,TRUE)
     ON CONFLICT (LOWER(username), LOWER(slug)) DO UPDATE SET is_canonical=TRUE, username=EXCLUDED.username`,
    [ownerUsername, entry.slug, row.id],
  );
  if (entry.projectKey && entry.projectKey.toLowerCase() !== entry.slug.toLowerCase()) {
    await query(
      `INSERT INTO portfolio_publication_paths(username,slug,note_id,is_canonical) VALUES($1,$2,$3,FALSE)
       ON CONFLICT (LOWER(username), LOWER(slug)) DO NOTHING`,
      [ownerUsername, entry.projectKey, row.id],
    );
  }
  await query('UPDATE notes SET is_published=TRUE,published_at=$2 WHERE id=$1', [row.id, published.published_at]);
}

export async function setNotePublication(id: string, expectedUpdatedAt: unknown, publish: boolean, expectedOutlineRevision?: number, selection?: LinkedPublicationInput) {
  if (typeof expectedUpdatedAt !== 'string') throw badRequest('Save the draft before publishing');
  if (expectedOutlineRevision !== undefined && (!Number.isInteger(expectedOutlineRevision) || expectedOutlineRevision < 0)) throw badRequest('A valid outline revision is required');
  return transaction(async () => {
    await lockProjectPages();
    return guardedResourceSave('notes', id, expectedUpdatedAt, async () => {
      const row = await getOne('SELECT * FROM notes WHERE id=$1', [id]);
      if (publish) await writeNotePublication(row, false, expectedOutlineRevision, selection);
      else {
        await releaseProjectOutline(id, expectedOutlineRevision);
        await query('UPDATE notes SET is_published=FALSE,published_at=NULL WHERE id=$1', [id]);
      }
      return getOne(`${NOTE_PUBLICATION_SELECT} WHERE n.id=$1`, [id]);
    });
  });
}

export async function backfillNotePublications() {
  await transaction(async () => {
    await lockProjectPages();
    await query("SELECT pg_advisory_xact_lock(hashtext('portfolio-publication-backfill'))");
    const rows = await getAll('SELECT n.* FROM notes n LEFT JOIN note_publications p ON p.note_id=n.id WHERE n.is_published=TRUE AND p.note_id IS NULL FOR UPDATE OF n');
    for (const row of rows) {
      try { await writeNotePublication(row, true); }
      catch (error: any) { throw new Error(`Could not migrate published note ${row.id}: ${error.message}`); }
    }
  });
}

export async function publishedNoteRows() {
  return getAll(`SELECT p.* FROM note_publications p JOIN notes n ON n.id=p.note_id WHERE n.is_published=TRUE ORDER BY p.published_at DESC`);
}

export async function publishedNoteSummaryRows(username?: string) {
  if (username) {
    return getAll(
      `SELECT p.note_id, p.source_fingerprint, p.revision, p.published_at, p.updated_at,
        p.snapshot_json - 'blocks' AS snapshot_json,
        u.username AS author_username, u.display_name AS author_display_name
       FROM note_publications p
       JOIN notes n ON n.id = p.note_id
       JOIN users u ON u.id = n.user_id
       WHERE n.is_published = TRUE AND LOWER(u.username) = LOWER($1)
       ORDER BY p.published_at DESC`,
      [username],
    );
  }
  return getAll(
    `SELECT p.note_id, p.source_fingerprint, p.revision, p.published_at, p.updated_at,
      p.snapshot_json - 'blocks' AS snapshot_json,
      u.username AS author_username, u.display_name AS author_display_name
     FROM note_publications p
     JOIN notes n ON n.id = p.note_id
     LEFT JOIN users u ON u.id = n.user_id
     WHERE n.is_published = TRUE
     ORDER BY p.published_at DESC`,
  );
}

/** Read one consistent public snapshot and return blocks only for the requested page. */
export async function portfolioEvidenceRows(slug?: string) {
  return getAll(`SELECT p.note_id, p.revision, p.published_at, p.updated_at,
    CASE WHEN p.note_id=selected.note_id THEN p.snapshot_json ELSE p.snapshot_json - 'blocks' END AS snapshot_json,
    COALESCE(p.note_id=selected.note_id, FALSE) AS selected
    FROM note_publications p JOIN notes n ON n.id=p.note_id
    LEFT JOIN LATERAL (
      SELECT COALESCE((SELECT note_id FROM portfolio_publication_paths WHERE slug=$1), $1) AS note_id
    ) selected ON TRUE
    WHERE n.is_published=TRUE ORDER BY p.published_at DESC, p.note_id`, [slug ?? null]);
}

export function publicationEntry(row: any) {
  const entry = { kind: 'article', ...parseNoteJson(row.snapshot_json), publishedAt: row.published_at, updatedAt: row.updated_at };
  for (const key of ['relatedProject', 'parentProject', 'projectRef', 'articlesPath', 'articleCount']) delete entry[key];
  const authorUsername = entry.author?.username || row.author_username;
  if (authorUsername) {
    entry.author = {
      username: authorUsername,
      displayName: entry.author?.displayName || row.author_display_name || authorUsername,
    };
    if (entry.slug && (!entry.canonicalPath || entry.canonicalPath === `/p/${encodeURIComponent(entry.slug)}`)) {
      entry.canonicalPath = `/p/${encodeURIComponent(authorUsername)}/${encodeURIComponent(entry.slug)}`;
    }
  }
  return { ...entry, title: entry.projectName || entry.title };
}

async function publicationWithPublicMedia(row: any, includeBlocks = true, scope?: LinkedPublicationScope) {
  const entry = publicationEntry(row);
  const origin = '';
  const linkedRoot = scope && linkedPublicationAssetPath(scope, row.note_id);
  const convert = async (src: string) => src.startsWith(`/api/notes/${encodeURIComponent(row.note_id)}/images/`)
    ? origin + (linkedRoot ? `${linkedRoot}/images/${src.split('/').at(-1)}` : publicNoteImagePath(row.note_id, src.split('/').at(-1)!)) : src;
  if (!includeBlocks) {
    const { blocks: _blocks, ...summary } = entry;
    return { ...summary, coverUrl: summary.coverUrl ? await convert(summary.coverUrl) : undefined };
  }
  return mapPublicationMedia(entry, convert);
}

export async function publicPublicationEntry(row: any, includeBlocks = false, linked?: LinkedPublicationScope & { parentPath: string }) {
  const { blocks, ...summary } = await publicationWithPublicMedia(row, includeBlocks, linked);
  if (!includeBlocks) return summary;
  const parentPath = linked?.parentPath || summary.canonicalPath;
  const targetRows = await getAll(`SELECT p.note_id, p.snapshot_json->>'canonicalPath' AS canonical_path, FALSE AS included
    FROM note_publications p JOIN notes n ON n.id=p.note_id WHERE n.is_published=TRUE
    UNION ALL
    SELECT child_id, NULL, TRUE FROM note_publication_inclusions WHERE parent_id=$1 AND revision=$2`,
  [linked ? null : row.note_id, row.revision]);
  const targets = new Map();
  for (const target of targetRows) {
    if (!target.included) targets.set(target.note_id, target.canonical_path ?? parseNoteJson(target.snapshot_json)?.canonicalPath);
  }
  for (const target of targetRows) {
    if (target.included && !targets.get(target.note_id)) targets.set(target.note_id, portfolioLinkedEntryPath(parentPath, target.note_id));
  }
  const origin = '';
  const linkedRoot = linked && linkedPublicationAssetPath(linked, row.note_id);
  const artifactUrl = (id: string) => origin + (linkedRoot ? `${linkedRoot}/artifacts/${id}` : publicArtifactPath(row.note_id, row.revision, id));
  const visit = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(visit);
    const next = { ...node };
    if (next.type === 'dashboardEmbed') {
      const fallback = next.attrs?.fallback;
      const blockId = next.attrs.blockId;
      const path = linkedRoot ? `${linkedRoot}/dashboards/${encodeURIComponent(blockId)}` : dashboardPath(row.note_id, blockId, row.revision);
      return { type: next.type, attrs: publicDashboard(next.attrs, origin + path + '/token', fallback ? artifactUrl(fallback.presentationId) : undefined) };
    }
    if (['artifact', 'importedResult'].includes(next.type)) {
      const { presentationId, layout } = next.attrs || {};
      return { type: next.type, attrs: { layout, previewUrl: artifactUrl(presentationId) } };
    }
    if (next.attrs) {
      if (next.type === 'sqlCell' && next.attrs.sourceKind === 'data-project-view') {
        next.attrs = projectPublicManagedSqlCellAttrs(next.attrs);
      } else if (next.type === 'sqlCell' && next.attrs.sourceKind === 'data-project') {
        next.attrs = projectPublicDataProjectSqlCellAttrs(next.attrs);
      } else if (next.type === 'sqlCell' && next.attrs.sourceKind === 'note-query') {
        next.attrs = projectPublicNoteQuerySqlCellAttrs(next.attrs);
      } else {
        next.attrs = { ...next.attrs };
        for (const key of ['connectionId', 'connectionName', 'projectId', 'viewId', 'viewRevision', 'refreshError']) delete next.attrs[key];
      }
      if (next.type === 'pythonCell' && Array.isArray(next.attrs.savedArtifacts)) {
        next.attrs.savedArtifacts = next.attrs.savedArtifacts.map((artifact: any) => ({ layout: 'inline', previewUrl: artifactUrl(artifact.presentationId) }));
      }
      if (next.type === 'datasetCard' && next.attrs.publicDataset) {
        next.attrs.publicDatasetUrl = `${artifactUrl(next.attrs.publicDataset.presentationId)}/download`;
        delete next.attrs.publicDataset;
      } else if (next.type === 'datasetCard' && isExternalDatasetSource(next.attrs.externalSource) && next.attrs.shareExternalSource !== false) {
        next.attrs.publicDatasetUrl = next.attrs.externalSource.url;
        next.attrs.publicDatasetExternal = true;
        delete next.attrs.externalSource;
        delete next.attrs.shareExternalSource;
      }
    }
    if (next.marks) next.marks = next.marks.flatMap((mark: any) => mark.type === 'noteLink'
      ? targets.has(mark.attrs?.noteId) ? [{ type: 'link', attrs: { href: targets.get(mark.attrs.noteId) } }] : [] : [mark]);
    if (next.content) next.content = visit(next.content);
    return next;
  };
  return {
    ...summary,
    ...(linked && { canonicalPath: portfolioLinkedEntryPath(parentPath, row.note_id) }),
    blocks: visit(normalizeNoteLinks(getNoteDocument(blocks))),
  };
}

export function publicPortfolioMarkdown(entry: Awaited<ReturnType<typeof publicPublicationEntry>>) {
  const projectUrl = new URL(entry.canonicalPath, defaultPublicOrigin());
  const absoluteUrl = (value: string) => /^(?:\/(?!\/)|#)/.test(value)
    ? new URL(value, projectUrl).href
    : value;
  const portable = (node: TipTapNode): TipTapNode => {
    const { attrs, marks, content } = node;
    return {
      ...node,
      ...(typeof attrs?.src === 'string' && { attrs: { ...attrs, src: absoluteUrl(attrs.src) } }),
      ...(marks && { marks: marks.map(mark => typeof mark.attrs?.href === 'string'
        ? { ...mark, attrs: { ...mark.attrs, href: absoluteUrl(mark.attrs.href) } }
        : mark) }),
      ...(content && { content: content.filter(child => child?.type !== 'sqlCell' || !child.attrs?.hideOnPublish).map(portable) }),
    };
  };
  const markdown = noteToMarkdown({ title: entry.title, blocks: portable(getNoteDocument(entry.blocks)) });
  const [heading, ...lines] = markdown.trimEnd().split('\n');
  const path = projectUrl.pathname.split('/');
  const source = path.length === 3 && portfolioSourceFile(path[2]);
  const links = [
    ['GitHub', entry.githubLink], ['Live demo', entry.demoUrl],
    [source?.filename, source?.url],
    ...(entry.resources || []).map(({ type, url }: { type: keyof typeof PORTFOLIO_RESOURCE_LABELS; url: string }) => [PORTFOLIO_RESOURCE_LABELS[type], url]),
  ].flatMap(([label, url]) => label && url ? [`- [${label}](<${url}>)`] : []);

  return [
    heading,
    entry.summary?.trim(),
    entry.coverUrl && `![Project cover](<${absoluteUrl(entry.coverUrl)}>)`,
    `[View the published project](<${projectUrl.href}>)`,
    lines.join('\n').trim(),
    entry.reproducibility?.trim() && `## Reproducibility\n\n${entry.reproducibility.trim()}`,
    links.length > 0 && `## Resources\n\n${links.join('\n')}`,
  ].filter(Boolean).join('\n\n') + '\n';
}

export async function publicPortfolioEntries(username?: string) {
  const rows = (await publishedNoteSummaryRows(username)).filter(row => isListedPortfolioEntry(publicationEntry(row)));
  return Promise.all(rows.map(row => publicationWithPublicMedia(row, false)));
}

export async function findPublicPublication(slug: string, username?: string) {
  if (username) {
    return getOne(
      `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name
       FROM note_publications p
       JOIN notes n ON n.id = p.note_id
       LEFT JOIN users u ON u.id = n.user_id
       LEFT JOIN portfolio_publication_paths paths ON paths.note_id = p.note_id
       WHERE n.is_published = TRUE
         AND (
           (LOWER(paths.username) = LOWER($2) AND LOWER(paths.slug) = LOWER($1))
           OR (LOWER(u.username) = LOWER($2) AND p.note_id = $1)
         )
       LIMIT 1`,
      [slug, username],
    );
  }
  return getOne(
    `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name
     FROM note_publications p
     JOIN notes n ON n.id = p.note_id
     LEFT JOIN users u ON u.id = n.user_id
     LEFT JOIN portfolio_publication_paths paths ON paths.note_id = p.note_id
     WHERE n.is_published = TRUE
       AND (LOWER(paths.slug) = LOWER($1) OR p.note_id = $1)
     ORDER BY (u.role = 'admin') DESC NULLS LAST, p.published_at ASC
     LIMIT 1`,
    [slug],
  );
}

/** Compatibility for former collection URLs: zero or one project article. */
export async function publicProjectArticles(slug: string) {
  const row = await findPublicPublication(slug);
  if (!row) return null;
  const project = await publicPublicationEntry(row);
  return project.kind === 'project' ? { project, articles: [project] } : null;
}
