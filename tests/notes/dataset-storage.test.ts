import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../../server/db/pg';
import { validateArtifactReferences } from '../../server/services/noteArtifacts/service';
import { mapPublicationMedia, publicPublicationEntry } from '../../server/services/notePublications';
import { fileMime } from '../../server/services/storage/fileTypes';
import { assertStorageAnalysisSize, MAX_DELIMITED_ANALYSIS_BYTES } from '../../services/noteArtifactImports';

test('Parquet sources can be saved on a note, while publication omits private Storage references', async () => {
  const noteId = 'dataset-note';
  const storageSource = {
    artifactId: '226d88a3-6294-4a39-a6d8-9152a78d428b',
    versionId: '19d3616e-80f7-4d10-a535-60c630029a43',
  };
  const blocks = { type: 'doc', content: [{
    type: 'datasetCard',
    attrs: { storageSource, sourceVersion: 'v1', sampleRows: [[42]], format: 'parquet', byteSize: 1024 },
  }] };
  const sha256 = 'a'.repeat(64);
  const size = 1024;
  let file = {
    owner_domain: 'notes', owner_id: noteId, original_name: 'measurements.parquet',
    mime: fileMime('measurements.parquet'), sha256, size,
  };
  const presentationId = 'cbdd4470-8b4f-4ad4-846b-0e37ac0ae524';
  const publicDataset = { ...storageSource, presentationId };
  const shared = { type: 'doc', content: [{
    ...blocks.content[0],
    attrs: { ...blocks.content[0].attrs, publicDataset },
  }] };
  let download = 'original';
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes("to_regclass('storage_migrations')")) return { rows: [{ registry: 'storage_migrations' }] };
    if (sql.includes('FROM storage_migrations')) return { rows: [{ version: 3 }] };
    if (sql.includes('FROM note_artifact_presentations p')) {
      assert.deepEqual(params.slice(0, 2), [presentationId, noteId]);
      return { rows: [{
        ...file, artifact_id: storageSource.artifactId, version_id: storageSource.versionId,
        options: { download },
      }] };
    }
    if (sql.includes('JOIN note_artifacts a')) {
      assert.deepEqual(params, [noteId, storageSource.artifactId, storageSource.versionId]);
      return { rows: [file] };
    }
    if (sql.includes('FROM storage_objects')) {
      if (sql.includes("kind='original'")) assert.deepEqual(params, [storageSource.versionId, sha256, size]);
      return { rows: [{ found: 1 }] };
    }
    return { rows: [] };
  };
  const { connect: originalConnect, query: originalQuery } = pool;
  pool.connect = (async () => ({ query, release() {} })) as any;
  pool.query = query as any;
  try {
    for (const name of ['measurements.parquet', 'measurements.PQ', 'measurements.csv']) {
      file = { ...file, original_name: name, mime: fileMime(name) };
      await validateArtifactReferences(noteId, blocks);
    }
    file = { ...file, original_name: 'measurements.parquet', mime: 'text/csv' };
    await assert.rejects(validateArtifactReferences(noteId, blocks), { status: 404 });
    file.mime = fileMime('measurements.parquet');
    const snapshot = await mapPublicationMedia({ blocks: shared }, async url => url, true);
    const refs = await validateArtifactReferences(noteId, snapshot.blocks);
    assert.equal(refs[0].presentationId, presentationId);
    download = 'none';
    await assert.rejects(validateArtifactReferences(noteId, shared), { code: 'artifact_reference' });
    const published = await publicPublicationEntry({ note_id: noteId, revision: 7, snapshot_json: {
      blocks: { type: 'doc', content: [...snapshot.blocks.content, ...blocks.content] },
    } }, true);
    const [sharedCard, privateCard] = published.blocks.content;
    assert.deepEqual(sharedCard.attrs.sampleRows, [[42]]);
    assert.equal(sharedCard.attrs.publicDatasetUrl, `/api/public/notes/${noteId}/artifacts/7/${presentationId}/download`);
    for (const { attrs } of [sharedCard, privateCard]) {
      assert.equal(attrs.storageSource, undefined);
      assert.equal(attrs.publicDataset, undefined);
    }
    assert.equal(privateCard.attrs.publicDatasetUrl, undefined);
    assert.equal(privateCard.attrs.sampleRows, undefined);
  } finally {
    pool.connect = originalConnect;
    pool.query = originalQuery;
  }

});

test('Parquet can exceed the delimited analysis limit', () => {
  const size = MAX_DELIMITED_ANALYSIS_BYTES + 1;
  assert.doesNotThrow(() => assertStorageAnalysisSize(size, true));
  assert.throws(() => assertStorageAnalysisSize(size, false), { code: 'analysis_size' });
});
