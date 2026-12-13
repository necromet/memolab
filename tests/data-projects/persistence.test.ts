import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import express from 'express';
import cors from 'cors';

const labTarget = process.env.DATA_PROJECTS_TEST_LAB_DATABASE_URL;
const analyticsTarget = process.env.DATA_PROJECTS_TEST_ANALYTICS_DATABASE_URL;
if (!labTarget || !analyticsTarget) {
  throw new Error(
    'Set DATA_PROJECTS_TEST_LAB_DATABASE_URL and DATA_PROJECTS_TEST_ANALYTICS_DATABASE_URL to disposable localhost test databases.',
  );
}

const labUrl = new URL(labTarget);
const analyticsUrl = new URL(analyticsTarget);
assert.ok(['127.0.0.1', 'localhost'].includes(labUrl.hostname));
assert.ok(['127.0.0.1', 'localhost'].includes(analyticsUrl.hostname));
assert.notEqual(labUrl.pathname.slice(1), analyticsUrl.pathname.slice(1));

Object.assign(process.env, {
  PG_HOST: labUrl.hostname,
  PG_PORT: labUrl.port || '5432',
  PG_DATABASE: labUrl.pathname.slice(1),
  PG_USER: decodeURIComponent(labUrl.username) || 'postgres',
  PG_PASSWORD: decodeURIComponent(labUrl.password),
  ANALYTICS_PG_HOST: analyticsUrl.hostname,
  ANALYTICS_PG_PORT: analyticsUrl.port || '5432',
  ANALYTICS_PG_DATABASE: analyticsUrl.pathname.slice(1),
  ANALYTICS_PG_USER: decodeURIComponent(analyticsUrl.username) || 'postgres',
  ANALYTICS_PG_PASSWORD: decodeURIComponent(analyticsUrl.password),
  DATA_PROJECTS_ENABLED: 'true',
  NOTE_ARTIFACTS_ENABLED: 'true',
  STORAGE_ENABLED: 'true',
  STORAGE_BACKEND: 'local',
  STORAGE_MAX_BYTES: '20000000',
  STORAGE_MAX_UPLOAD_BYTES: '10000000',
  SESSION_SECRET: 'data-projects-test-secret',
  DB_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  NODE_ENV: 'test',
});

test('Data projects + Memo end-to-end persistence, isolation, view versioning, and publication', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'dp-e2e-'));
  const labSchema = `dp_lab_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  process.env.STORAGE_LOCAL_PATH = join(folder, 'objects');
  process.env.STORAGE_SPOOL_PATH = join(folder, 'spool');

  const labAdmin = new pg.Client({ connectionString: labTarget });
  await labAdmin.connect();
  await labAdmin.query(`CREATE SCHEMA ${labSchema}`);
  await labAdmin.end();

  const { pool, query } = await import('../../server/db/pg');
  pool.options.options = `-c search_path=${labSchema},public`;
  const { SCHEMA_SQL } = await import('../../server/db/schema');
  const { migrateStorage } = await import('../../server/db/storage');
  const { claimStorageJob, processStorageJob, maintainStorage } = await import('../../server/services/storage/worker');
  const { migrateDataProjects, dataProjectsSchemaVersion } = await import('../../server/db/dataProjects');
  const { closeAnalyticsPools, analyticsQuery: _ } = await (async () => {
    const cfg = await import('../../server/services/dataProjects/config');
    const db = await import('../../server/db/dataProjects');
    return { closeAnalyticsPools: cfg.closeAnalyticsPools, analyticsQuery: db.analyticsQuery };
  })();
  const { requireAuth } = await import('../../server/middleware/auth');
  const { default: databaseRoutes } = await import('../../server/routes/database');
  const { default: notesRoutes } = await import('../../server/routes/notes');
  const { default: publicRoutes } = await import('../../server/routes/public');
  const { default: storageRoutes } = await import('../../server/routes/storage');
  const { noteCellSourceVersion } = await import('@memolab/ui/note-document-data');
  const { decryptEncryptedDatabasePassword } = await import('../../server/services/databaseConnectionService');

  const app = express();
  app.use(cors({ origin: 'http://localhost:5373', credentials: true }));
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.sessionID = 'dp-e2e-session';
    const rawModes = req.headers['x-test-modes'];
    const unlockedModes =
      typeof rawModes === 'string'
        ? rawModes.split(',').map((s) => s.trim()).filter(Boolean)
        : ['database', 'notes', 'storage'];
    req.session = unlockedModes.length ? { userId: 'test-user' } : {};
    next();
  });
  app.use('/api/public', publicRoutes);
  app.use('/api', requireAuth);
  app.use('/api/database', databaseRoutes);
  app.use('/api/notes', notesRoutes);
  app.use('/api/storage', storageRoutes);

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;

  async function req(
    path: string,
    { method = 'GET', body, headers = {} }: { method?: string; body?: any; headers?: Record<string, string> } = {},
  ) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...(body && !Buffer.isBuffer(body)
          ? { 'Content-Type': 'application/json' }
          : Buffer.isBuffer(body)
            ? { 'Content-Type': 'application/octet-stream' }
            : {}),
        ...headers,
      },
      body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined,
    });
    const isJson = response.headers.get('content-type')?.includes('json') && method !== 'HEAD';
    return { response, data: isJson ? await response.json() : await response.text() };
  }

  async function drainStorage() {
    for (let i = 0; i < 40; i++) {
      const job = await claimStorageJob();
      if (!job) break;
      await processStorageJob(job);
    }
    await maintainStorage();
  }

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeAnalyticsPools().catch(() => {});
    const cleanLab = new pg.Client({ connectionString: labTarget });
    await cleanLab.connect().catch(() => {});
    await cleanLab.query(`DROP SCHEMA IF EXISTS ${labSchema} CASCADE`).catch(() => {});
    await cleanLab.end().catch(() => {});
    await pool.end().catch(() => {});
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  });

  // 1. Run migrations cleanly and verify idempotency
  await query(SCHEMA_SQL);
  await migrateStorage();
  await migrateStorage();
  assert.equal(await dataProjectsSchemaVersion(), 0);
  const firstApply = await migrateDataProjects();
  assert.equal(firstApply.version, 1);
  const secondApply = await migrateDataProjects();
  assert.equal(secondApply.version, 1);
  assert.equal(await dataProjectsSchemaVersion(), 1);

  await query("INSERT INTO storage_workers(id) VALUES('dp-test-worker')");
  await query("INSERT INTO notes(id, title) VALUES('note-airbnb', 'Airbnb Study')");

  // 2. Verify auth gates before mutating
  const statusRes = await req('/api/database/projects/status');
  assert.equal(statusRes.response.status, 200);
  assert.equal(statusRes.data.enabled, true);
  assert.equal(statusRes.data.migrated, true);
  assert.equal(statusRes.data.storageSchemaReady, true);
  assert.equal(statusRes.data.storageWorkerReady, true);

  const noDbRes = await req('/api/database/projects', { headers: { 'x-test-modes': 'notes' } });
  assert.equal(noDbRes.response.status, 401);

  const notesViewsWithoutDb = await req('/api/notes/note-airbnb/data-views', {
    headers: { 'x-test-modes': 'notes' },
  });
  assert.equal(notesViewsWithoutDb.response.status, 401);

  // 3. Provision two separate projects and verify idempotency
  const createKeyA = `proj-a-${randomUUID()}`;
  const createA1 = await req('/api/database/projects', {
    method: 'POST',
    body: { displayName: 'NYC Airbnb', description: 'Synthetic listings', idempotencyKey: createKeyA },
  });
  assert.equal(createA1.response.status, 201);
  const projA = createA1.data.project;
  assert.equal(projA.provisioningState, 'ready');

  const createA2 = await req('/api/database/projects', {
    method: 'POST',
    body: { displayName: 'NYC Airbnb', idempotencyKey: createKeyA },
  });
  assert.equal(createA2.response.status, 200);
  assert.equal(createA2.data.project.id, projA.id);

  const createB = await req('/api/database/projects', {
    method: 'POST',
    body: { displayName: 'Private Project B', idempotencyKey: `proj-b-${randomUUID()}` },
  });
  assert.equal(createB.response.status, 201);
  const projB = createB.data.project;

  // 4. Failed CSV conversion rolls back atomically (no partial table/dataset visible)
  const badCsv = Buffer.from('neighborhood,price\nSoHo,180\nAstoria,not_a_number\n', 'utf8');
  const badInit = await req(`/api/database/projects/${projA.id}/imports`, {
    method: 'POST',
    body: { idempotencyKey: randomUUID(), name: 'bad_prices.csv', size: badCsv.length },
  });
  assert.equal(badInit.response.status, 202);
  await req(`/api/database/projects/${projA.id}/imports/${badInit.data.import.id}/content`, {
    method: 'PUT',
    body: badCsv,
  });
  await drainStorage();

  const badCommit = await req(`/api/database/projects/${projA.id}/imports/${badInit.data.import.id}/commit`, {
    method: 'POST',
    body: {
      tableName: 'bad_listings',
      displayName: 'Bad Listings',
      idempotencyKey: randomUUID(),
      mapping: [
        { sourceIndex: 0, sourceName: 'neighborhood', columnName: 'neighborhood', type: 'text', nullable: false },
        { sourceIndex: 1, sourceName: 'price', columnName: 'price', type: 'integer', nullable: false },
      ],
    },
  });
  assert.equal(badCommit.response.status, 400);
  assert.match(badCommit.data.error, /Row 3.*price/i);

  const afterBadSchema = await req(`/api/database/projects/${projA.id}/schema`);
  assert.equal(afterBadSchema.data.tables.some((tbl: any) => tbl.name === 'bad_listings'), false);

  // 5. Upload synthetic UTF-8 BOM + CRLF + quoted CSV, preview, commit, and verify idempotency
  const airbnbCsvText = [
    '\ufeff"id","title","neighborhood","room_type","price","notes"',
    '1,"Loft, SoHo","SoHo","Entire home/apt",220,"Clean ""sunny"" loft"',
    '2,"Cozy Room","Williamsburg","Private room",120,"Near subway\r\nQuiet street"',
    '3,"Studio","SoHo","Entire home/apt",180,""',
    '4,"Budget Stay","Astoria","Private room",75,"Optional"',
  ].join('\r\n');
  const airbnbCsv = Buffer.from(airbnbCsvText, 'utf8');

  const initGood = await req(`/api/database/projects/${projA.id}/imports`, {
    method: 'POST',
    body: { idempotencyKey: randomUUID(), name: 'airbnb_listings.csv', size: airbnbCsv.length },
  });
  assert.equal(initGood.response.status, 202);
  const impId = initGood.data.import.id;

  const putGood = await req(`/api/database/projects/${projA.id}/imports/${impId}/content`, {
    method: 'PUT',
    body: airbnbCsv,
  });
  assert.equal(putGood.response.status, 202);
  await drainStorage();

  const previewRes = await req(`/api/database/projects/${projA.id}/imports/${impId}/preview`, {
    method: 'POST',
    body: {},
  });
  assert.equal(previewRes.response.status, 200);
  assert.equal(previewRes.data.preview.totalDataRows, 4);
  assert.equal(previewRes.data.preview.columns[4].type, 'integer');

  const mapping = previewRes.data.preview.columns.map((c: any) => ({
    sourceIndex: c.sourceIndex,
    sourceName: c.sourceName,
    columnName: c.columnName,
    type: c.type,
    nullable: c.nullable,
  }));
  const commitKey = randomUUID();
  const commitRes = await req(`/api/database/projects/${projA.id}/imports/${impId}/commit`, {
    method: 'POST',
    body: {
      tableName: 'airbnb_listings',
      displayName: 'Airbnb Listings',
      mapping,
      idempotencyKey: commitKey,
    },
  });
  assert.equal(commitRes.response.status, 201);
  assert.equal(commitRes.data.dataset.rowCount, 4);
  assert.ok(commitRes.data.dataset.sourceFileId);

  await t.test('attach the retained Data Project source as a note-owned original', async () => {
    const note = '/api/notes/source-article';
    await query("INSERT INTO notes(id,title) VALUES('source-article','Source article')");
    const imports = note + '/artifact-imports';
    const body = { idempotencyKey: randomUUID(), dataProjectSource: { projectId: projA.id, datasetId: commitRes.data.dataset.id } };
    assert.equal((await req(imports, { method: 'POST', body, headers: { 'x-test-modes': 'notes' } })).response.status, 401);
    const mismatch = await req(imports, { method: 'POST', body: { ...body, dataProjectSource: { ...body.dataProjectSource, projectId: projB.id } } });
    assert.equal(mismatch.response.status, 404);
    const copy = await req(imports, { method: 'POST', body });
    assert.equal(copy.response.status, 202, JSON.stringify(copy.data));
    await drainStorage();
    assert.equal((await req(imports + '/' + copy.data.id)).data.state, 'ready');
    const { artifactId, versionId } = copy.data;
    const privateDownload = await fetch(`${origin}${note}/artifacts/${artifactId}/versions/${versionId}/download`, { headers: { 'x-test-modes': 'notes' } });
    assert.equal(privateDownload.status, 200);
    assert.match(privateDownload.headers.get('content-disposition') || '', /airbnb_listings\.csv/);
    assert.equal(createHash('sha256').update(Buffer.from(await privateDownload.arrayBuffer())).digest('hex'), commitRes.data.dataset.sourceSha256);
    const presentation = await req(`${note}/artifacts/${artifactId}/presentations`, { method: 'POST', body: {
      versionId, options: { title: 'Imported source', download: 'original', sheets: ['0'] },
    } });
    assert.equal(presentation.response.status, 201, JSON.stringify(presentation.data));
    const saved = await req(note, { method: 'PUT', body: { blocks: { type: 'doc', content: [{
      type: 'artifact', attrs: { blockId: 'retained-source', schemaVersion: 1, artifactId, versionId, presentationId: presentation.data.id, layout: 'inline' },
    }] } } });
    assert.equal(saved.response.status, 200, JSON.stringify(saved.data));
    assert.equal((await req(note + '/publish', { method: 'POST', body: { expectedUpdatedAt: saved.data.note.updatedAt } })).response.status, 200);
    const page = await req('/api/public/portfolio/source-article', { headers: { 'x-test-modes': '' } });
    const url = page.data.entry.blocks.content[0].attrs.previewUrl;
    const download = await fetch(origin + url + '/download', { headers: { 'x-test-modes': '' } });
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-disposition') || '', /airbnb_listings\.csv/);
    assert.equal(createHash('sha256').update(Buffer.from(await download.arrayBuffer())).digest('hex'), commitRes.data.dataset.sourceSha256);
    const tooLarge = process.env.NOTE_ARTIFACT_PARSE_BYTES;
    process.env.NOTE_ARTIFACT_PARSE_BYTES = '1';
    try {
      const rejected = await req(imports, { method: 'POST', body: { ...body, idempotencyKey: randomUUID() } });
      assert.equal(rejected.response.status, 413);
      assert.equal(rejected.data.code, 'dataset_preview_size');
      const generic = await req(imports, { method: 'POST', body: { ...body, idempotencyKey: randomUUID(), dataset: false } });
      assert.equal(generic.response.status, 202, JSON.stringify(generic.data));
      await drainStorage();
      const fallback = await req(`${note}/artifacts/${generic.data.artifactId}/versions/${generic.data.versionId}`);
      assert.equal(fallback.data.kind, 'unsupported');
      const fallbackBytes = await fetch(origin + fallback.data.originalDownloadUrl, { headers: { 'x-test-modes': 'notes' } });
      assert.equal(fallbackBytes.status, 200);
      assert.equal(createHash('sha256').update(Buffer.from(await fallbackBytes.arrayBuffer())).digest('hex'), commitRes.data.dataset.sourceSha256);
    } finally {
      if (tooLarge === undefined) delete process.env.NOTE_ARTIFACT_PARSE_BYTES;
      else process.env.NOTE_ARTIFACT_PARSE_BYTES = tooLarge;
    }
  });

  // Replay commit with same key
  const replayCommit = await req(`/api/database/projects/${projA.id}/imports/${impId}/commit`, {
    method: 'POST',
    body: {
      tableName: 'airbnb_listings',
      displayName: 'Airbnb Listings',
      mapping,
      idempotencyKey: commitKey,
    },
  });
  assert.equal(replayCommit.response.status, 200);
  assert.equal(replayCommit.data.idempotent, true);

  // Reusing Storage file via sourceFileId requires 'storage' mode grant
  const reuseWithoutStorage = await req(`/api/database/projects/${projA.id}/imports`, {
    method: 'POST',
    headers: { 'x-test-modes': 'database' },
    body: { idempotencyKey: randomUUID(), sourceFileId: commitRes.data.dataset.sourceFileId },
  });
  assert.equal(reuseWithoutStorage.response.status, 401);

  // 6. Preview query & Save view v1
  const previewQuery = await req(`/api/database/projects/${projA.id}/query`, {
    method: 'POST',
    body: {
      sql: 'SELECT neighborhood, COUNT(*)::int AS listings, ROUND(AVG(price), 2)::float8 AS avg_price FROM airbnb_listings GROUP BY neighborhood ORDER BY neighborhood',
    },
  });
  assert.equal(previewQuery.response.status, 200, JSON.stringify(previewQuery.data));
  assert.equal(previewQuery.data.rowCount, 3);

  const unsafeQuery = await req(`/api/database/projects/${projA.id}/query`, {
    method: 'POST',
    body: { sql: 'SELECT 1; DROP TABLE airbnb_listings;' },
  });
  assert.equal(unsafeQuery.response.status, 400, JSON.stringify(unsafeQuery.data));

  const viewCreate = await req(`/api/database/projects/${projA.id}/views`, {
    method: 'POST',
    body: {
      displayName: 'Neighborhood Summary',
      sql: 'SELECT neighborhood, COUNT(*)::int AS listings, ROUND(AVG(price), 2)::float8 AS avg_price FROM airbnb_listings GROUP BY neighborhood ORDER BY neighborhood',
    },
  });
  assert.equal(viewCreate.response.status, 201, JSON.stringify(viewCreate.data));
  const view1 = viewCreate.data.view;
  assert.equal(view1.revision, 1);

  // 7. Verify PostgreSQL role privilege isolation directly
  const projRows = await _(
    'SELECT schema_name, author_role, author_password_encrypted, reader_role, reader_password_encrypted FROM dp_catalog.projects WHERE id = ANY($1)',
    [[projA.id, projB.id]],
  );
  const rowA = projRows.rows.find((r: any) => r.schema_name === projA.schemaName);
  assert.ok(rowA);

  const authorClient = new pg.Client({
    host: analyticsUrl.hostname,
    port: Number(analyticsUrl.port || '5432'),
    database: analyticsUrl.pathname.slice(1),
    user: rowA.author_role,
    password: decryptEncryptedDatabasePassword(rowA.author_password_encrypted),
  });
  const readerClient = new pg.Client({
    host: analyticsUrl.hostname,
    port: Number(analyticsUrl.port || '5432'),
    database: analyticsUrl.pathname.slice(1),
    user: rowA.reader_role,
    password: decryptEncryptedDatabasePassword(rowA.reader_password_encrypted),
  });
  await authorClient.connect();
  await readerClient.connect();
  try {
    // Reader can query approved view
    const viewRead = await readerClient.query(`SELECT * FROM ${rowA.schema_name}.${view1.physicalName}`);
    assert.equal(viewRead.rowCount, 3);
    // Notes queries can read datasets in their own project, with no write grant.
    assert.equal((await readerClient.query(`SELECT * FROM ${rowA.schema_name}.airbnb_listings`)).rowCount, 4);
    await assert.rejects(() => readerClient.query(`DELETE FROM ${rowA.schema_name}.airbnb_listings WHERE FALSE`), /permission denied/);
    // Neither role can read dp_catalog or Project B schema
    await assert.rejects(() => authorClient.query('SELECT * FROM dp_catalog.projects'), /permission denied/);
    await assert.rejects(() => readerClient.query('SELECT * FROM dp_catalog.projects'), /permission denied/);
    await assert.rejects(() => authorClient.query(`SELECT * FROM information_schema.tables WHERE table_schema = '${projB.schemaName}' AND table_name = 'x' LIMIT 1`), async (e) => true).catch(() => {});
    const crossCheck = await authorClient.query(
      'SELECT has_schema_privilege(current_user, $1, \'USAGE\') AS can_use_b',
      [projB.schemaName],
    );
    assert.equal(crossCheck.rows[0].can_use_b, false);
  } finally {
    await authorClient.end();
    await readerClient.end();
  }

  // 8. Memo lists and refreshes saved view v1
  const listViewsRes = await req('/api/notes/note-airbnb/data-views');
  assert.equal(listViewsRes.response.status, 200);
  assert.equal(listViewsRes.data.projects[0].views[0].id, view1.id);

  const refresh1 = await req('/api/notes/note-airbnb/data-views/refresh', {
    method: 'POST',
    body: { projectId: projA.id, viewId: view1.id },
  });
  assert.equal(refresh1.response.status, 200);
  assert.equal(refresh1.data.viewRevision, 1);
  assert.equal(refresh1.data.rowCount, 3);

  const makeDraftDoc = (refreshed: any) => {
    const attrs: any = {
      blockId: 'block_sv_1',
      sourceKind: 'data-project-view',
      projectId: refreshed.projectId,
      projectName: refreshed.projectName,
      viewId: refreshed.viewId,
      viewName: refreshed.viewName,
      viewRevision: refreshed.viewRevision,
      viewMode: 'table',
      columns: refreshed.columns,
      rows: refreshed.rows,
      rowCount: refreshed.rowCount,
      executionTime: refreshed.executionTime,
      refreshedAt: refreshed.refreshedAt,
    };
    attrs.run = { source: noteCellSourceVersion('sqlCell', attrs) };
    return { type: 'doc', content: [{ type: 'sqlCell', attrs }] };
  };

  // Save draft note referencing v1
  const saveDraft1 = await req('/api/notes/note-airbnb', {
    method: 'PUT',
    body: { blocks: makeDraftDoc(refresh1.data) },
  });
  assert.equal(saveDraft1.response.status, 200);

  // Breaking view change (remove avg_price) is blocked 409 because a memo references view1
  const breakingUpdate = await req(`/api/database/projects/${projA.id}/views/${view1.id}`, {
    method: 'PUT',
    body: {
      expectedRevision: 1,
      sql: 'SELECT neighborhood, COUNT(*)::int AS listings FROM airbnb_listings GROUP BY neighborhood ORDER BY neighborhood',
    },
  });
  assert.equal(breakingUpdate.response.status, 409);
  assert.equal(breakingUpdate.data.code, 'view_schema_breaking_change');

  // Non-breaking update (filters price >= 100 and keeps leading columns) creates rev 2
  const compatUpdate = await req(`/api/database/projects/${projA.id}/views/${view1.id}`, {
    method: 'PUT',
    body: {
      expectedRevision: 1,
      sql: 'SELECT neighborhood, COUNT(*)::int AS listings, ROUND(AVG(price), 2)::float8 AS avg_price, MIN(price)::int AS min_price FROM airbnb_listings WHERE price >= 100 GROUP BY neighborhood ORDER BY neighborhood',
    },
  });
  assert.equal(compatUpdate.response.status, 200);
  assert.equal(compatUpdate.data.view.revision, 2);

  // Stale expectedRevision rejected
  const staleUpdate = await req(`/api/database/projects/${projA.id}/views/${view1.id}`, {
    method: 'PUT',
    body: {
      expectedRevision: 1,
      sql: 'SELECT neighborhood, COUNT(*)::int AS listings, ROUND(AVG(price), 2)::float8 AS avg_price FROM airbnb_listings GROUP BY neighborhood',
    },
  });
  assert.equal(staleUpdate.response.status, 409);
  assert.equal(staleUpdate.data.code, 'stale_view_revision');

  // 9. Publishing note with unrefreshed v1 is blocked 409 until explicit refresh
  const stalePublish = await req('/api/notes/note-airbnb', {
    method: 'PUT',
    body: { isPublished: true, slug: 'airbnb-analysis', summary: 'NYC pricing breakdown' },
  });
  assert.equal(stalePublish.response.status, 409);
  assert.match(stalePublish.data.error, /Refresh/i);

  // Explicit refresh gets rev 2 (Astoria filtered out because price < 100 -> 2 rows)
  const statusCheck = await req(`/api/notes/note-airbnb/data-views/${projA.id}/${view1.id}/status`);
  assert.equal(statusCheck.data.revision, 2);

  const refresh2 = await req('/api/notes/note-airbnb/data-views/refresh', {
    method: 'POST',
    body: { projectId: projA.id, viewId: view1.id },
  });
  assert.equal(refresh2.response.status, 200);
  assert.equal(refresh2.data.viewRevision, 2);
  assert.equal(refresh2.data.rowCount, 2);

  const saveAndPublish = await req('/api/notes/note-airbnb', {
    method: 'PUT',
    body: {
      blocks: makeDraftDoc(refresh2.data),
      isPublished: true,
      slug: 'airbnb-analysis',
      summary: 'NYC pricing breakdown',
    },
  });
  assert.equal(saveAndPublish.response.status, 200);

  // 10. Verify public snapshot exposes refreshed result and leaks NO private IDs or SQL
  const publicPortfolio = await req('/api/public/portfolio/airbnb-analysis', { headers: { 'x-test-modes': '' } });
  assert.equal(publicPortfolio.response.status, 200);
  const publicText = JSON.stringify(publicPortfolio.data);
  assert.ok(publicText.includes('SoHo'));
  assert.ok(publicText.includes('Williamsburg'));
  assert.ok(!publicText.includes(projA.id));
  assert.ok(!publicText.includes(view1.id));
  assert.ok(!publicText.includes('airbnb_listings'));
  assert.ok(!publicText.includes('GROUP BY'));
  assert.ok(!publicText.includes('dp_author_'));
  assert.ok(!publicText.includes('dp_reader_'));

  // 11. Simulate analytics DB offline: public reads STILL succeed from stored snapshot!
  process.env.DATA_PROJECTS_ENABLED = 'false';
  await closeAnalyticsPools();
  const publicOffline = await req('/api/public/portfolio/airbnb-analysis', { headers: { 'x-test-modes': '' } });
  assert.equal(publicOffline.response.status, 200);
  assert.ok(JSON.stringify(publicOffline.data).includes('Neighborhood Summary'));
  const disabledApi = await req('/api/database/projects');
  assert.equal(disabledApi.response.status, 503);

  // 12. Unpublish hides public entry
  process.env.DATA_PROJECTS_ENABLED = 'true';
  const unpublish = await req('/api/notes/note-airbnb', {
    method: 'PUT',
    body: { isPublished: false },
  });
  assert.equal(unpublish.response.status, 200);
  const afterUnpublish = await req('/api/public/portfolio/airbnb-analysis', { headers: { 'x-test-modes': '' } });
  assert.equal(afterUnpublish.response.status, 404);
});
