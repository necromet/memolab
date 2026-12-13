const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const paragraph = value => ({ type: 'paragraph', content: [text(value)] });
export const NOTE_FORMAT_FIXTURE = {
  id: 'fixture.html', title: 'Published formatting', icon: 'Heart', iconColor: '#3b82f6',
  slug: 'formatting-fixture', summary: 'Formatting preserved from Notes.', isPublished: true,
  publishedAt: '2026-10-13T00:00:00Z', updatedAt: '2026-10-13T00:00:00Z', children: [],
  blocks: { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [text('Aligned heading')] },
    { type: 'paragraph', attrs: { textAlign: 'right' }, content: [text('Styled text', [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'highlight' }, { type: 'textStyle', attrs: { color: '#c026d3', fontSize: '20px', fontFamily: 'Georgia' } }]), { type: 'hardBreak' }, text('Second line')] },
    { type: 'paragraph' },
    { type: 'orderedList', attrs: { start: 4 }, content: [{ type: 'listItem', content: [paragraph('Nested list'), { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Nested bullet')] }] }] }] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [paragraph('Finished task')] }, { type: 'taskItem', attrs: { checked: false }, content: [paragraph('Open task')] }] },
    { type: 'callout', attrs: { icon: 'Heart' }, content: [paragraph('Callout formatting')] },
    { type: 'toggle', attrs: { open: false }, content: [paragraph('Collapsed section'), paragraph('Hidden detail')] },
    { type: 'table', content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2, rowspan: 1, colwidth: [180, 240] }, content: [paragraph('Merged heading')] }] },
      { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [180] }, content: [{ type: 'heading', attrs: { level: 3 }, content: [text('Cell heading')] }, paragraph('Cell second paragraph')] }, { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [240] }, content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Cell list')] }] }] }] },
    ] },
    { type: 'blockquote', content: [paragraph('Quoted passage')] },
    { type: 'codeBlock', attrs: { language: 'javascript' }, content: [text('const answer = 42;\nconsole.log(answer);')] },
    { type: 'codeBlock', attrs: { language: 'postgresql' }, content: [text("-- Monthly signups\nSELECT month, SUM(signups) AS total\nFROM saved_results\nWHERE month <> 'Unknown'\nGROUP BY month;")] },
    { type: 'paragraph', content: [text('Linked page', [{ type: 'noteLink', attrs: { noteId: 'public-note', noteTitle: 'Linked page' } }]), text(' Unsafe link', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])] },
    { type: 'pythonCell', attrs: { code: 'print("Saved output")', stdout: 'Saved output', stderr: '', executionTime: 12, exitCode: 0, images: [] } },
    { type: 'sqlCell', attrs: { sql: 'SELECT month, signups FROM saved_results;', connectionName: 'Saved database', viewMode: 'chart', isSqlCollapsed: true, chartType: 'line', xAxis: 'month', yAxes: ['signups', 'converted'], columns: ['month', 'signups', 'converted'], rows: [['Jan', 120, 45], ['Feb', 190, 80], ['Mar', 240, 135]], rowCount: 3, executionTime: 15 } },
    { type: 'sqlCell', attrs: { sql: 'SELECT * FROM saved_results;', viewMode: 'table', columns: ['row', 'data'], rows: Array.from({ length: 19 }, (_, index) => [index + 1, { value: index + 1 }]), rowCount: 19 } },
    { type: 'image', attrs: { src: 'javascript:alert(1)', alt: 'Unsafe image' } },
  ] },
};
