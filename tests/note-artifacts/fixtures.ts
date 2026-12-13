export const raster = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/aL3sAAAAASUVORK5CYII=';
export function notebookFixture(result = 'Visible result') {
  return {
    nbformat: 4, nbformat_minor: 5, metadata: { colab: { provenance: ['private-object-key'] }, widgets: { active: true } },
    cells: [
      { id: 'output-cell', cell_type: 'code', metadata: {}, source: ['private_token = "never publish"\n', 'print("output")'], execution_count: 4,
        outputs: [
          { output_type: 'stream', name: 'stdout', text: [result, '\n'] },
          { output_type: 'display_data', data: { 'image/png': raster, 'text/plain': 'duplicate MIME alternative' }, metadata: {} },
          { output_type: 'execute_result', data: { 'text/html': '<table><tr><th>Total</th></tr><tr><td>42<script>alert(1)</script><img src="https://example.test/pixel"></td></tr></table>' }, metadata: {} },
          { output_type: 'stream', name: 'stderr', text: 'hidden output' },
        ] },
      { id: 'markdown-cell', cell_type: 'markdown', metadata: {}, source: ['# Saved report\n', '![Chart](attachment:plot.png)'], attachments: { 'plot.png': { 'image/png': raster } } },
      { id: 'hidden-cell', cell_type: 'code', metadata: {}, source: 'private notebook cell', execution_count: null, outputs: [] },
      { id: 'hidden-cell', cell_type: 'code', metadata: {}, source: 'empty()', execution_count: null, outputs: [] },
    ],
  };
}

export function pdfFixture() {
  const stream = (label: string) => {
    const text = `BT /F1 16 Tf 24 140 Td (${label}) Tj ET`;
    return `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  };
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 180] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    stream('Saved page one'),
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 180] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    stream('Saved page two'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let contents = '%PDF-1.4\n';
  const offsets = objects.map((value, index) => {
    const offset = contents.length;
    contents += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return offset;
  });
  const crossReference = contents.length;
  contents += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`;
  return Buffer.from(contents);
}
