import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_EXTERNAL_DATASET_MAX_BYTES,
  filenameFromExternalUrl,
  inferExternalDatasetFormat,
  isExternalDatasetSource,
  validateExternalDatasetUrl,
} from '../../lib/notes/datasetStorage';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument';
import { getPublishedDataset } from '../../packages/ui/note-sandbox.jsx';
import { storageConfig } from '../../server/services/storage/config';
import { externalDatasetConfig, memberLimits } from '../../server/lib/securityConfig';

test('validateExternalDatasetUrl accepts public HTTPS datasets and rejects insecure or private hosts', () => {
  const csv = validateExternalDatasetUrl('https://raw.githubusercontent.com/user/repo/main/sales.csv');
  assert.deepEqual(csv, {
    url: 'https://raw.githubusercontent.com/user/repo/main/sales.csv',
    format: 'csv',
  });

  const pq = validateExternalDatasetUrl('https://huggingface.co/datasets/org/ds/resolve/main/train.parquet');
  assert.equal(pq.format, 'parquet');
  assert.equal(inferExternalDatasetFormat(pq.url), 'parquet');
  assert.equal(filenameFromExternalUrl(pq.url, pq.format), 'train.parquet');

  const explicitFormat = validateExternalDatasetUrl('https://data.example.com/export?id=42', { format: 'tsv' });
  assert.equal(explicitFormat.format, 'tsv');

  for (const bad of [
    'http://raw.githubusercontent.com/user/repo/main/sales.csv',
    'https://user:pass@raw.githubusercontent.com/a.csv',
    'https://localhost/data.csv',
    'https://127.0.0.1/data.csv',
    'https://10.0.0.1/data.csv',
    'https://169.254.169.254/latest/meta-data/a.csv',
    'https://192.168.1.5/data.csv',
    'https://[::1]/data.csv',
    'https://db.internal/data.csv',
    'javascript:alert(1)',
  ]) {
    assert.throws(() => validateExternalDatasetUrl(bad, { format: 'csv' }), /HTTPS|public hostname|valid/i, `expected rejection for ${bad}`);
  }

  // Host allowlist enforcement
  assert.doesNotThrow(() =>
    validateExternalDatasetUrl('https://raw.githubusercontent.com/a/b/c.csv', {
      allowedHosts: ['raw.githubusercontent.com', '*.r2.dev'],
    }),
  );
  assert.doesNotThrow(() =>
    validateExternalDatasetUrl('https://pub-123.r2.dev/data.parquet', {
      allowedHosts: ['raw.githubusercontent.com', '*.r2.dev'],
    }),
  );
  assert.throws(
    () => validateExternalDatasetUrl('https://evil.example.com/data.csv', { allowedHosts: ['raw.githubusercontent.com'] }),
    /not in this instance's allowed/,
  );
});

test('validateNoteDocument accepts externalSource on datasetCard and rejects malformed externalSource', () => {
  const validDoc = {
    type: 'doc',
    content: [
      {
        type: 'datasetCard',
        attrs: {
          datasetId: 'ds_1',
          tableName: 'sales',
          fileName: 'sales.csv',
          format: 'csv',
          byteSize: 2048,
          rowCount: 10,
          columnCount: 2,
          externalSource: { url: 'https://raw.githubusercontent.com/org/repo/main/sales.csv', format: 'csv' },
          shareExternalSource: true,
        },
      },
    ],
  };
  assert.doesNotThrow(() => validateNoteDocument(validDoc));
  assert.equal(isExternalDatasetSource(validDoc.content[0].attrs.externalSource), true);

  const invalidDoc = {
    type: 'doc',
    content: [
      {
        type: 'datasetCard',
        attrs: {
          datasetId: 'ds_1',
          tableName: 'sales',
          fileName: 'sales.csv',
          format: 'csv',
          externalSource: { url: 'http://127.0.0.1/secret.csv', format: 'csv' },
        },
      },
    ],
  };
  assert.throws(() => validateNoteDocument(invalidDoc), /externalSource/);
});

test('getPublishedDataset supports both internal signed artifact URLs and validated external HTTPS URLs', () => {
  const internal = getPublishedDataset({
    publicDatasetUrl: '/api/public/notes/memo/artifacts/2/cbdd4470-8b4f-4ad4-846b-0e37ac0ae524/download',
    format: 'parquet',
    byteSize: 4096,
  });
  assert.deepEqual(internal, {
    url: '/api/public/notes/memo/artifacts/2/cbdd4470-8b4f-4ad4-846b-0e37ac0ae524/download',
    format: 'parquet',
    byteSize: 4096,
  });

  const external = getPublishedDataset({
    publicDatasetUrl: 'https://raw.githubusercontent.com/org/repo/main/sales.csv',
    format: 'csv',
    byteSize: 0,
  });
  assert.deepEqual(external, {
    url: 'https://raw.githubusercontent.com/org/repo/main/sales.csv',
    format: 'csv',
    byteSize: 0,
    external: true,
  });

  assert.equal(
    getPublishedDataset({
      publicDatasetUrl: 'https://127.0.0.1/internal.csv',
      format: 'csv',
      byteSize: 100,
    }),
    null,
  );
  assert.equal(
    getPublishedDataset({
      publicDatasetUrl: 'http://raw.githubusercontent.com/org/repo/main/sales.csv',
      format: 'csv',
      byteSize: 100,
    }),
    null,
  );
});

test('storageConfig, externalDatasetConfig, and memberLimits parse zero and custom quota settings', () => {
  const prevQuota = process.env.STORAGE_USER_QUOTA_BYTES;
  const prevMax = process.env.STORAGE_USER_MAX_UPLOAD_BYTES;
  try {
    process.env.STORAGE_USER_QUOTA_BYTES = '0';
    process.env.STORAGE_USER_MAX_UPLOAD_BYTES = '0';
    const zeroCfg = storageConfig();
    assert.equal(zeroCfg.userQuotaBytes, 0);
    assert.equal(zeroCfg.userMaxUploadBytes, 0);

    process.env.STORAGE_USER_QUOTA_BYTES = '26214400';
    process.env.STORAGE_USER_MAX_UPLOAD_BYTES = '5242880';
    const customCfg = storageConfig();
    assert.equal(customCfg.userQuotaBytes, 26214400);
    assert.equal(customCfg.userMaxUploadBytes, 5242880);
  } finally {
    if (prevQuota === undefined) delete process.env.STORAGE_USER_QUOTA_BYTES;
    else process.env.STORAGE_USER_QUOTA_BYTES = prevQuota;
    if (prevMax === undefined) delete process.env.STORAGE_USER_MAX_UPLOAD_BYTES;
    else process.env.STORAGE_USER_MAX_UPLOAD_BYTES = prevMax;
  }

  const extDefault = externalDatasetConfig({});
  assert.equal(extDefault.enabled, true);
  assert.equal(extDefault.allowedHosts, null);
  assert.equal(extDefault.maxBytes, DEFAULT_EXTERNAL_DATASET_MAX_BYTES);

  const extRestricted = externalDatasetConfig({
    EXTERNAL_DATASET_ALLOWED_HOSTS: 'raw.githubusercontent.com, huggingface.co',
    EXTERNAL_DATASET_MAX_BYTES: '10485760',
  });
  assert.deepEqual(extRestricted.allowedHosts, ['raw.githubusercontent.com', 'huggingface.co']);
  assert.equal(extRestricted.maxBytes, 10485760);

  const limits = memberLimits({ MEMOLAB_MAX_NOTES_PER_USER: '25', MEMOLAB_MAX_IMAGE_BYTES_PER_USER: '0' });
  assert.deepEqual(limits, { maxNotesPerUser: 25, maxImageBytesPerUser: 0 });
});
