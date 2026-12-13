import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import express from 'express';
import JSZip from 'jszip';
import { createSkillsRouter } from '../../server/routes/skills';

test('memolab-pack skill endpoints return metadata, SKILL.md, and a valid downloadable zip archive', async () => {
  const app = express();
  app.use('/api/public/skills', createSkillsRouter());

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Metadata endpoint
    const metaRes = await fetch(`${base}/api/public/skills/memolab-pack`);
    assert.equal(metaRes.status, 200);
    const meta = await metaRes.json();
    assert.equal(meta.id, 'memolab-pack');
    assert.equal(meta.slashCommand, '/memolab-pack');
    assert.equal(meta.downloadUrl, '/api/public/skills/memolab-pack.zip');
    assert.ok(meta.fileCount >= 10);
    assert.ok(meta.zipBytes > 1000);
    assert.ok(meta.files.some((f: { path: string }) => f.path === 'memolab-pack/SKILL.md'));
    assert.ok(meta.files.some((f: { path: string }) => f.path === 'memolab-pack/scripts/pack-memolab.mjs'));

    // 2. Raw SKILL.md endpoint
    const mdRes = await fetch(`${base}/api/public/skills/memolab-pack/SKILL.md`);
    assert.equal(mdRes.status, 200);
    assert.match(mdRes.headers.get('content-type') || '', /text\/markdown/);
    const mdText = await mdRes.text();
    assert.match(mdText, /name:\s*memolab-pack/);
    assert.doesNotMatch(mdText, /node ~\/\.gemini\/config\/skills\/memolab-pack\/scripts\//);

    // 3. Downloadable ZIP archive
    const zipRes = await fetch(`${base}/api/public/skills/memolab-pack.zip`);
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    assert.match(zipRes.headers.get('content-disposition') || '', /attachment;\s*filename="memolab-pack\.zip"/);

    const buf = Buffer.from(await zipRes.arrayBuffer());
    const archive = await JSZip.loadAsync(buf);
    const names = Object.keys(archive.files).sort();
    assert.ok(names.includes('memolab-pack/SKILL.md'));
    assert.ok(names.includes('memolab-pack/scripts/pack-memolab.mjs'));
    assert.ok(names.includes('memolab-pack/scripts/validate-memolab-folder.mjs'));
    assert.ok(names.includes('memolab-pack/references/memolab-schema-reference.md'));
    assert.ok(names.includes('memolab-pack/assets/copy-bridge-shell.html'));

    const zippedSkillMd = await archive.file('memolab-pack/SKILL.md')!.async('string');
    assert.equal(zippedSkillMd, mdText);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
