import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import notesRoutes from '../../server/routes/notes';
import publicRoutes from '../../server/routes/public';
import { requireAuth } from '../../server/middleware/auth';
import { pool } from '../../server/db/pg';
import { noteImagePath } from '../../lib/native-agent/noteImagePaths';

const imageId = `image_${'a'.repeat(40)}`, noteId = 'image-note';
const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS4cAAAAASUVORK5CYII=', 'base64');
test('note images require Notes access; published images require an accepted reference and become unavailable on unpublish', async () => {
  let unlocked = false, published = false, referenced = false;
  const original = pool.query;
  const document = () => ({ type: 'doc', content: referenced ? [{ type: 'image', attrs: { src: noteImagePath(noteId, imageId), alt: 'Image' } }] : [{ type: 'paragraph' }] });
  pool.query = (async (sql: string, params: any[]) => {
    if (sql.startsWith('SELECT id FROM notes WHERE id = $1 AND user_id = $2')) {
      return { rows: params[0] === noteId && params[1] === 'user_1' ? [{ id: noteId }] : [] };
    }
    if (sql.includes('FROM note_image_assets')) {
      assert.match(sql, /a.note_id=\$1 AND a.id=\$2/);
      return { rows: params[0] === noteId && params[1] === imageId && (!sql.includes('n.is_published=TRUE') || published) ? [{ id: imageId, note_id: noteId, mime_type: 'image/png', image_data: bytes, is_published: published, snapshot_json: { id: noteId, blocks: document() } }] : [] };
    }
    if (sql.includes('FROM note_publications')) return { rows: published && (!params?.length || params[0] === noteId) ? [{ note_id: noteId, snapshot_json: { id: noteId, title: 'Images', slug: noteId, canonicalPath: `/projects/${noteId}`, blocks: document() } }] : [] };
    if (sql.includes('FROM note_stars')) return { rows: [] };
    throw new Error(`Unexpected query ${sql}`);
  }) as any;
  const app = express();
  app.use((req: any, _res, next) => { req.session = unlocked ? { userId: 'user_1' } : {}; next(); });
  app.use('/api/public', publicRoutes);
  app.use('/api', requireAuth);
  app.use('/api/notes', notesRoutes);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const privateUrl = `${origin}${noteImagePath(noteId, imageId)}`, publicUrl = `${origin}/api/public/notes/${noteId}/images/${imageId}`;
    assert.equal((await fetch(privateUrl)).status, 401);
    unlocked = true;
    const imported = await fetch(privateUrl);
    assert.equal(imported.status, 200); assert.equal(imported.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await imported.arrayBuffer()), bytes);
    assert.equal((await fetch(`${origin}${noteImagePath('other-note', imageId)}`)).status, 404);
    assert.equal((await fetch(publicUrl)).status, 404);
    published = true;
    assert.equal((await fetch(publicUrl)).status, 404, 'unaccepted image assets stay private even on a published note');
    referenced = true; unlocked = false;
    const visible = await fetch(publicUrl); assert.equal(visible.status, 200); assert.equal(visible.headers.get('cache-control'), 'no-store');
    const article = await (await fetch(`${origin}/api/public/notes/${noteId}`)).json();
    assert.match(article.note.blocks.content[0].attrs.src, new RegExp(`/api/public/notes/${noteId}/images/${imageId}$`));
    referenced = false; assert.equal((await fetch(publicUrl)).status, 404);
    referenced = true; published = false; assert.equal((await fetch(publicUrl)).status, 404);
  } finally { pool.query = original; await new Promise<void>(resolve => server.close(() => resolve())); }
});
