import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createRequestErrorHandler, registerJsonBodyParsers } from '../../server/middleware/jsonBody.js';

test('Memolab routes accept their configured JSON sizes and reject larger bodies', async () => {
  const app = express();
  registerJsonBodyParsers(app);
  app.post('/api/notes/agents/example/run-stream', (req, res) => res.json({ size: req.body.value.length }));
  app.post('/api/notes/example', (req, res) => res.json({ size: req.body.value.length }));
  const errors: unknown[] = [];
  app.use(createRequestErrorHandler(metadata => errors.push(metadata)));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const send = (path: string, size: number, method = 'POST') =>
      fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'x'.repeat(size) }),
      });

    assert.equal((await send('/api/notes/agents/example/run-stream', 2 * 1024 * 1024)).status, 200);
    assert.equal((await send('/api/notes/agents/example/run-stream', 25 * 1024 * 1024)).status, 413);
    assert.equal((await send('/api/notes/example', 2 * 1024 * 1024)).status, 413);

    const malformed = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"password":"synthetic-log-marker",',
    });
    assert.equal(malformed.status, 400);
    assert.doesNotMatch(await malformed.text(), /synthetic-log-marker/);
    assert.match(JSON.stringify(errors), /entity.parse.failed/);
    assert.doesNotMatch(JSON.stringify(errors), /synthetic-log-marker/);

    const gzipped = await fetch(`${base}/api/notes/agents/example/run-stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
      body: new Uint8Array(gzipSync(JSON.stringify({ value: 'ordinary request' }))),
    });
    assert.equal(gzipped.status, 415);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
  }
});
