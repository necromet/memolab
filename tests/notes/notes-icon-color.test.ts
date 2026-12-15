import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import notesRoutes from '../../server/routes/notes.js';
import { pool } from '../../server/db/pg.js';
import { saveNote } from '../../services/apiDatabaseAdapter.js';

test('color saves reject an outdated API that silently ignores the requested color', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ note: { id: 'old-note', icon: 'Star' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  try {
    await assert.rejects(saveNote('old-note', { iconColor: '#3b82f6' }), /Restart the lab backend/);
    await assert.rejects(saveNote('old-note', { iconColor: null }), /Restart the lab backend/);
    assert.equal((await saveNote('old-note', { title: 'Normal edit' })).id, 'old-note');
  } finally { globalThis.fetch = originalFetch; }
});

test('note icon colors round-trip, survive other edits, reset, and reject invalid values', async () => {
  const row = { id: 'color-note', title: 'Color note', icon: 'FileText', icon_color: null as string | null, blocks_json: '[]', sort_order: 0, updated_at: '2026-10-10T00:00:00Z' };
  const originalConnect = pool.connect;
  const originalQuery = pool.query;
  const query = async (sql: string, params: any[] = []) => {
    if (sql.startsWith('UPDATE notes SET title')) {
      row.title = params[0];
      row.icon = params[1];
      row.icon_color = params[11];
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT')) return { rows: [{ ...row, matches: true }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  pool.connect = (async () => ({ query, release() {} })) as any;
  pool.query = query as any;
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => { req.session = { userId: 'user_1', username: 'admin', role: 'admin' }; next(); });
  app.use('/notes', notesRoutes);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/notes`;
    const save = (body: unknown) => fetch(`${base}/color-note`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await (await save({ iconColor: '#3b82f6' })).json()).note.iconColor, '#3b82f6');
    assert.equal((await (await fetch(`${base}/color-note`)).json()).note.iconColor, '#3b82f6');
    assert.equal((await (await fetch(base)).json()).notes[0].iconColor, '#3b82f6');
    assert.equal((await (await save({ icon: 'Star', title: 'Renamed' })).json()).note.iconColor, '#3b82f6');
    for (const iconColor of ['red', '#fff', 'url(example)', ['#ffffff']]) assert.equal((await save({ iconColor })).status, 400);
    assert.equal(row.icon_color, '#3b82f6');
    assert.equal((await (await save({ iconColor: null })).json()).note.iconColor, null);
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
