import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import express from 'express';
import notesRoutes from '../../server/routes/notes';
import settingsRoutes from '../../server/routes/settings';
import { requireAdmin, requireAuth } from '../../server/middleware/auth';
import { pool } from '../../server/db/pg';

/** Dispatch an HTTP request directly through an Express app without binding a TCP socket. */
async function invokeApp(
  app: express.Express,
  options: { method: string; url: string; body?: unknown; session?: Record<string, unknown> },
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req: any = new EventEmitter();
    req.method = options.method;
    req.url = options.url;
    req.originalUrl = options.url;
    req.headers = { 'content-type': 'application/json' };
    req.body = options.body ?? {};
    req.session = options.session ?? {};
    req.get = (name: string) => req.headers[name.toLowerCase()];
    req.header = req.get;
    req.socket = { remoteAddress: '127.0.0.1' };
    req.connection = req.socket;

    let statusCode = 200;
    const headers: Record<string, string> = {};
    let finished = false;
    const res: any = new EventEmitter();
    res.locals = {};
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = (k: string, v: string) => { headers[k.toLowerCase()] = String(v); };
    res.getHeader = (k: string) => headers[k.toLowerCase()];
    res.set = (k: string | Record<string, string>, v?: string) => {
      if (typeof k === 'string') res.setHeader(k, v ?? '');
      else Object.entries(k).forEach(([key, val]) => res.setHeader(key, val));
      return res;
    };
    res.status = (code: number) => { statusCode = code; res.statusCode = code; return res; };
    res.json = (payload: any) => {
      if (finished) return res;
      finished = true;
      res.headersSent = true;
      resolve({ status: statusCode, body: payload });
      return res;
    };
    res.send = (payload: any) => {
      if (finished) return res;
      finished = true;
      res.headersSent = true;
      let parsed = payload;
      if (typeof payload === 'string') {
        try { parsed = JSON.parse(payload); } catch { /* keep string */ }
      }
      resolve({ status: statusCode, body: parsed });
      return res;
    };
    res.end = (payload?: any) => {
      if (finished) return res;
      finished = true;
      res.headersSent = true;
      resolve({ status: statusCode, body: payload });
      return res;
    };

    (app as any)(req, res, (err: any) => {
      if (err) reject(err);
      else if (!finished) resolve({ status: 404, body: { error: 'Not found' } });
    });
  });
}

test('members only see and mutate their own notes, are blocked from admin routes, and admins can moderate publications', async () => {
  const notes = [
    {
      id: 'note-alice',
      user_id: 'user_alice',
      title: 'Alice Private Memo',
      icon: 'FileText',
      icon_color: null,
      cover_url: null,
      parent_id: null,
      sort_order: 0,
      blocks_json: '[]',
      is_favorite: false,
      is_published: true,
      slug: 'alice-memo',
      summary: null,
      published_at: '2026-12-01T00:00:00Z',
      portfolio_kind: 'article',
      portfolio_project_key: null,
      portfolio_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'note-bob',
      user_id: 'user_bob',
      title: 'Bob Private Memo',
      icon: 'FileText',
      icon_color: null,
      cover_url: null,
      parent_id: null,
      sort_order: 0,
      blocks_json: '[]',
      is_favorite: false,
      is_published: false,
      slug: null,
      summary: null,
      published_at: null,
      portfolio_kind: 'article',
      portfolio_project_key: null,
      portfolio_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
  ];

  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  const mockQuery = async (sql: string, params: any[] = []) => {
    const q = sql.trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(q)) return { rows: [], rowCount: 0 };
    if (q.startsWith('SELECT id FROM notes WHERE id = $1 AND user_id = $2')) {
      const found = notes.find(n => n.id === params[0] && n.user_id === params[1]);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }
    if (q.startsWith('SELECT id FROM notes WHERE id = $1')) {
      const found = notes.find(n => n.id === params[0]);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }
    if (q.includes('WHERE n.id = $1 AND n.user_id = $2')) {
      const found = notes.find(n => n.id === params[0] && n.user_id === params[1]);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }
    if (q.includes('WHERE n.user_id = $1 ORDER BY')) {
      const owned = notes.filter(n => n.user_id === params[0]);
      return { rows: owned, rowCount: owned.length };
    }
    if (q.startsWith('DELETE FROM note_project_pages')) return { rows: [], rowCount: 0 };
    if (q.startsWith('UPDATE notes SET is_published = FALSE')) {
      const target = notes.find(n => n.id === params[0]);
      if (target) { target.is_published = false; target.published_at = null; }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (q.includes('FROM notes n') && q.includes('JOIN note_publications p ON p.note_id = n.id')) {
      const pub = notes.filter(n => n.is_published).map(n => ({
        id: n.id,
        title: n.title,
        slug: n.slug,
        published_at: n.published_at,
        canonical_path: `/p/alice/${n.slug}`,
        author_username: 'alice',
        author_display_name: 'Alice',
      }));
      return { rows: pub, rowCount: pub.length };
    }
    return { rows: [], rowCount: 0 };
  };

  pool.query = mockQuery as any;
  pool.connect = (async () => ({ query: mockQuery, release() {} })) as any;

  const app = express();
  app.use('/api', requireAuth);
  app.use('/api/notes', notesRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/storage', requireAdmin, (_req, res) => res.json({ ok: true }));
  app.use('/api/database', requireAdmin, (_req, res) => res.json({ ok: true }));

  const alice = { userId: 'user_alice', username: 'alice', role: 'member' };
  const bob = { userId: 'user_bob', username: 'bob', role: 'member' };
  const admin = { userId: 'user_admin', username: 'admin', role: 'admin' };

  try {
    // Alice sees only her own memo in list and cannot read/edit/delete Bob's memo
    const aliceList = await invokeApp(app, { method: 'GET', url: '/api/notes', session: alice });
    assert.equal(aliceList.status, 200);
    assert.deepEqual(aliceList.body.notes.map((n: any) => n.id), ['note-alice']);

    const aliceReadBob = await invokeApp(app, { method: 'GET', url: '/api/notes/note-bob', session: alice });
    assert.equal(aliceReadBob.status, 404);

    const aliceEditBob = await invokeApp(app, { method: 'PUT', url: '/api/notes/note-bob', session: alice, body: { title: 'Hacked' } });
    assert.equal(aliceEditBob.status, 404);

    const aliceDeleteBob = await invokeApp(app, { method: 'DELETE', url: '/api/notes/note-bob', session: alice });
    assert.equal(aliceDeleteBob.status, 404);

    // Bob cannot read Alice's draft either
    const bobReadAlice = await invokeApp(app, { method: 'GET', url: '/api/notes/note-alice', session: bob });
    assert.equal(bobReadAlice.status, 404);

    // Members are blocked from global storage, database explorer, and admin moderation
    assert.equal((await invokeApp(app, { method: 'GET', url: '/api/storage', session: alice })).status, 403);
    assert.equal((await invokeApp(app, { method: 'GET', url: '/api/database', session: alice })).status, 403);
    assert.equal((await invokeApp(app, { method: 'GET', url: '/api/settings/admin/publications', session: alice })).status, 403);
    assert.equal((await invokeApp(app, { method: 'POST', url: '/api/settings/admin/notes/note-alice/unpublish', session: bob })).status, 403);

    // Admin can access storage, database, list published memos across users, and unpublish abusive memos
    assert.equal((await invokeApp(app, { method: 'GET', url: '/api/storage', session: admin })).status, 200);
    assert.equal((await invokeApp(app, { method: 'GET', url: '/api/database', session: admin })).status, 200);

    const pubs = await invokeApp(app, { method: 'GET', url: '/api/settings/admin/publications', session: admin });
    assert.equal(pubs.status, 200);
    assert.equal(pubs.body.publications.length, 1);
    assert.equal(pubs.body.publications[0].authorUsername, 'alice');

    const unpub = await invokeApp(app, { method: 'POST', url: '/api/settings/admin/notes/note-alice/unpublish', session: admin });
    assert.equal(unpub.status, 200);
    assert.equal(notes[0].is_published, false);
  } finally {
    pool.query = originalQuery;
    pool.connect = originalConnect;
  }
});
