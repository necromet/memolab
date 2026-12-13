import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArtifact, parseDelimited, parseNotebook } from '../../server/services/noteArtifacts/parse';
import { projectArtifact, presentationSchema, selectedNotebook, validateSelection } from '../../server/services/noteArtifacts/projection';
import { notebookFixture, raster } from './fixtures';

test('normalizes saved v4 notebooks without active content or duplicate MIME representations', () => {
  const { manifest, images } = parseNotebook(notebookFixture());
  assert.equal(manifest.cells[0].source.split('\n').length, 2);
  assert.equal(manifest.cells[0].outputs[1].kind, 'image');
  assert.deepEqual(manifest.cells[0].outputs[2].rows, [['Total'], ['42']]);
  assert.equal(manifest.cells[2].notebookId, undefined);
  assert.equal(manifest.cells[3].notebookId, undefined);
  assert.equal(images.length, 2);
  assert.throws(() => parseNotebook({ nbformat: 3, cells: [] }), /version 4/);
  assert.throws(() => parseNotebook({ nbformat: 4, cells: [{ cell_type: 'code' }] }), /Invalid notebook/);
});

test('public projection and generated notebook omit private code, output, attachment, and provenance', async () => {
  const { manifest } = parseNotebook(notebookFixture());
  const options = presentationSchema.parse({ title: 'Report', display: 'results-only', download: 'selected', cells: [{ key: '0', outputs: [0,1,2] }] });
  validateSelection(manifest, options);
  const data = JSON.stringify(projectArtifact(manifest, options, id => `/${id}`));
  assert.match(data, /Visible result/);
  assert.match(data, /image-0/);
  assert.doesNotMatch(data, /private|hidden output|duplicate MIME|sourceHash|notebookId|image-1/);
  const selection = await selectedNotebook(manifest, options, async () => ['image/png', Buffer.from(raster, 'base64')]);
  assert.equal(selection.cells.length, 1);
  assert.equal(selection.cells[0].source, '');
  assert.equal(selection.cells[0].outputs.length, 3);
  assert.throws(() => validateSelection(manifest, { ...options, cells: [{ key: '0', outputs: [5] }] }), /selection/);
});

test('parses quoted delimiters, quoted newlines, empty fields, and bounded sheets', async () => {
  const data = parseDelimited('\uFEFFA;B\r\n"1;2";"x\ny"\r\n"";=SUM(2)', ';', false);
  assert.deepEqual(data.rows.slice(1), [['1;2','x\ny'], ['', '=SUM(2)']]);
  assert.equal(data.header, false);
  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Public'], [42]]), 'Public');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['EXCLUDED SHEET']]), 'Private');
  const { manifest } = await parseArtifact(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'report.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const projected = projectArtifact(manifest, presentationSchema.parse({ title: 'Workbook', sheets: ['0'] }), () => '');
  assert.ok('sheets' in projected);
  assert.equal(projected.sheets.length, 1);
  assert.doesNotMatch(JSON.stringify(projected), /EXCLUDED SHEET/);
});

test('rejects traversal archives and maps structured Python metrics and rows', async () => {
  const { default: JSZip } = await import('jszip');
  const archive = new JSZip();
  archive.file('../path.txt', 'text');
  await assert.rejects(parseArtifact(await archive.generateAsync({ type: 'nodebuffer' }), 'bad.zip', 'application/zip'), /unsafe path/);
  const result = await parseArtifact(Buffer.from(JSON.stringify({ schemaVersion: 1, kind: 'metric', label: 'Rows', value: 42, unit: 'observations' })), 'rows.note-result.json', 'application/json');
  assert.ok('output' in result.manifest);
  assert.deepEqual(result.manifest.output, { kind: 'metric', label: 'Rows', value: 42, unit: 'observations' });
});
