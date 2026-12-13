import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarkdownFilename,
  markdownToNoteDocument,
  noteToMarkdown,
} from '../../lib/notes/noteMarkdown.ts';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument.ts';
import { extractNoteHeadings } from '../../components/notes/NoteFloatingOutline.tsx';

test('markdownToNoteDocument parses GFM blocks, inline marks, and passes validateNoteDocument', () => {
  const md = [
    '---',
    'title: "Quarterly Review"',
    '---',
    '',
    '# Quarterly Review',
    '',
    'This has **bold**, *italic*, ***both***, ~~strike~~, ==highlight==, <u>underline</u>, `inline()`, [link](https://example.com), and [[Roadmap]].',
    '',
    '## Action Items',
    '',
    '- [x] Ship Markdown import',
    '- [ ] Ship floating outline',
    '  - Nested bullet under task',
    '',
    '1. First step',
    '2. Second step',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    '| Signups | 120 |',
    '| Converted | 45 |',
    '',
    '> [!TIP]',
    '> Use Ctrl+S to save immediately.',
    '',
    '<details>',
    '<summary>More details</summary>',
    '',
    'Hidden explanation paragraph.',
    '',
    '</details>',
    '',
    '```sql',
    'SELECT * FROM signups LIMIT 10;',
    '```',
    '',
    '![Chart](https://example.com/chart.png "Monthly Signups")',
    '',
    '---',
  ].join('\n');

  const parsed = markdownToNoteDocument(md, { filename: 'q1-review.md', stripLeadingH1: true });
  assert.equal(parsed.title, 'Quarterly Review');
  assert.doesNotThrow(() => validateNoteDocument(parsed.doc));

  const types = parsed.doc.content.map(node => node.type);
  assert.deepEqual(types, [
    'paragraph',
    'heading',
    'taskList',
    'orderedList',
    'table',
    'callout',
    'toggle',
    'codeBlock',
    'image',
    'horizontalRule',
  ]);

  // Verify inline marks on first paragraph
  const firstPara = parsed.doc.content[0];
  const markTypes = new Set(
    (firstPara.content || []).flatMap(n => (n.marks || []).map(m => m.type))
  );
  for (const expected of ['bold', 'italic', 'strike', 'highlight', 'underline', 'code', 'link', 'noteLink']) {
    assert.ok(markTypes.has(expected), `Expected mark "${expected}" to be parsed`);
  }

  // Verify table rows
  const table = parsed.doc.content.find(n => n.type === 'table')!;
  assert.equal(table.content?.length, 3);
  assert.equal(table.content?.[0]?.content?.[0]?.type, 'tableHeader');

  // Verify code block
  const codeBlock = parsed.doc.content.find(n => n.type === 'codeBlock')!;
  assert.equal(codeBlock.attrs?.language, 'sql');
  assert.equal(codeBlock.content?.[0]?.text, 'SELECT * FROM signups LIMIT 10;');
});

test('markdownToNoteDocument sanitizes unsafe javascript: URLs and clamps deep headings', () => {
  const md = [
    '##### Deep Heading',
    '',
    '[click me](javascript:alert(1)) and ![bad](javascript:alert(2))',
    '',
    '![bad standalone](javascript:alert(3))',
  ].join('\n');

  const parsed = markdownToNoteDocument(md, { filename: 'security-check.md' });
  assert.equal(parsed.title, 'security check');
  assert.doesNotThrow(() => validateNoteDocument(parsed.doc));

  assert.equal(parsed.doc.content[0].type, 'heading');
  assert.equal(parsed.doc.content[0].attrs?.level, 3);
  const serialized = JSON.stringify(parsed.doc);
  assert.ok(!serialized.includes('"href":"javascript:'));
  assert.ok(!serialized.includes('"src":"javascript:'));
});

test('noteToMarkdown exports rich Memo blocks including SQL and Python cells and round-trips cleanly', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 2, blockId: 'block_h2' },
        content: [{ type: 'text', text: 'Analysis' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Key ' },
          { type: 'text', text: 'metric', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' from ' },
          { type: 'text', text: 'Docs', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
        ],
      },
      {
        type: 'sqlCell',
        attrs: {
          queryName: 'monthly_signups',
          projectName: 'Growth',
          sql: 'SELECT month, signups FROM growth;',
        },
      },
      {
        type: 'pythonCell',
        attrs: {
          code: 'print(1 + 1)',
        },
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Col A' }] }] },
              { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Col B' }] }] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1 | 2' }] }] },
              { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ok' }] }] },
            ],
          },
        ],
      },
    ],
  };

  const exported = noteToMarkdown({ title: 'Growth Report', blocks: doc });
  assert.match(exported, /^# Growth Report\n\n## Analysis/m);
  assert.match(exported, /Key \*\*metric\*\* from \[Docs\]\(https:\/\/example\.com\)/);
  assert.match(exported, /```sql\n-- query: monthly_signups\n-- project: Growth\nSELECT month, signups FROM growth;\n```/);
  assert.match(exported, /```python\nprint\(1 \+ 1\)\n```/);
  assert.match(exported, /\| 1 \\\| 2 \| ok \|/);

  const reimported = markdownToNoteDocument(exported, { stripLeadingH1: true });
  assert.equal(reimported.title, 'Growth Report');
  assert.doesNotThrow(() => validateNoteDocument(reimported.doc));
});

test('buildMarkdownFilename produces safe .md filenames', () => {
  assert.equal(buildMarkdownFilename('Q4: Revenue / Growth?'), 'Q4-Revenue-Growth.md');
  assert.equal(buildMarkdownFilename('   '), 'untitled.md');
});

test('expandable cards round-trip nested defaults, formatted titles, and fenced closing tags', () => {
  const source = [
    '<details open>',
    '<summary>**Methodology** &lt;/summary&gt; &amp; notes</summary>',
    '',
    'Before the nested card.',
    '',
    '<details class="open"> <summary>*Queries*</summary>',
    '~~~html',
    '</details>',
    '<details open>',
    '~~~',
    '</details>',
    '',
    'After the nested card.',
    '</details>',
    '',
    'After both cards.',
  ].join('\n');
  const { doc } = markdownToNoteDocument(source);
  const [outer, trailing] = doc.content;
  const [title, before, nested, after] = outer.content!;
  assert.equal(outer.attrs?.open, true);
  assert.deepEqual(title.content, [
    { type: 'text', text: 'Methodology', marks: [{ type: 'bold' }] },
    { type: 'text', text: ' </summary> & notes' },
  ]);
  assert.equal(nested.attrs?.open, false);
  assert.equal(nested.content?.[0].content?.[0].marks?.[0].type, 'italic');
  assert.equal(nested.content?.[1].content?.[0].text, '</details>\n<details open>');
  assert.deepEqual([before, after, trailing].map(block => block.content?.[0]?.text),
    ['Before the nested card.', 'After the nested card.', 'After both cards.']);

  const markdown = noteToMarkdown({ blocks: doc });
  assert.match(markdown, /^<details open>\n<summary>\*\*Methodology\*\* &lt;\/summary&gt; &amp; notes<\/summary>/m);
  const roundTrip = markdownToNoteDocument(markdown).doc;
  const ignoreIds = (_key: string, value: unknown) => _key === 'blockId' ? undefined : value;
  assert.equal(JSON.stringify(roundTrip, ignoreIds), JSON.stringify(doc, ignoreIds));
});

test('a saved toggle with a non-title first child exports that block in the body', () => {
  const image = { type: 'image', attrs: { src: 'https://example.com/picture.png', alt: 'A picture' } };
  const markdown = noteToMarkdown({ blocks: { type: 'doc', content: [{ type: 'toggle', content: [image] }] } });
  assert.match(markdown, /<details open>\n<summary><\/summary>\n\n!\[A picture\]/);
  const [card] = markdownToNoteDocument(markdown).doc.content;
  assert.equal(card.attrs?.open, true);
  assert.equal(card.content?.[0]?.content, undefined);
  assert.equal(card.content?.[1]?.attrs?.src, image.attrs.src);
});

test('a Markdown card heading keeps its level and inline formatting on export', () => {
  const source = '<details>\n<summary><h2>**Methodology** and `results`</h2></summary>\n\nEvidence.\n</details>';
  const { doc } = markdownToNoteDocument(source);
  const title = doc.content[0].content?.[0];
  assert.equal(title?.type, 'heading');
  assert.equal(title.attrs?.level, 2);
  assert.equal(title.content?.[0].marks?.[0].type, 'bold');
  assert.equal(title.content?.at(-1)?.marks?.[0].type, 'code');
  assert.match(noteToMarkdown({ blocks: doc }), /<summary><h2>\*\*Methodology\*\* and `results`<\/h2><\/summary>/);
});

test('extractNoteHeadings collects headings with blockIds and skips code/SQL blocks', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1, blockId: 'h_intro' }, content: [{ type: 'text', text: 'Intro' }] },
      { type: 'codeBlock', attrs: { language: 'markdown' }, content: [{ type: 'text', text: '# Not a real heading' }] },
      { type: 'heading', attrs: { level: 2, blockId: 'h_sql' }, content: [{ type: 'text', text: 'SQL Section' }] },
      { type: 'sqlCell', attrs: { sql: 'SELECT 1;' } },
      { type: 'heading', attrs: { level: 3, blockId: 'h_sub' }, content: [{ type: 'text', text: 'Details' }] },
    ],
  };

  const headings = extractNoteHeadings(doc);
  assert.deepEqual(
    headings.map(h => ({ id: h.id, blockId: h.blockId, level: h.level, title: h.title, index: h.index })),
    [
      { id: 'h_intro', blockId: 'h_intro', level: 1, title: 'Intro', index: 0 },
      { id: 'h_sql', blockId: 'h_sql', level: 2, title: 'SQL Section', index: 1 },
      { id: 'h_sub', blockId: 'h_sub', level: 3, title: 'Details', index: 2 },
    ]
  );
});

test('tab headings use stable reader fragments and every panel exports in order', async () => {
  const { getNoteDocumentInfo } = await import('@memolab/ui/note-document-data');
  const tab = (id: string, title: string, text: string) => ({
    type: 'noteTabPanel', attrs: { blockId: id, title }, content: [
      { type: 'heading', attrs: { blockId: `heading-${id}`, level: 3 }, content: [{ type: 'text', text }] },
      { type: 'paragraph', content: [{ type: 'text', text: `Body of ${text}` }] },
    ],
  });
  const doc = { type: 'doc', content: [
    { type: 'noteTabs', attrs: { blockId: 'tabs' }, content: [
      tab('summary', 'Summary', 'Highlights'), tab('methods', 'Methods', 'Calculations'),
    ] },
  ] };
  validateNoteDocument(doc);
  const markdown = noteToMarkdown({ blocks: doc });
  assert.match(markdown, /## Summary\n\n### Highlights[\s\S]+## Methods\n\n### Calculations/);
  assert.equal(markdownToNoteDocument(markdown).doc.content.some(block => block.type === 'noteTabs'), false);
  doc.content[0].content.reverse();
  assert.deepEqual(getNoteDocumentInfo(doc).outline.map(heading => [heading.id, heading.panelId]), [
    ['note-section-block-heading-methods', 'methods'], ['note-section-block-heading-summary', 'summary'],
  ]);
});

test('layout headings preserve panelId and export slots in saved order', async () => {
  const { getNoteDocumentInfo } = await import('@memolab/ui/note-document-data');
  const slot = (id: string, title: string) => ({
    type: 'noteLayoutSlot',
    attrs: { blockId: `slot-${id}` },
    content: [
      { type: 'heading', attrs: { blockId: `heading-${id}`, level: 3 }, content: [{ type: 'text', text: title }] },
      { type: 'paragraph', attrs: { blockId: `para-${id}` }, content: [{ type: 'text', text: `Body of ${title}` }] },
    ],
  });
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'noteTabs',
        attrs: { blockId: 'tabs-1' },
        content: [
          {
            type: 'noteTabPanel',
            attrs: { blockId: 'panel-1', title: 'Analysis' },
            content: [
              {
                type: 'noteLayout',
                attrs: { blockId: 'layout-1', preset: 'bento' },
                content: [slot('a', 'Lead'), slot('b', 'Upper'), slot('c', 'Lower')],
              },
            ],
          },
        ],
      },
    ],
  };
  validateNoteDocument(doc);
  const md = noteToMarkdown({ blocks: doc });
  assert.match(md, /## Analysis\n\n### Lead[\s\S]+### Upper[\s\S]+### Lower/);
  assert.deepEqual(
    getNoteDocumentInfo(doc).outline.map(h => [h.id, h.panelId]),
    [
      ['note-section-block-heading-a', 'panel-1'],
      ['note-section-block-heading-b', 'panel-1'],
      ['note-section-block-heading-c', 'panel-1'],
    ],
  );
  // Also check extractNoteHeadings descends into layout slots
  const extracted = extractNoteHeadings(doc);
  assert.deepEqual(extracted.map(h => h.blockId), ['heading-a', 'heading-b', 'heading-c']);
});
