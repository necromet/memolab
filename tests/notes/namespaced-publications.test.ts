import assert from 'node:assert/strict';
import test from 'node:test';
import { isPublicPortfolioEntry, portfolioEntryUrl } from '@memolab/config';
import { mapPublicationMedia, publicationEntry } from '../../server/services/notePublications';

test('portfolioEntryUrl and isPublicPortfolioEntry support username-namespaced and legacy paths', () => {
  assert.equal(
    portfolioEntryUrl('q4-sales', 'https://memo.example.com', 'alice'),
    'https://memo.example.com/p/alice/q4-sales',
  );
  assert.equal(
    portfolioEntryUrl('q4-sales', 'https://memo.example.com'),
    'https://memo.example.com/p/q4-sales',
  );

  assert.equal(
    isPublicPortfolioEntry({
      id: 'n1',
      kind: 'article',
      title: 'Q4 Sales',
      slug: 'q4-sales',
      author: { username: 'alice', displayName: 'Alice' },
      canonicalPath: '/p/alice/q4-sales',
    }),
    true,
  );
  assert.equal(
    isPublicPortfolioEntry({
      id: 'n2',
      kind: 'article',
      title: 'Legacy',
      slug: 'legacy-slug',
      canonicalPath: '/p/legacy-slug',
    }),
    true,
  );
  assert.equal(
    isPublicPortfolioEntry({
      id: 'n3',
      kind: 'article',
      title: 'Bad path',
      slug: 'q4-sales',
      author: { username: 'alice', displayName: 'Alice' },
      canonicalPath: '/p/bob/q4-sales',
    }),
    false,
  );
});

test('publicationEntry upgrades legacy canonicalPath using joined author_username', () => {
  const entry = publicationEntry({
    snapshot_json: {
      id: 'note-1',
      kind: 'article',
      title: 'Revenue Note',
      slug: 'revenue-note',
      canonicalPath: '/p/revenue-note',
    },
    author_username: 'alice',
    author_display_name: 'Alice Chen',
    published_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  });
  assert.equal(entry.canonicalPath, '/p/alice/revenue-note');
  assert.deepEqual(entry.author, { username: 'alice', displayName: 'Alice Chen' });
});

test('mapPublicationMedia preserves shared externalSource while stripping unshared externalSource and private storageSource', async () => {
  const entry = {
    title: 'External datasets',
    blocks: {
      type: 'doc',
      content: [
        {
          type: 'datasetCard',
          attrs: {
            datasetId: 'ds_shared',
            tableName: 'shared_tbl',
            externalSource: { url: 'https://raw.githubusercontent.com/org/repo/main/a.csv', format: 'csv' },
            shareExternalSource: true,
            sampleRows: [['a', 1]],
            profile: [{ name: 'col', type: 'text' }],
          },
        },
        {
          type: 'datasetCard',
          attrs: {
            datasetId: 'ds_hidden',
            tableName: 'hidden_tbl',
            externalSource: { url: 'https://raw.githubusercontent.com/org/repo/main/b.csv', format: 'csv' },
            shareExternalSource: false,
            sampleRows: [['secret', 2]],
            profile: [{ name: 'secret', type: 'text' }],
          },
        },
      ],
    },
  };

  const mapped = await mapPublicationMedia(entry, async src => src, true);
  const [sharedCard, hiddenCard] = mapped.blocks.content;
  assert.equal(sharedCard.attrs.externalSource.url, 'https://raw.githubusercontent.com/org/repo/main/a.csv');
  assert.deepEqual(sharedCard.attrs.sampleRows, [['a', 1]]);

  assert.equal(hiddenCard.attrs.externalSource, undefined);
  assert.equal(hiddenCard.attrs.sampleRows, undefined);
  assert.equal(hiddenCard.attrs.profile, undefined);
});
