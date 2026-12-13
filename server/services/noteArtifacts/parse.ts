import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { validateFileHeader } from '../storage/fileTypes';

export const parserVersion = 1;
export const parseBudget = 10 * 1024 ** 2;
const maxText = 2 * 1024 ** 2;
const maxImage = 5 * 1024 ** 2;
const raster = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as const;
const plain = (value: unknown) => typeof value === 'string' ? value : Array.isArray(value) && value.every(line => typeof line === 'string') ? value.join('') : '';
const text = (value: unknown) => plain(value).slice(0, maxText);
const unsupported = (reason: string) => ({ kind: 'unsupported', reason });
const visibleText = (value: unknown, kind = 'text') => {
  const source = plain(value);
  return { kind, text: source.slice(0, maxText), ...(source.length > maxText && { omittedCharacters: source.length - maxText }) };
};

function rowsFromHtml(html: string) {
  const $ = load(html);
  $('script,style,iframe,object,embed,link,template,svg').remove();
  const table = $('table').first();
  if (!table.length) return undefined;
  const rows = table.find('tr');
  return {
    kind: 'table', name: 'Output', header: rows.first().find('th').length > 0,
    rows: rows.slice(0, 1000).map((_, row) => [$(row).children('th,td').slice(0, 30).map((__, cell) => $(cell).text().slice(0, 4096)).get()]).get(),
    truncated: rows.length > 1000 || rows.toArray().some(row => $(row).children('th,td').length > 30),
  };
}

function series(data: any, xField: string, yField: string) {
  if (!Array.isArray(data) || !data.length || data.length > 1000) return null;
  const points = data.map(item => [item?.[xField], item?.[yField]]);
  return points.every(([x, y]) => (typeof x === 'string' && x.length <= 120 || Number.isFinite(x)) && Number.isFinite(y)) ? points : null;
}

function chart(data: any) {
  const plotly = data?.['application/vnd.plotly.v1+json'];
  if (plotly?.data?.length === 1) {
    const trace = plotly.data[0];
    if (['bar', 'scatter'].includes(trace?.type) && Array.isArray(trace.x) && Array.isArray(trace.y) && trace.x.length === trace.y.length && trace.x.length <= 1000) {
      const points = series(trace.x.map((x: unknown, i: number) => ({ x, y: trace.y[i] })), 'x', 'y');
      if (points) return { kind: 'chartSpec', chart: trace.type === 'bar' ? 'bar' : 'line', points };
    }
  }
  const vega = data?.['application/vnd.vegalite.v5+json'];
  if (['bar', 'line'].includes(vega?.mark) && !vega.transform && !vega.data?.url && !vega.encoding?.x?.aggregate && !vega.encoding?.y?.aggregate) {
    const points = series(vega.data?.values, vega.encoding?.x?.field, vega.encoding?.y?.field);
    if (points) return { kind: 'chartSpec', chart: vega.mark, points };
  }
}

export function parseNotebook(value: any) {
  if (value?.nbformat !== 4) throw new Error('Only notebook format version 4 is supported.');
  if (!Array.isArray(value.cells)) throw new Error('The notebook is missing its cell list.');
  const images: { id: string; mime: string; base64: string }[] = [];
  const warnings: string[] = [];
  const ids = new Map<string, number>();
  for (const cell of value.cells.slice(0, 1000)) {
    if (typeof cell?.id === 'string' && /^[\w-]{1,64}$/.test(cell.id)) ids.set(cell.id, (ids.get(cell.id) || 0) + 1);
  }
  let total = 0;
  let imageBytes = 0;
  if (value.cells.length > 1000) warnings.push(`${value.cells.length - 1000} cells omitted at the preview limit.`);
  const extract = (data: any) => {
    for (const [mime, ext] of Object.entries(raster)) {
      const base64 = plain(data?.[mime]).replace(/\s/g, '');
      if (!base64 || base64.length > Math.ceil(maxImage / 3) * 4 || !/^[\w+/]+={0,2}$/.test(base64)) continue;
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.length > maxImage || imageBytes + bytes.length > parseBudget || images.length >= 250) continue;
      try { if (validateFileHeader(`preview.${ext}`, bytes) !== mime) continue; } catch { continue; }
      const id = `image-${images.length}`;
      images.push({ id, mime, base64 });
      imageBytes += bytes.length;
      return { kind: 'image', asset: id, alt: 'Notebook plot' };
    }
  };
  const cells = value.cells.slice(0, 1000).map((cell: any, index: number) => {
    if (!cell || typeof cell.cell_type !== 'string' || !(typeof cell.source === 'string' || Array.isArray(cell.source) && cell.source.every((line: unknown) => typeof line === 'string'))) {
      throw new Error(`Invalid notebook cell at position ${index + 1}.`);
    }
    const source = text(cell.source);
    const sourceHash = createHash('sha256').update(source.replace(/\r\n/g, '\n').split('\n').map(line => line.trimEnd()).join('\n').trim()).digest('hex');
    const notebookId = ids.get(cell.id) === 1 ? cell.id : undefined;
    const base = { key: String(index), notebookId, sourceHash, source, sourceOmitted: plain(cell.source).length - source.length, type: cell.cell_type, executionCount: Number.isSafeInteger(cell.execution_count) ? cell.execution_count : undefined };
    if (cell.cell_type === 'markdown') {
      const attachments = Object.entries(cell.attachments || {}).slice(0, 100).flatMap(([name, data]) => {
        const image = extract(data);
        return image ? [{ name, ...image }] : [];
      });
      return { ...base, attachments, outputs: [] };
    }
    if (cell.cell_type !== 'code') return { ...base, type: 'raw', outputs: [] };
    if (!Array.isArray(cell.outputs)) throw new Error(`Code cell ${index + 1} is missing its output list.`);
    const outputLimit = Math.min(100, 5000 - total);
    const outputs = cell.outputs.slice(0, outputLimit).map((output: any) => {
      if (output?.output_type === 'stream') return visibleText(output.text);
      if (output?.output_type === 'error') return visibleText([plain(output.ename), plain(output.evalue), ...(Array.isArray(output.traceback) ? output.traceback : [])].join('\n'), 'error');
      if (!['display_data', 'execute_result'].includes(output?.output_type)) return unsupported('Unrecognized notebook output.');
      const data = output.data;
      return chart(data) || (data?.['text/html'] && rowsFromHtml(text(data['text/html']))) || extract(data)
        || (data?.['text/plain'] !== undefined ? visibleText(data['text/plain']) : unsupported('No supported saved representation. Interactive widgets and active HTML are omitted.'));
    });
    total += outputs.length;
    return { ...base, outputs, omittedOutputs: cell.outputs.length - outputs.length };
  });
  return { manifest: { schemaVersion: 1, kind: 'notebook', warnings, cells }, images };
}

export function parseDelimited(source: string, delimiter: string, header: boolean) {
  if (![',', ';', '\t', '|'].includes(delimiter)) throw new Error('Unsupported delimiter.');
  const rows: string[][] = [];
  let row: string[] = [], value = '', quoted = false, columnCount = 0, rowCount = 0, truncated = false;
  const column = () => {
    columnCount++;
    if (columnCount <= 30) row.push(value);
    else truncated = true;
    value = '';
  };
  const finish = () => {
    column();
    rowCount++;
    if (rowCount <= 1000) rows.push(row);
    else truncated = true;
    row = [];
    columnCount = 0;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i + 1] === '"') { if (value.length < 4096) value += '"'; else truncated = true; i++; }
      else if (quoted || !value) quoted = !quoted;
      else if (value.length < 4096) value += c;
    } else if (!quoted && c === delimiter) column();
    else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && source[i + 1] === '\n') i++;
      finish();
    } else if (value.length < 4096) value += c;
    else truncated = true;
  }
  if (quoted) throw new Error('An enclosed field is missing its closing quote. Check the delimiter and encoding.');
  if (value || columnCount || (source.length && !/[\r\n]$/.test(source))) finish();
  return { key: '0', name: 'Data', rows, header, truncated, rowCount, delimiter };
}

async function inspectArchive(bytes: Buffer, expand: boolean) {
  const { default: JSZip } = await import('jszip');
  const archive = await JSZip.loadAsync(bytes);
  const entries = Object.values(archive.files);
  if (entries.length > 2000) throw new Error('The archive contains more than 2,000 entries.');
  let expanded = 0;
  const listing = [];
  for (const entry of entries) {
    const original = (entry as any).unsafeOriginalName || entry.name;
    if (/^(?:[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(original) || /[\u0000-\u001f]/.test(original)) throw new Error('The archive contains an unsafe path.');
    if (entry.dir) continue;
    listing.push({ name: entry.name.slice(0, 500), size: Number((entry as any)._data?.uncompressedSize || 0) });
    if (expand) for await (const chunk of new Readable().wrap(entry.nodeStream() as any)) {
      expanded += chunk.length;
      if (expanded > 50 * 1024 ** 2) throw new Error('Expanded archive exceeds the 50 MiB budget.');
    }
  }
  return listing;
}

export interface DelimitedOptions { delimiter?: string; encoding?: string }
export async function parseArtifact(bytes: Buffer, name: string, mime: string, options?: DelimitedOptions) {
  const extension = name.split('.').at(-1)?.toLowerCase();
  const manifest = (data: Record<string, unknown>) => ({ manifest: { schemaVersion: 1, ...data }, images: [] });
  if (extension === 'pdf' || ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mime) || /^(audio|video)\//.test(mime)) return manifest({ kind: 'media' });
  if (bytes.length > parseBudget) return manifest(unsupported('This file exceeds the structured preview input limit.'));
  if (name.endsWith('.note-result.json')) {
    const output = JSON.parse(new TextDecoder().decode(bytes));
    if (output?.schemaVersion === 1 && output.kind === 'metric' && typeof output.label === 'string' &&
      (typeof output.value === 'string' || Number.isFinite(output.value))) {
      return manifest({ kind: 'saved-output', output: { kind: 'metric', label: output.label.slice(0, 200), value: typeof output.value === 'string' ? output.value.slice(0, 500) : output.value, unit: text(output.unit).slice(0, 80) } });
    }
    if (output?.schemaVersion === 1 && output.kind === 'table' && Array.isArray(output.columns) && Array.isArray(output.rows) && output.rows.every(Array.isArray)) {
      const rows = [output.columns, ...output.rows.slice(0, 999)].map(row => row.slice(0, 30).map((value: unknown) => typeof value === 'string' ? value.slice(0, 4096) : Number.isFinite(value) ? String(value) : ''));
      return manifest({ kind: 'saved-output', output: { kind: 'table', name, header: true, rows, truncated: !!output.truncated || output.rows.length > 999 || output.columns.length > 30 } });
    }
    return manifest(unsupported('Invalid versioned Python saved result.'));
  }
  if (extension === 'ipynb') return parseNotebook(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  if (extension === 'csv' || extension === 'tsv') {
    const encoding = options?.encoding || (bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8');
    let source;
    try { source = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { return manifest(unsupported('This file could not be decoded. Save it as UTF-8 to preview it.')); }
    const delimiter = options?.delimiter || (extension === 'tsv' ? '\t' : ',');
    try {
      return manifest({ kind: 'spreadsheet', sheets: [{ ...parseDelimited(source, delimiter, true), encoding }] });
    } catch (failure) {
      return manifest(unsupported(failure instanceof Error ? failure.message : 'This file could not be parsed.'));
    }
  }
  if (extension === 'zip') return manifest({ kind: 'entries', entries: await inspectArchive(bytes, false) });
  if (extension === 'xlsx' || extension === 'docx') {
    await inspectArchive(bytes, true);
    if (extension === 'docx') {
      const mammoth = await import('mammoth');
      const images: { id: string; mime: string; base64: string }[] = [];
      let total = 0;
      const result = await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async image => {
        const extension = raster[image.contentType as keyof typeof raster];
        if (!extension || images.length >= 50) return { src: '' };
        const bytes = await image.readAsBuffer();
        if (bytes.length > maxImage || total + bytes.length > parseBudget) return { src: '' };
        try { if (validateFileHeader(`preview.${extension}`, bytes) !== image.contentType) return { src: '' }; } catch { return { src: '' }; }
        const id = `image-${images.length}`;
        images.push({ id, mime: image.contentType, base64: bytes.toString('base64') });
        total += bytes.length;
        return { src: id };
      }) });
      const $ = load(result.value);
      $('script,style,iframe,object,embed,link,template,svg').remove();
      $('p,h1,h2,h3,h4,li,tr').after('\n');
      const parts = $('body').children().slice(0, 1000).toArray().flatMap((element) => {
        const content: any[] = [];
        const tag = /^h[1-4]$/.test(element.tagName) ? 'heading' : 'paragraph';
        const paragraph = $(element).text().trim();
        if (paragraph) content.push({ kind: tag, text: paragraph.slice(0, 12000) });
        $(element).find('img').each((_, img) => {
          const asset = $(img).attr('src');
          if (images.some(item => item.id === asset)) content.push({ kind: 'image', asset, alt: ($(img).attr('alt') || '').slice(0, 500) });
        });
        return content;
      });
      return { manifest: { schemaVersion: 1, kind: 'document', parts }, images };
    }
    const XLSX = await import('xlsx');
    const book = XLSX.read(bytes, { type: 'buffer', sheetRows: 1001, dense: true, cellFormula: true, cellHTML: false, bookVBA: false });
    const sheets = book.SheetNames.slice(0, 20).map((name, index) => {
      const sheet = book.Sheets[name];
      const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
      const limit = { s: range.s, e: { r: Math.min(range.e.r, range.s.r + 999), c: Math.min(range.e.c, range.s.c + 29) } };
      const { e, s } = limit;
      const formulas: { row: number; column: number; text: string; missing: boolean }[] = [];
      for (let row = s.r; row <= e.r; row++) for (let column = s.c; column <= e.c; column++) {
        const cell = sheet['!data']?.[row]?.[column];
        if (cell?.f) formulas.push({ row: row - s.r + 1, column: column - s.c + 1, text: String(cell.f).slice(0, 4096), missing: cell.v == null || cell.t === 'z' });
      }
      const rows = (XLSX.utils.sheet_to_json(sheet, { range: limit, header: 1, defval: '', raw: false }) as unknown[][]).map(row => row.map(value => String(value).slice(0, 4096)));
      return { key: String(index), name, rows, formulas, hidden: !!book.Workbook?.Sheets?.[index]?.Hidden, header: false, missingValues: formulas.filter(formula => formula.missing).length, truncated: !!sheet['!fullref'] || e.r < range.e.r || e.c < range.e.c };
    });
    return manifest({ kind: 'spreadsheet', sheets, warnings: book.SheetNames.length > 20 ? [`${book.SheetNames.length - 20} sheets omitted at the preview limit.`] : [] });
  }
  if (mime.startsWith('text/') && !['html', 'htm'].includes(extension || '') || ['json', 'md', 'mdx'].includes(extension || '')) {
    return manifest({ ...visibleText(new TextDecoder().decode(bytes), extension === 'md' || extension === 'mdx' ? 'markdown' : 'text'), language: extension });
  }
  return manifest(unsupported('Preview is unavailable for this file type.'));
}
