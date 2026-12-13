import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoteDocument, safeNoteUrl } from '@memolab/ui/note-document';
import { isLegacyBlocks, getNoteDocumentInfo, normalizeNoteLinks, normalizeProseSpaces } from '@memolab/ui/note-document-data';
import { NOTE_FORMAT_FIXTURE } from '../../packages/ui/test/note-fixture.js';

test('published documents preserve Notes formatting and nested block structure', () => {
  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: NOTE_FORMAT_FIXTURE.blocks }));
  assert.match(html, /text-align:center/);
  assert.match(html, /text-align:right/);
  assert.match(html, /color:#c026d3;font-family:Georgia;font-size:20px/);
  for (const tag of ['strong', 'em', 'u', 'mark', 'br']) assert.match(html, new RegExp(`<${tag}[ >/]`));
  assert.match(html, /<ol start="4">/);
  assert.match(html, /data-checked="true"/);
  assert.match(html, /disabled="".*checked=""/);
  assert.match(html, /colSpan="2"|colspan="2"/);
  assert.match(html, /width:420px;min-width:420px/);
  assert.match(html, /<h3[^>]*>Cell heading<\/h3>/);
  assert.match(html, /Cell second paragraph/);
  assert.match(html, /Cell list/);
  assert.match(html, /lucide-heart/);
  assert.equal(html.match(/Hidden detail/g)?.length, 1);
  assert.match(html, /<details class="note-card note-toggle" data-type="toggle"><summary class="note-card-disclosure">/);
  assert.match(html, /hljs-keyword/);
  assert.match(html, /href="\/p\/public-note"/);
  assert.match(html, /Saved output/);
  assert.match(html, /data-type="sql-cell"/);
  assert.match(html, /&quot;value&quot;:1/);
  assert.doesNotMatch(html, /javascript:|Unsafe image|contenteditable/);
  for (const heading of getNoteDocumentInfo(NOTE_FORMAT_FIXTURE.blocks).outline) {
    assert.ok(html.includes(`id="${heading.id}"`), `Outline target missing: ${heading.title}`);
  }
});

test('legacy Notes blocks use the same migration as the editor and modern arrays remain intact', () => {
  const blocks = [{ id: 'legacy', type: 'heading2', content: '**Legacy heading**' }, { id: 'task', type: 'todo', content: 'Legacy task', props: { checked: true } },
    { id: 'card', type: 'toggle', content: 'Migrated title', props: { collapsed: true }, children: [{ type: 'paragraph', content: 'Migrated body' }] }];
  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks }));
  assert.match(html, /<h2[^>]*><strong>Legacy heading<\/strong><\/h2>/);
  assert.match(html, /data-checked="true"/);
  assert.match(html, /data-type="toggle"><summary[^>]*><span[^>]*>Migrated title<\/span>.*<div class="note-card-body"><p>Migrated body<\/p>/);
  const modern = [{ type: 'paragraph', content: [{ type: 'text', text: 'Modern array' }] }];
  assert.equal(isLegacyBlocks(modern), false);
  assert.match(renderToStaticMarkup(React.createElement(NoteDocument, { blocks: modern })), /Modern array/);
});

test('published URLs exclude executable schemes and accept saved image and page links', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,attack', '//external.example', 'java\nscript:alert(1)']) assert.equal(safeNoteUrl(url), undefined);
  assert.equal(safeNoteUrl('/pages/note'), '/pages/note');
  assert.equal(safeNoteUrl('data:image/png;base64,AAAA', true), 'data:image/png;base64,AAAA');
});

test('published code and SQL cells share syntax highlighting and safe code controls', () => {
  const blocks = { type: 'doc', content: [
    { type: 'codeBlock', attrs: { language: 'postgresql' }, content: [{ type: 'text', text: "SELECT 42, 'hello';" }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'SELECT region FROM sales;' }] },
    { type: 'sqlCell', attrs: { sql: 'SELECT revenue FROM sales;', columns: [], rows: [] } },
    { type: 'pythonCell', attrs: { code: 'def greet():\n  return "hello"' } },
    { type: 'codeBlock', attrs: { language: 'plaintext' }, content: [{ type: 'text', text: '<script>window.attack=true</script>' }] },
  ] };
  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks }));
  assert.ok((html.match(/language-sql/g) || []).length >= 3);
  assert.match(html, /class="hljs-keyword">SELECT/);
  assert.match(html, /class="hljs-keyword">def/);
  assert.match(html, /aria-label="Copy SQL code"/);
  assert.match(html, /aria-label="SQL code options"/);
  assert.match(html, /aria-label="Collapse SQL code"/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test('normalizeProseSpaces and published NoteDocument replace stray non-breaking spaces in prose while preserving code', () => {
  assert.equal(normalizeProseSpaces('A\u00A0single\u00A0word'), 'A single word');

  const doc = {
    type: 'doc' as const,
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'A\u00A0single\u00A0' },
          { type: 'text', text: 'clean_listings()\u00A0v2', marks: [{ type: 'code' }] },
          { type: 'text', text: '\u00A0function powers\u00A0DuckDB.' },
        ],
      },
      {
        type: 'codeBlock',
        attrs: { language: 'plaintext' },
        content: [{ type: 'text', text: 'KEEP\u00A0NBSP_IN_CODEBLOCK' }],
      },
    ],
  };

  const normalized = normalizeNoteLinks(doc);
  assert.equal(normalized.content[0].content?.[0].text, 'A single ');
  assert.equal(normalized.content[0].content?.[1].text, 'clean_listings()\u00A0v2');
  assert.equal(normalized.content[0].content?.[2].text, ' function powers DuckDB.');
  assert.equal(normalized.content[1].content?.[0].text, 'KEEP\u00A0NBSP_IN_CODEBLOCK');

  const html = renderToStaticMarkup(React.createElement(NoteDocument, { blocks: doc }));
  assert.match(html, /A single <code>clean_listings\(\)\u00A0v2<\/code> function powers DuckDB\./);
  assert.match(html, /KEEP\u00A0NBSP_IN_CODEBLOCK/);
});
