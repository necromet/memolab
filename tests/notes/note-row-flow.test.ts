import assert from 'node:assert/strict';
import test from 'node:test';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { Schema, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { EditorState, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state';
import {
  collectInsertableSeams,
  insertRowAtPos,
  removeEmptyRowBackward,
} from '../../components/notes/tiptap-extensions/noteRowCommands';
import { noteTabsKey } from '../../components/notes/tiptap-extensions/noteTabCommands';
import { noteToggleViewKey } from '../../components/notes/tiptap-extensions/noteToggleCommands';

const testSchema = new Schema({
  nodes: {
    doc: { content: '(block | noteTabs | noteLayout)+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: { blockId: { default: '' } },
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 2 }, blockId: { default: '' } },
    },
    sqlCell: {
      group: 'block',
      atom: true,
      selectable: true,
      attrs: { blockId: { default: '' } },
    },
    pythonCell: {
      group: 'block',
      atom: true,
      selectable: true,
      attrs: { blockId: { default: '' } },
    },
    noteLayout: {
      content: 'noteLayoutSlot+',
      defining: true,
      isolating: true,
      selectable: false,
      attrs: { blockId: { default: '' }, preset: { default: 'columns-2' } },
    },
    noteLayoutSlot: {
      content: 'block+',
      defining: true,
      isolating: true,
      selectable: false,
      attrs: { blockId: { default: '' } },
    },
    noteTabs: {
      content: 'noteTabPanel+',
      defining: true,
      isolating: true,
      selectable: false,
      attrs: { blockId: { default: '' } },
    },
    noteTabPanel: {
      content: '(block | noteLayout)+',
      defining: true,
      isolating: true,
      selectable: false,
      attrs: { blockId: { default: '' }, title: { default: 'Tab' } },
    },
    toggle: {
      group: 'block',
      content: 'block+',
      defining: true,
      isolating: true,
      attrs: { blockId: { default: '' }, open: { default: true } },
    },
    table: {
      group: 'block',
      content: 'tableRow+',
      isolating: true,
      attrs: { blockId: { default: '' } },
    },
    tableRow: {
      content: '(tableCell | tableHeader)+',
    },
    tableHeader: {
      content: 'block+',
      isolating: true,
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 } },
    },
    tableCell: {
      content: 'block+',
      isolating: true,
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 } },
    },
    text: { group: 'inline' },
  },
});

const p = (blockId: string, text?: string) =>
  testSchema.nodes.paragraph.create({ blockId }, text ? testSchema.text(text) : undefined);

const h = (blockId: string, text: string) =>
  testSchema.nodes.heading.create({ blockId, level: 2 }, testSchema.text(text));

const sql = (blockId: string) => testSchema.nodes.sqlCell.create({ blockId });
const py = (blockId: string) => testSchema.nodes.pythonCell.create({ blockId });

function createState(
  doc: ProseMirrorNode,
  options?: {
    activeTabs?: Record<string, string>;
    toggleOverrides?: Record<string, boolean>;
  },
): EditorState {
  const plugins: Plugin[] = [];
  if (options?.activeTabs) {
    const map = new Map(Object.entries(options.activeTabs));
    plugins.push(
      new Plugin({
        key: noteTabsKey,
        state: {
          init: () => map,
          apply: (_tr, value) => value,
        },
      }),
    );
  }
  if (options?.toggleOverrides) {
    const map = new Map(Object.entries(options.toggleOverrides));
    plugins.push(
      new Plugin({
        key: noteToggleViewKey,
        state: {
          init: () => map,
          apply: (_tr, value) => value,
        },
      }),
    );
  }
  return EditorState.create({ schema: testSchema, doc, plugins });
}

function runBackward(state: EditorState, cursorPos: number): { handled: boolean; nextState: EditorState; tr?: Transaction } {
  const withCursor = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursorPos)));
  let captured: Transaction | undefined;
  const handled = removeEmptyRowBackward(withCursor, tr => {
    captured = tr;
  });
  return {
    handled,
    nextState: captured ? withCursor.apply(captured) : withCursor,
    tr: captured,
  };
}

test('Backspace removes an empty paragraph at the start of a doc before a card and lands on GapCursor', () => {
  const doc = testSchema.nodes.doc.create({}, [p('p1'), sql('s1')]);
  const state = createState(doc);
  // Pos 1 is inside the empty leading paragraph.
  const { handled, nextState, tr } = runBackward(state, 1);

  assert.equal(handled, true);
  assert.equal(tr?.getMeta('skipTrailingNode'), true);
  assert.equal(nextState.doc.childCount, 1);
  assert.equal(nextState.doc.child(0).type.name, 'sqlCell');
  assert.ok(nextState.selection instanceof GapCursor);
  assert.equal(nextState.selection.head, 0);
});

test('Backspace removes an empty paragraph between two cards and lands on GapCursor without selecting a card', () => {
  const doc = testSchema.nodes.doc.create({}, [sql('s1'), p('p1'), py('py1')]);
  const state = createState(doc);
  // sqlCell nodeSize = 1, empty paragraph starts at 1, caret inside is at 2.
  const { handled, nextState, tr } = runBackward(state, 2);

  assert.equal(handled, true);
  assert.equal(tr?.getMeta('skipTrailingNode'), true);
  assert.equal(nextState.doc.childCount, 2);
  assert.equal(nextState.doc.child(0).type.name, 'sqlCell');
  assert.equal(nextState.doc.child(1).type.name, 'pythonCell');
  assert.ok(nextState.selection instanceof GapCursor);
  assert.equal(nextState.selection.head, 1);
});

test('Backspace removes a trailing empty paragraph after a card or heading and sets skipTrailingNode', () => {
  const docAfterCard = testSchema.nodes.doc.create({}, [sql('s1'), p('p1')]);
  const resCard = runBackward(createState(docAfterCard), 2);
  assert.equal(resCard.handled, true);
  assert.equal(resCard.tr?.getMeta('skipTrailingNode'), true);
  assert.equal(resCard.nextState.doc.childCount, 1);
  assert.ok(resCard.nextState.selection instanceof GapCursor);
  assert.equal(resCard.nextState.selection.head, 1);

  const docAfterHeading = testSchema.nodes.doc.create({}, [h('h1', 'Overview'), p('p1')]);
  // heading nodeSize = 2 + 8 = 10; empty paragraph starts at 10, caret at 11.
  const resHeading = runBackward(createState(docAfterHeading), 11);
  assert.equal(resHeading.handled, true);
  assert.equal(resHeading.tr?.getMeta('skipTrailingNode'), true);
  assert.equal(resHeading.nextState.doc.childCount, 1);
  assert.equal(resHeading.nextState.doc.child(0).type.name, 'heading');
  assert.equal(resHeading.nextState.selection.from, 9);
});

test('Backspace removes an empty paragraph after noteLayout, noteTabs, and collapsed toggle without jumping into hidden content', () => {
  const layout = testSchema.nodes.noteLayout.create({ blockId: 'l1', preset: 'columns-2' }, [
    testSchema.nodes.noteLayoutSlot.create({ blockId: 'sl1' }, [sql('s1')]),
    testSchema.nodes.noteLayoutSlot.create({ blockId: 'sl2' }, [py('py1')]),
  ]);
  const docLayout = testSchema.nodes.doc.create({}, [layout, p('p1'), sql('s2')]);
  const resLayout = runBackward(createState(docLayout), layout.nodeSize + 1);
  assert.equal(resLayout.handled, true);
  assert.equal(resLayout.nextState.doc.childCount, 2);
  assert.ok(resLayout.nextState.selection instanceof GapCursor);
  assert.equal(resLayout.nextState.selection.head, layout.nodeSize);

  const tabs = testSchema.nodes.noteTabs.create({ blockId: 't1' }, [
    testSchema.nodes.noteTabPanel.create({ blockId: 'tp1', title: 'First' }, [p('tp1p', 'Visible')]),
    testSchema.nodes.noteTabPanel.create({ blockId: 'tp2', title: 'Hidden' }, [p('tp2p', 'Secret')]),
  ]);
  const docTabs = testSchema.nodes.doc.create({}, [tabs, p('p2')]);
  const resTabs = runBackward(createState(docTabs, { activeTabs: { t1: 'tp1' } }), tabs.nodeSize + 1);
  assert.equal(resTabs.handled, true);
  assert.equal(resTabs.nextState.doc.childCount, 1);
  assert.ok(resTabs.nextState.selection instanceof GapCursor);
  assert.equal(resTabs.nextState.selection.head, tabs.nodeSize);

  const collapsedToggle = testSchema.nodes.toggle.create({ blockId: 'tg1', open: false }, [
    p('tg_title', 'Details'),
    p('tg_body', 'Hidden text'),
  ]);
  const docToggle = testSchema.nodes.doc.create({}, [collapsedToggle, p('p3')]);
  const resToggle = runBackward(createState(docToggle), collapsedToggle.nodeSize + 1);
  assert.equal(resToggle.handled, true);
  assert.equal(resToggle.nextState.doc.childCount, 1);
  assert.ok(resToggle.nextState.selection instanceof GapCursor);
  assert.equal(resToggle.nextState.selection.head, collapsedToggle.nodeSize);
});

test('Backspace inside a toggle protects the sole body paragraph but deletes an extra empty body paragraph', () => {
  const singleBody = testSchema.nodes.toggle.create({ blockId: 'tg1', open: true }, [
    p('t1', 'Title'),
    p('b1'),
  ]);
  const docSingle = testSchema.nodes.doc.create({}, [singleBody]);
  // toggle open (1) + title nodeSize (2+5=7) => b1 starts at 8, caret at 9.
  const resSingle = runBackward(createState(docSingle), 9);
  assert.equal(resSingle.handled, false);

  const multiBody = testSchema.nodes.toggle.create({ blockId: 'tg2', open: true }, [
    p('t2', 'Title'),
    p('b1'),
    sql('s1'),
  ]);
  const docMulti = testSchema.nodes.doc.create({}, [multiBody]);
  const resMulti = runBackward(createState(docMulti), 9);
  assert.equal(resMulti.handled, true);
  assert.equal(resMulti.nextState.doc.child(0).childCount, 2);
  assert.equal(resMulti.nextState.doc.child(0).child(1).type.name, 'sqlCell');
});

test('Backspace leaves normal prose paragraphs and sole-child containers untouched', () => {
  const singleDoc = testSchema.nodes.doc.create({}, [p('only')]);
  assert.equal(runBackward(createState(singleDoc), 1).handled, false);

  const proseDoc = testSchema.nodes.doc.create({}, [p('p1', 'Hello'), p('p2'), p('p3', 'World')]);
  // p1 nodeSize = 7, p2 starts at 7, caret at 8.
  assert.equal(runBackward(createState(proseDoc), 8).handled, false);
});

test('Backspace removes an empty table row from its first cell and guards non-empty, single-row, or rowspan tables', () => {
  const cell = (text?: string, attrs: Record<string, number> = {}) =>
    testSchema.nodes.tableCell.create(attrs, [p(`c_${Math.random()}`, text)]);
  const row = (...cells: ProseMirrorNode[]) => testSchema.nodes.tableRow.create({}, cells);

  const table = testSchema.nodes.table.create({ blockId: 'tbl1' }, [
    row(cell('A'), cell('B')),
    row(cell(), cell()),
  ]);
  const doc = testSchema.nodes.doc.create({}, [table]);
  // Find position inside row 2, cell 1 paragraph.
  let row2Cell1Caret = -1;
  doc.descendants((node, pos) => {
    if (node.type.name === 'tableRow' && pos > 2) {
      row2Cell1Caret = pos + 3;
      return false;
    }
    return true;
  });
  const res = runBackward(createState(doc), row2Cell1Caret);
  assert.equal(res.handled, true);
  assert.equal(res.nextState.doc.child(0).childCount, 1);

  // Guard: second cell has text -> must NOT delete row.
  const nonEmptyTable = testSchema.nodes.table.create({ blockId: 'tbl2' }, [
    row(cell('A'), cell('B')),
    row(cell(), cell('Keep')),
  ]);
  const docNonEmpty = testSchema.nodes.doc.create({}, [nonEmptyTable]);
  let row2CaretNonEmpty = -1;
  docNonEmpty.descendants((node, pos) => {
    if (node.type.name === 'tableRow' && pos > 2) {
      row2CaretNonEmpty = pos + 3;
      return false;
    }
    return true;
  });
  assert.equal(runBackward(createState(docNonEmpty), row2CaretNonEmpty).handled, false);

  // Guard: earlier row spans into this row via rowspan=2 -> must NOT delete row.
  const mergedTable = testSchema.nodes.table.create({ blockId: 'tbl3' }, [
    row(cell('Span', { rowspan: 2 }), cell('B')),
    row(cell()),
  ]);
  const docMerged = testSchema.nodes.doc.create({}, [mergedTable]);
  let mergedRow2Caret = -1;
  docMerged.descendants((node, pos) => {
    if (node.type.name === 'tableRow' && pos > 2) {
      mergedRow2Caret = pos + 3;
      return false;
    }
    return true;
  });
  assert.equal(runBackward(createState(docMerged), mergedRow2Caret).handled, false);
});

test('insertRowAtPos inserts a fresh paragraph between two cards and refuses inserting before a toggle title', () => {
  const doc = testSchema.nodes.doc.create({}, [sql('s1'), py('py1')]);
  const state = createState(doc);
  let tr: Transaction | undefined;
  const ok = insertRowAtPos(state, 1, nextTr => {
    tr = nextTr;
  });
  assert.equal(ok, true);
  assert.ok(tr);
  const next = state.apply(tr);
  assert.equal(next.doc.childCount, 3);
  assert.equal(next.doc.child(0).type.name, 'sqlCell');
  assert.equal(next.doc.child(1).type.name, 'paragraph');
  assert.ok(String(next.doc.child(1).attrs.blockId).startsWith('block_'));
  assert.equal(next.doc.child(2).type.name, 'pythonCell');
  assert.equal(next.selection.from, 2);

  // Refuses inserting before title inside toggle (pos 1 is index 0 inside toggle).
  const toggleDoc = testSchema.nodes.doc.create({}, [
    testSchema.nodes.toggle.create({ blockId: 'tg1', open: true }, [p('t1', 'Title'), sql('s1')]),
  ]);
  assert.equal(insertRowAtPos(createState(toggleDoc), 1), false);
});

test('collectInsertableSeams discovers between-card, edge, layout-slot, active-tab, and expanded-toggle seams while skipping hidden containers', () => {
  const doc = testSchema.nodes.doc.create({}, [
    sql('s1'),
    py('py1'),
    p('sep', 'Text between'),
    testSchema.nodes.noteTabs.create({ blockId: 'tabs1' }, [
      testSchema.nodes.noteTabPanel.create({ blockId: 'tp1', title: 'Active' }, [sql('ts1'), py('ts2')]),
      testSchema.nodes.noteTabPanel.create({ blockId: 'tp2', title: 'Hidden' }, [sql('hs1'), py('hs2')]),
    ]),
    testSchema.nodes.toggle.create({ blockId: 'tgOpen', open: true }, [
      p('tgTitle', 'Open'),
      sql('os1'),
      py('os2'),
    ]),
    testSchema.nodes.toggle.create({ blockId: 'tgClosed', open: false }, [
      p('tgClosedTitle', 'Closed'),
      sql('cs1'),
      py('cs2'),
    ]),
  ]);

  const state = createState(doc, { activeTabs: { tabs1: 'tp1' } });
  const seams = collectInsertableSeams(state);

  // Top-level before s1, between s1 and py1, between tabs1 and tgOpen, between tgOpen and tgClosed, after tgClosed.
  assert.ok(seams.some(s => s.kind === 'before-first' && s.nextBlockId === 's1'));
  assert.ok(seams.some(s => s.kind === 'between' && s.prevBlockId === 's1' && s.nextBlockId === 'py1'));
  // Active tab has between ts1 and ts2; hidden tab is skipped.
  assert.ok(seams.some(s => s.containerId === 'tp1' && s.kind === 'between' && s.prevBlockId === 'ts1' && s.nextBlockId === 'ts2'));
  assert.equal(seams.some(s => s.containerId === 'tp2'), false);
  // Expanded toggle has before-first os1 (after title) and between os1/os2; collapsed toggle inner seams are skipped.
  assert.ok(seams.some(s => s.containerId === 'tgOpen' && s.kind === 'between' && s.prevBlockId === 'os1' && s.nextBlockId === 'os2'));
  assert.equal(seams.some(s => s.containerId === 'tgClosed'), false);
});
