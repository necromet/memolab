import assert from 'node:assert/strict';
import test from 'node:test';
import { getNoteDocumentInfo } from '../note-document-data.js';

const text = value => ({ type: 'text', text: value });
const paragraph = value => ({ type: 'paragraph', content: [text(value)] });
const heading = (title, level = 2) => ({ type: 'heading', attrs: { level }, content: [text(title)] });

test('word counts join inline marks, separate blocks, and exclude code and saved outputs', () => {
  const document = { type: 'doc', content: [
    { type: 'paragraph', content: [text('One'), { ...text('word'), marks: [{ type: 'bold' }] }, { type: 'hardBreak' }, text('two')] },
    { type: 'taskList', content: [{ type: 'taskItem', content: [paragraph('three four')] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('five')] }] }] },
    { type: 'codeBlock', content: [text('not counted')] },
    { type: 'pythonCell', attrs: { code: 'not counted', stdout: 'nor this output' } },
    { type: 'sqlCell', attrs: { rows: [['large result set']], sql: 'SELECT many words' } },
  ] };
  const before = structuredClone(document);
  assert.deepEqual(getNoteDocumentInfo(document), { wordCount: 5, readingMinutes: 1, outline: [] });
  assert.deepEqual(document, before);
  assert.equal(getNoteDocumentInfo({ type: 'doc', content: [paragraph('word '.repeat(201))] }).readingMinutes, 2);
  assert.ok(getNoteDocumentInfo({ type: 'doc', content: [paragraph('你好世界。こんにちは世界。')] }).wordCount > 1);
});

test('outline IDs distinguish repeated titles and headings nested in closed sections', () => {
  const document = { type: 'doc', content: [
    heading('Overview'), heading('Overview'), heading(''),
    { type: 'toggle', attrs: { open: false }, content: [paragraph('More'), heading('Nested section', 3)] },
  ] };
  assert.deepEqual(getNoteDocumentInfo(document).outline, [
    { id: 'note-section-0-0', title: 'Overview', level: 2 },
    { id: 'note-section-0-1', title: 'Overview', level: 2 },
    { id: 'note-section-0-3-1', title: 'Nested section', level: 3 },
  ]);
});

test('empty and legacy documents produce the same metadata as their displayed content', () => {
  for (const empty of [null, undefined, [], { type: 'doc', content: [] }]) {
    assert.deepEqual(getNoteDocumentInfo(empty), { wordCount: 0, readingMinutes: 0, outline: [] });
  }
  assert.deepEqual(getNoteDocumentInfo([{ type: 'heading2', content: 'Legacy **heading**' }, { type: 'paragraph', content: 'Two words' }]), {
    wordCount: 4, readingMinutes: 1,
    outline: [{ id: 'note-section-0-0', title: 'Legacy heading', level: 2 }],
  });
});

test('headings inside layout slots use stable blockId fragments across slot reordering', () => {
  const layoutDoc = {
    type: 'doc',
    content: [
      {
        type: 'noteLayout',
        attrs: { blockId: 'block_layout_1', preset: 'columns-2' },
        content: [
          {
            type: 'noteLayoutSlot',
            attrs: { blockId: 'block_slot_1' },
            content: [{ type: 'heading', attrs: { level: 2, blockId: 'block_hd_a' }, content: [text('Left column')] }],
          },
          {
            type: 'noteLayoutSlot',
            attrs: { blockId: 'block_slot_2' },
            content: [{ type: 'heading', attrs: { level: 3, blockId: 'block_hd_b' }, content: [text('Right column')] }],
          },
        ],
      },
    ],
  };
  const infoBefore = getNoteDocumentInfo(layoutDoc);
  assert.deepEqual(infoBefore.outline, [
    { id: 'note-section-block-block_hd_a', title: 'Left column', level: 2 },
    { id: 'note-section-block-block_hd_b', title: 'Right column', level: 3 },
  ]);
  const reordered = structuredClone(layoutDoc);
  reordered.content[0].content.reverse();
  const infoAfter = getNoteDocumentInfo(reordered);
  assert.deepEqual(infoAfter.outline, [
    { id: 'note-section-block-block_hd_b', title: 'Right column', level: 3 },
    { id: 'note-section-block-block_hd_a', title: 'Left column', level: 2 },
  ]);
});
