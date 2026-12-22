import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { PORTFOLIO_CATEGORIES, validatePortfolioMetadata } from '@memolab/config';
import publicRoutes from '../../server/routes/public.js';
import notesRoutes from '../../server/routes/notes.js';
import { pool } from '../../server/db/pg.js';
import { filterAndSortPublicNotes } from '../../server/services/noteStars.js';

test('PORTFOLIO_CATEGORIES supports expanded memo categories and validates metadata cleanly', () => {
  for (const key of ['analytics', 'data-engineering', 'machine-learning', 'software', 'research', 'finance', 'product', 'guides', 'design', 'general']) {
    assert.ok(Object.hasOwn(PORTFOLIO_CATEGORIES, key), `Expected category ${key}`);
    const parsed = validatePortfolioMetadata({ category: key, tags: ['SQL', 'SQL', ' Weekly '] });
    assert.equal(parsed.category, key);
    assert.deepEqual(parsed.tags, ['SQL', 'Weekly']);
  }
  assert.throws(() => validatePortfolioMetadata({ category: 'nonexistent-category' }), /Select a valid category/);
});

test('filterAndSortPublicNotes ranks hot-week, hot-month, and popular independently and filters by category, tag, and query', () => {
  const entries = [
    {
      id: 'memo-old-giant',
      kind: 'article' as const,
      title: 'Legacy SQL Guide',
      summary: 'Deep dive into window functions',
      category: 'guides' as const,
      tags: ['SQL', 'Postgres'],
      publishedAt: '2026-01-10T00:00:00Z',
      canonicalPath: '/p/alice/legacy-sql',
      starCount: 40,
      starsMonth: 4,
      starsWeek: 1,
    },
    {
      id: 'memo-month-leader',
      kind: 'article' as const,
      title: 'Quarterly Revenue Model',
      summary: 'Cohort revenue dashboard',
      category: 'finance' as const,
      tags: ['Finance', 'DuckDB'],
      publishedAt: '2026-12-01T00:00:00Z',
      canonicalPath: '/p/bob/quarterly-revenue',
      starCount: 18,
      starsMonth: 16,
      starsWeek: 3,
    },
    {
      id: 'memo-week-hot',
      kind: 'project' as const,
      title: 'Jakarta Transit Pulse',
      summary: 'Live station counts',
      category: 'analytics' as const,
      tags: ['Transit', 'DuckDB'],
      publishedAt: '2026-12-20T00:00:00Z',
      canonicalPath: '/p/alice/jakarta-transit',
      starCount: 9,
      starsMonth: 9,
      starsWeek: 9,
    },
  ];

  assert.deepEqual(
    filterAndSortPublicNotes(entries, { sort: 'hot-week' }).map((e) => e.id),
    ['memo-week-hot', 'memo-month-leader', 'memo-old-giant'],
  );
  assert.deepEqual(
    filterAndSortPublicNotes(entries, { sort: 'hot-month' }).map((e) => e.id),
    ['memo-month-leader', 'memo-week-hot', 'memo-old-giant'],
  );
  assert.deepEqual(
    filterAndSortPublicNotes(entries, { sort: 'popular' }).map((e) => e.id),
    ['memo-old-giant', 'memo-month-leader', 'memo-week-hot'],
  );
  assert.deepEqual(
    filterAndSortPublicNotes(entries, { category: 'finance' }).map((e) => e.id),
    ['memo-month-leader'],
  );
  assert.deepEqual(
    filterAndSortPublicNotes(entries, { tag: 'duckdb' }).map((e) => e.id),
    ['memo-week-hot', 'memo-month-leader'],
  );
  assert.deepEqual(
    filterAndSortPublicNotes(entries, { q: 'Guides' }).map((e) => e.id),
    ['memo-old-giant'],
  );
});

test('public star endpoint toggles stars per voter, tracks weekly/monthly counts, rejects drafts, and notes/summary exposes category and tags', async () => {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const publishedNotes = new Map<string, any>([
    [
      'note-a',
      {
        note_id: 'note-a',
        published_at: new Date(now - 2 * DAY).toISOString(),
        updated_at: new Date(now - 2 * DAY).toISOString(),
        author_username: 'alice',
        author_display_name: 'Alice',
        snapshot_json: {
          id: 'note-a',
          kind: 'article',
          title: 'Weekly Star Leader',
          summary: 'Fresh memo',
          slug: 'weekly-leader',
          canonicalPath: '/p/alice/weekly-leader',
          category: 'research',
          tags: ['Forecasting', 'DuckDB'],
        },
      },
    ],
    [
      'note-b',
      {
        note_id: 'note-b',
        published_at: new Date(now - 20 * DAY).toISOString(),
        updated_at: new Date(now - 20 * DAY).toISOString(),
        author_username: 'alice',
        author_display_name: 'Alice',
        snapshot_json: {
          id: 'note-b',
          kind: 'article',
          title: 'Monthly Star Leader',
          summary: 'Steady favorite',
          slug: 'monthly-leader',
          canonicalPath: '/p/alice/monthly-leader',
          category: 'finance',
          tags: ['Markets'],
        },
      },
    ],
  ]);

  // Seed historical stars: note-b has 2 stars from 15 days ago (within month, outside week).
  const stars: Array<{ note_id: string; voter_key: string; user_id: string | null; created_at: number }> = [
    { note_id: 'note-b', voter_key: 'user:old1', user_id: 'old1', created_at: now - 15 * DAY },
    { note_id: 'note-b', voter_key: 'user:old2', user_id: 'old2', created_at: now - 12 * DAY },
  ];

  const originalConnect = pool.connect;
  const originalQuery = pool.query;

  const query = async (sql: string, params: any[] = []) => {
    if (sql.includes('FROM note_stars') && sql.includes('GROUP BY note_id')) {
      const ids: string[] = params[0] || [];
      const voterKey: string = params[1] || '';
      const rows = ids
        .map((id) => {
          const matching = stars.filter((s) => s.note_id === id);
          if (matching.length === 0) return null;
          return {
            note_id: id,
            star_count: matching.length,
            stars_week: matching.filter((s) => s.created_at >= now - 7 * DAY).length,
            stars_month: matching.filter((s) => s.created_at >= now - 30 * DAY).length,
            starred: matching.some((s) => s.voter_key === voterKey),
          };
        })
        .filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT id FROM notes WHERE id = $1 AND is_published = TRUE')) {
      return publishedNotes.has(params[0]) ? { rows: [{ id: params[0] }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('SELECT note_id FROM note_stars WHERE note_id = $1 AND voter_key = $2')) {
      const hit = stars.find((s) => s.note_id === params[0] && s.voter_key === params[1]);
      return hit ? { rows: [{ note_id: hit.note_id }], rowCount: 1 } : { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('INSERT INTO note_stars')) {
      const exists = stars.some((s) => s.note_id === params[0] && s.voter_key === params[1]);
      if (!exists) {
        stars.push({ note_id: params[0], voter_key: params[1], user_id: params[2], created_at: now });
      }
      return { rows: [], rowCount: exists ? 0 : 1 };
    }
    if (sql.startsWith('DELETE FROM note_stars')) {
      const before = stars.length;
      for (let i = stars.length - 1; i >= 0; i--) {
        if (stars[i].note_id === params[0] && stars[i].voter_key === params[1]) stars.splice(i, 1);
      }
      return { rows: [], rowCount: before - stars.length };
    }
    if (sql.includes('FROM note_publications')) {
      return { rows: [...publishedNotes.values()], rowCount: publishedNotes.size };
    }
    if (sql.includes("n.portfolio_metadata->>'category'")) {
      return {
        rows: [
          {
            id: 'note-a',
            title: 'Weekly Star Leader',
            icon: 'FileText',
            icon_color: null,
            parent_id: null,
            sort_order: 0,
            is_favorite: false,
            is_published: true,
            portfolio_kind: 'article',
            supporting: false,
            category: 'research',
            tags: ['Forecasting', 'DuckDB'],
            technologies: ['DuckDB'],
            languages: ['SQL'],
            project_root_id: null,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };

  pool.connect = (async () => ({ query, release() {} })) as any;
  pool.query = query as any;

  const sessions = new Map<string, Record<string, any>>();
  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    const key = String(req.headers['x-test-session'] || 'default');
    if (!sessions.has(key)) {
      sessions.set(key, key === 'signed-in' ? { userId: 'u-1', username: 'alice', role: 'admin' } : {});
    }
    req.session = sessions.get(key);
    next();
  });
  app.use('/api/public', publicRoutes);
  app.use('/api/notes', notesRoutes);

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;

    // Anonymous guest stars note-a
    const starRes = await fetch(`${base}/api/public/notes/note-a/star`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-session': 'guest-1' },
      body: JSON.stringify({ starred: true }),
    });
    assert.equal(starRes.status, 200);
    const starData = await starRes.json();
    assert.equal(starData.starred, true);
    assert.equal(starData.starCount, 1);
    assert.equal(starData.starsWeek, 1);
    assert.equal(starData.starsMonth, 1);

    // Hot this week should put note-a first (1 star this week vs 0 for note-b)
    const hotWeek = await (await fetch(`${base}/api/public/notes?sort=hot-week`, {
      headers: { 'x-test-session': 'guest-1' },
    })).json();
    assert.deepEqual(hotWeek.notes.map((n: any) => n.id), ['note-a', 'note-b']);
    assert.equal(hotWeek.notes[0].starred, true);

    // Popular this month should put note-b first (2 stars this month vs 1 for note-a)
    const hotMonth = await (await fetch(`${base}/api/public/notes?sort=hot-month`, {
      headers: { 'x-test-session': 'guest-1' },
    })).json();
    assert.deepEqual(hotMonth.notes.map((n: any) => n.id), ['note-b', 'note-a']);

    // Category & tag filtering on /api/public/notes
    const byCategory = await (await fetch(`${base}/api/public/notes?category=research`)).json();
    assert.deepEqual(byCategory.notes.map((n: any) => n.id), ['note-a']);

    const byTag = await (await fetch(`${base}/api/public/notes?tag=markets`)).json();
    assert.deepEqual(byTag.notes.map((n: any) => n.id), ['note-b']);

    // Unpublished note returns 404 on star
    const draftStar = await fetch(`${base}/api/public/notes/unpublished-id/star`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-session': 'guest-1' },
      body: JSON.stringify({ starred: true }),
    });
    assert.equal(draftStar.status, 404);

    // Invalid payload returns 400
    const badStar = await fetch(`${base}/api/public/notes/note-a/star`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-session': 'guest-1' },
      body: JSON.stringify({ starred: 'yes' }),
    });
    assert.equal(badStar.status, 400);

    // Unstar note-a
    const unstarRes = await fetch(`${base}/api/public/notes/note-a/star`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-session': 'guest-1' },
      body: JSON.stringify({ starred: false }),
    });
    assert.equal(unstarRes.status, 200);
    const unstarData = await unstarRes.json();
    assert.equal(unstarData.starred, false);
    assert.equal(unstarData.starCount, 0);

    // Workspace /api/notes/summary includes category and deduplicated tags
    const summaryRes = await fetch(`${base}/api/notes/summary`, {
      headers: { 'x-test-session': 'signed-in' },
    });
    assert.equal(summaryRes.status, 200);
    const summaryData = await summaryRes.json();
    assert.equal(summaryData.notes[0].category, 'research');
    assert.deepEqual(summaryData.notes[0].tags, ['Forecasting', 'DuckDB', 'SQL']);
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
