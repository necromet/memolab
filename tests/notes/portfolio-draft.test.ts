import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePortfolioDraft } from '../../lib/notes/portfolioDraft';

test('portfolio draft validation rejects unsupported content before it reaches the editor', () => {
  const node = { type: 'paragraph', content: [{ type: 'text', text: 'A real workflow' }] };
  const draft = {
    formatVersion: 1,
    title: 'Draft',
    document: { type: 'doc', content: [node] },
    portfolio: { slug: 'draft', summary: 'Reviewer workflow.', metadata: {} },
  };
  assert.deepEqual(parsePortfolioDraft(draft), draft);

  const withReadingFont = {
    ...draft,
    portfolio: { ...draft.portfolio, metadata: { readingFont: 'lora' } },
  };
  assert.deepEqual(parsePortfolioDraft(withReadingFont), withReadingFont);

  assert.throws(() => parsePortfolioDraft({ ...draft, formatVersion: 2 }), /version/);
  assert.throws(() => parsePortfolioDraft({ ...draft, published: true }), /Invalid portfolio draft/);
  assert.throws(
    () =>
      parsePortfolioDraft({
        ...draft,
        document: { type: 'doc', content: [{ ...node, content: [{ type: 'text', text: 'a'.repeat(513 * 1024) }] }] },
      }),
    /512 KB/,
  );
  assert.throws(
    () =>
      parsePortfolioDraft({
        ...draft,
        document: { type: 'doc', content: [{ type: 'image', attrs: { src: '/api/notes/other/images/private', alt: 'Other' } }] },
      }),
    /Unsupported portfolio draft block/,
  );
  assert.throws(
    () => parsePortfolioDraft({ ...draft, document: { type: 'doc', content: [{ type: 'pythonCell' }] } }),
    /Unsupported portfolio draft block/,
  );
  assert.throws(
    () => parsePortfolioDraft({ ...draft, document: { type: 'doc', content: [node.content[0]] } }),
    /Invalid content/,
  );
  assert.throws(
    () => parsePortfolioDraft({ ...draft, portfolio: { ...draft.portfolio, metadata: { githubLink: 'http://github.com/example/tools' } } }),
    /HTTPS/,
  );
});
