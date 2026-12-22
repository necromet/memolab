import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import notesRoutes from '../../server/routes/notes.js';
import publicRoutes from '../../server/routes/public.js';
import { pool } from '../../server/db/pg.js';
import { saveNote } from '../../services/apiDatabaseAdapter.js';

test('listed public notes appear in /api/public/notes while drafts, supporting memos, and unpublished notes stay excluded', async () => {
  const blocks = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Public article body' }] }] };
  const row: Record<string, any> = {
    id: 'publishing-note', user_id: 'user_1', title: 'Publishing note', icon: 'FileText', sort_order: 0,
    blocks_json: JSON.stringify(blocks), is_published: false, slug: null, summary: null,
    published_at: null, updated_at: '2026-10-13T00:00:00Z',
  };
  const draft = { ...row, id: 'private-note', title: 'Private note' };
  let publication: any = null;
  const paths = new Map<string, string>();
  const originalConnect = pool.connect;
  const originalQuery = pool.query;
  const originalFetch = globalThis.fetch;
  const query = async (sql: string, params: any[] = []) => {
    if (sql.startsWith('SELECT username, display_name FROM users')) {
      return { rows: [{ username: 'alice', display_name: 'Alice' }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM notes WHERE id = $1 AND user_id = $2')) {
      return params[0] === row.id && params[1] === 'user_1' ? { rows: [{ id: row.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('UPDATE notes SET title')) {
      Object.assign(row, {
        title: params[0], icon: params[1], cover_url: params[2], parent_id: params[3], sort_order: params[4],
        blocks_json: params[5], is_favorite: params[6], is_published: params[7],
        slug: params[8], summary: params[9], published_at: params[10], icon_color: params[11],
        portfolio_kind: params[12], portfolio_project_key: params[13], portfolio_metadata: JSON.parse(params[14]),
      });
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.includes('FOR UPDATE')) return { rows: [{ ...row, matches: true }], rowCount: 1 };
    if (sql.startsWith('UPDATE notes SET is_published=TRUE')) { row.is_published = true; row.published_at = params[1]; return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('INSERT INTO note_publications')) {
      publication = { note_id: row.id, snapshot_json: JSON.parse(params[1]), source_fingerprint: params[2], published_at: publication?.published_at || new Date().toISOString(), updated_at: new Date().toISOString(), author_username: 'alice', author_display_name: 'Alice' }; return { rows: [publication], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO portfolio_publication_paths')) { paths.set(String(params[1]).toLowerCase(), params[2]); return { rows: [], rowCount: 1 }; }
    if (sql.includes('FROM portfolio_publication_paths') || sql.startsWith('SELECT id FROM notes')) return { rows: [], rowCount: 0 };
    if (sql.includes('FROM note_publications')) {
      assert.match(sql, /n\.is_published\s*=\s*TRUE/);
      const lookup = params[0] ? String(params[0]).toLowerCase() : '';
      return { rows: publication && row.is_published && (!params.length || paths.has(lookup) || params[0] === row.id) ? [publication] : [], rowCount: 1 };
    }
    if (sql.includes('FROM notes')) return { rows: [{ ...row, published_fingerprint: publication?.source_fingerprint, published_slug: publication?.snapshot_json.slug }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  pool.connect = (async () => ({ query, release() {} })) as any;
  pool.query = query as any;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.session = { userId: 'user_1', username: 'alice', role: 'admin' }; next(); });
  app.use('/api/notes', notesRoutes);
  app.use('/api/public', publicRoutes);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    globalThis.fetch = ((input, init) => originalFetch(typeof input === 'string' && input.startsWith('/api/') ? `${base}${input}` : input, init)) as typeof fetch;
    const article = (slug: string) => fetch(`${base}/api/public/notes/${slug}`);
    const initialList = await fetch(`${base}/api/public/notes`);
    assert.equal(initialList.status, 200);
    assert.deepEqual((await initialList.json()).notes, []);
    assert.equal((await fetch(`${base}/api/public/pages`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/portfolio`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/projects`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/users/alice/notes`)).status, 404);
    assert.equal((await article(row.id)).status, 404);

    const saved = await saveNote(row.id, { isPublished: true, slug: 'public-analysis', summary: 'Public summary' });
    assert.equal(saved.isPublished, true);
    assert.equal(saved.slug, 'public-analysis');
    assert.equal(saved.summary, 'Public summary');
    assert.ok(saved.publishedAt);
    const listedRes = await fetch(`${base}/api/public/notes`);
    assert.equal(listedRes.status, 200);
    const listedNotes = (await listedRes.json()).notes;
    assert.equal(listedNotes.length, 1);
    assert.equal(listedNotes[0].id, row.id);
    assert.equal(listedNotes[0].slug, 'public-analysis');
    assert.equal((await fetch(`${base}/api/public/users/alice/notes`)).status, 404);
    const sharedNote = (await (await article('public-analysis')).json()).note;
    assert.equal(sharedNote.id, row.id);
    assert.equal(sharedNote.slug, 'public-analysis');
    assert.equal(sharedNote.summary, 'Public summary');
    assert.deepEqual(sharedNote.blocks, blocks);
    assert.equal((await article(row.id)).status, 200);
    assert.equal((await article(draft.id)).status, 404);

    const firstPublishedAt = saved.publishedAt;
    await saveNote(row.id, { title: 'Edited title' });
    assert.equal((await (await article('public-analysis')).json()).note.title, 'Publishing note', 'draft edits must not change a shared snapshot');
    assert.equal((await saveNote(row.id, { isPublished: true })).hasUnpublishedChanges, false);
    assert.equal((await (await article('public-analysis')).json()).note.title, 'Edited title');
    assert.equal((await (await article('public-analysis')).json()).note.publishedAt, firstPublishedAt);
    const supporting = { supporting: true, languages: ['Python'], technologies: ['Flask'], githubLink: 'https://github.com/necromet/ai-receipt-agent' };
    await saveNote(row.id, { isPublished: true, portfolioMetadata: supporting });
    assert.equal((await fetch(`${base}/api/public/portfolio`)).status, 404);
    const afterSupporting = await (await fetch(`${base}/api/public/notes`)).json();
    assert.deepEqual(afterSupporting.notes, [], 'supporting memos must stay unlisted in /api/public/notes');
    const direct = await (await fetch(`${base}/api/public/portfolio/public-analysis`)).json();
    for (const [field, value] of Object.entries(supporting)) assert.deepEqual(direct.entry[field], value);
    const tabbed = { type: 'doc', content: [{ type: 'noteTabs', attrs: { blockId: 'report-tabs' }, content: [
      { type: 'noteTabPanel', attrs: { blockId: 'summary-tab', title: 'Summary' }, content: blocks.content },
      { type: 'noteTabPanel', attrs: { blockId: 'results-tab', title: 'Results' }, content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Cross-panel results' }] },
      ] },
    ] }] };
    const updateBlocks = (value: unknown) => fetch(`${base}/api/notes/${row.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks: value }),
    });
    for (const badTabs of [
      { ...tabbed, content: tabbed.content[0].content },
      { ...tabbed, content: [{ ...tabbed.content[0], content: [] }] },
      { ...tabbed, content: [{ ...tabbed.content[0], content: [tabbed.content[0].content[0], tabbed.content[0].content[0]] }] },
      { ...tabbed, content: [{ ...tabbed.content[0], attrs: { blockId: 'report-tabs', active: 'results-tab' } }] },
      { ...tabbed, content: [{ type: 'blockquote', content: tabbed.content }] },
      { ...tabbed, content: [{ ...tabbed.content[0], content: [{ type: 'noteTabPanel', attrs: { blockId: 'broken-tab', title: 'Broken' }, content: [{ type: 'tableRow', content: [] }] }] }] },
    ]) {
      assert.equal((await updateBlocks(badTabs)).status, 400);
      assert.equal((await fetch(`${base}/api/notes`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocks: badTabs }),
      })).status, 400);
    }
    const tabSave = await updateBlocks(tabbed);
    assert.equal(tabSave.status, 200);
    const draftBlocks = (await tabSave.json()).note.blocks;
    assert.ok(draftBlocks.content[0].content[1].content[0].attrs.blockId);
    assert.deepEqual((await (await article('public-analysis')).json()).note.blocks, blocks);
    await saveNote(row.id, { isPublished: true });
    assert.deepEqual((await (await article('public-analysis')).json()).note.blocks, draftBlocks);
    const unpublished = await saveNote(row.id, { isPublished: false, summary: null });
    assert.equal(unpublished.isPublished, false);
    assert.equal(unpublished.publishedAt, null);
    assert.equal(unpublished.summary, null);
    assert.equal((await article('public-analysis')).status, 404);
    assert.equal((await article(row.id)).status, 404);
  } finally {
    globalThis.fetch = originalFetch;
    pool.connect = originalConnect;
    pool.query = originalQuery;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
