import assert from 'node:assert/strict';
import test from 'node:test';
import { validateNoteDocument } from '../../lib/native-agent/noteDocument';

const p = (blockId: string, text = 'Hello') => ({
  type: 'paragraph',
  attrs: { blockId },
  content: text ? [{ type: 'text', text }] : undefined,
});

const slot = (blockId: string, content: unknown[] = [p(`${blockId}_p`)]) => ({
  type: 'noteLayoutSlot',
  attrs: { blockId },
  content,
});

test('validateNoteDocument accepts columns-2, columns-3, and bento at root and inside noteTabPanel', () => {
  const validRoot = {
    type: 'doc',
    content: [
      { type: 'noteLayout', attrs: { blockId: 'l2', preset: 'columns-2' }, content: [slot('s1'), slot('s2')] },
      { type: 'noteLayout', attrs: { blockId: 'l3', preset: 'columns-3' }, content: [slot('s3'), slot('s4'), slot('s5')] },
      {
        type: 'noteTabs',
        attrs: { blockId: 't1' },
        content: [
          {
            type: 'noteTabPanel',
            attrs: { blockId: 'tp1', title: 'Overview' },
            content: [
              { type: 'noteLayout', attrs: { blockId: 'lb', preset: 'bento' }, content: [slot('s6'), slot('s7'), slot('s8')] },
            ],
          },
        ],
      },
    ],
  };
  assert.doesNotThrow(() => validateNoteDocument(validRoot));
});

test('validateNoteDocument rejects invalid layout nesting, wrong slot counts, unknown presets, empty slots, and duplicate blockIds', () => {
  // Unknown preset
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{ type: 'noteLayout', attrs: { blockId: 'l1', preset: 'columns-4' }, content: [slot('s1'), slot('s2')] }],
    }),
    /preset/i,
  );

  // Wrong slot count for bento
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{ type: 'noteLayout', attrs: { blockId: 'l1', preset: 'bento' }, content: [slot('s1'), slot('s2')] }],
    }),
    /3 slots/i,
  );

  // Empty slot
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{ type: 'noteLayout', attrs: { blockId: 'l1', preset: 'columns-2' }, content: [slot('s1', []), slot('s2')] }],
    }),
    /at least one block/i,
  );

  // Nested layout inside layout slot
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{
        type: 'noteLayout',
        attrs: { blockId: 'l1', preset: 'columns-2' },
        content: [
          slot('s1', [{ type: 'noteLayout', attrs: { blockId: 'l2', preset: 'columns-2' }, content: [slot('s3'), slot('s4')] }]),
          slot('s2'),
        ],
      }],
    }),
    /ordinary memo blocks/i,
  );

  // Tabs inside layout slot
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{
        type: 'noteLayout',
        attrs: { blockId: 'l1', preset: 'columns-2' },
        content: [
          slot('s1', [{ type: 'noteTabs', attrs: { blockId: 't1' }, content: [{ type: 'noteTabPanel', attrs: { blockId: 'tp1', title: 'A' }, content: [p('p1')] }] }]),
          slot('s2'),
        ],
      }],
    }),
    /Place tab groups in the memo|ordinary memo blocks/i,
  );

  // Stray noteLayoutSlot outside noteLayout
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [slot('s1')],
    }),
    /sit inside a layout/i,
  );

  // Duplicate blockIds across slots
  assert.throws(
    () => validateNoteDocument({
      type: 'doc',
      content: [{
        type: 'noteLayout',
        attrs: { blockId: 'l1', preset: 'columns-2' },
        content: [slot('dup', [p('p1')]), slot('dup', [p('p2')])],
      }],
    }),
    /unique/i,
  );
});
