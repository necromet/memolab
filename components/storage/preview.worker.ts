import JSZip from 'jszip';

self.onmessage = async (
  event: MessageEvent<{ bytes: ArrayBuffer; extension: string }>,
) => {
  try {
    const { bytes, extension } = event.data;
    if (extension === 'ipynb') {
      const notebook = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (notebook.nbformat !== 4 || !Array.isArray(notebook.cells)) throw new Error('This file is not a supported version 4 notebook.');
      const source = (value: unknown) => (typeof value === 'string' ? value : Array.isArray(value) ? value.filter(line => typeof line === 'string').join('') : '').slice(0, 2 * 1024 ** 2);
      let count = 0;
      const cells = notebook.cells.slice(0, 1000).map((cell: any) => {
        const outputs = (Array.isArray(cell?.outputs) ? cell.outputs : []).slice(0, Math.min(100, 5000 - count)).map((output: any) => {
          if (output?.output_type === 'stream') return { kind: 'text', text: source(output.text) };
          if (output?.output_type === 'error') return { kind: 'error', text: source(output.traceback) };
          for (const mime of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
            const encoded = source(output?.data?.[mime]).replace(/\s/g, '');
            if (encoded.length && /^[\w+/]+={0,2}$/.test(encoded)) return { kind: 'image', src: `data:${mime};base64,${encoded}`, alt: 'Saved notebook plot' };
          }
          return output?.data?.['text/plain'] === undefined ? { kind: 'unsupported', reason: 'No supported saved representation.' } : { kind: 'text', text: source(output.data['text/plain']) };
        });
        count += outputs.length;
        return { type: ['code','markdown'].includes(cell?.cell_type) ? cell.cell_type : 'raw', source: source(cell?.source), ...(cell?.cell_type === 'code' && { outputs }) };
      });
      self.postMessage({ kind: 'notebook', cells, codeCollapsed: true, warnings: notebook.cells.length > 1000 ? ['Additional cells were omitted.'] : [] });
      return;
    }
    if (!['csv','tsv'].includes(extension)) {
      const zip = await JSZip.loadAsync(bytes),
        entries = Object.values(zip.files);
      const expanded = entries.reduce(
        (n, f) => n + Number((f as any)._data?.uncompressedSize || 0),
        0,
      );
      if (entries.length > 2000 || expanded > 50 * 1024 ** 2)
        throw new Error(
          'Expanded preview exceeds its safety budget. Download the file instead.',
        );
      if (extension === 'zip') {
        self.postMessage({
          kind: 'entries',
          entries: entries.map((f) => ({
            name: f.name,
            size: Number((f as any)._data?.uncompressedSize || 0),
          })),
        });
        return;
      }
    }
    if (['csv', 'tsv', 'xlsx'].includes(extension)) {
      const XLSX = await import('xlsx'),
        book = XLSX.read(bytes, {
          type: 'array',
          sheetRows: 1001,
        ...(extension === 'tsv' && { FS: '\t' }),
          cellHTML: false,
          cellFormula: false,
          bookVBA: false,
        });
      const sheets = book.SheetNames.slice(0, 20).map((name) => ({
        name,
        header: false,
        truncated: !!book.Sheets[name]['!fullref'],
        rows: XLSX.utils
          .sheet_to_json(book.Sheets[name], {
            header: 1,
            defval: '',
            raw: false,
          })
          .slice(0, 1000)
          .map((r: any) => r.slice(0, 30).map((v: any) => String(v))),
      }));
      self.postMessage({ kind: 'table', sheets });
      return;
    }
    if (extension === 'docx') {
      const mammoth = await import('mammoth/mammoth.browser');
      const result = await mammoth.convertToHtml({ arrayBuffer: bytes });
      self.postMessage({ kind: 'html', html: result.value });
      return;
    }
    throw new Error('Preview is unavailable for this format.');
  } catch (e: any) {
    self.postMessage({ error: e.message || 'Preview failed' });
  }
};
