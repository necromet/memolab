import { z } from 'zod';

const key = z.string().regex(/^\d{1,4}$/);
const caption = z.string().trim().max(500);
export const presentationSchema = z.object({
  title: z.string().trim().min(1).max(200),
  caption: caption.optional(),
  alt: caption.optional(),
  sourceUrl: z.string().max(2000).refine(value => {
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
  }).optional(),
  reproducibility: z.string().trim().max(4000).optional(),
  display: z.enum(['code-and-results', 'results-only', 'code-only']).default('code-and-results'),
  codeCollapsed: z.boolean().default(true),
  preview: z.boolean().default(true),
  download: z.enum(['none', 'selected', 'original']).default('none'),
  cells: z.array(z.object({ key, outputs: z.array(z.number().int().min(0).max(99)).max(100), caption: caption.optional(), alt: caption.optional() })).max(1000).optional(),
  sheets: z.array(key).max(20).optional(),
  header: z.boolean().optional(),
  formulas: z.boolean().default(false),
});
export type Presentation = z.infer<typeof presentationSchema>;

export function validateSelection(manifest: any, options: Presentation) {
  if (manifest.kind === 'notebook') {
    const keys = new Set<string>();
    if ((options.preview || options.download === 'selected') && !options.cells?.length) throw new Error('Choose at least one notebook cell.');
    for (const selection of options.cells ?? []) {
      const cell = manifest.cells.find((value: any) => value.key === selection.key);
      if (!cell || keys.has(selection.key) || selection.outputs.some(index => index >= cell.outputs.length) || new Set(selection.outputs).size !== selection.outputs.length) throw new Error('Invalid notebook selection.');
      keys.add(selection.key);
    }
  } else if (options.cells) throw new Error('Notebook cells are unavailable for this artifact.');
  if (manifest.kind === 'spreadsheet') {
    if ((options.preview && !options.sheets?.length) || (options.sheets && (new Set(options.sheets).size !== options.sheets.length || options.sheets.some(key => !manifest.sheets.some((sheet: any) => sheet.key === key))))) throw new Error('Choose available sheets to preview.');
  } else if (options.sheets) throw new Error('Sheet selection is unavailable for this artifact.');
  if (options.download === 'selected' && manifest.kind !== 'notebook') throw new Error('Selected-content downloads are available for notebooks.');
}

// Keep this allowlist separate from the private import manifest.
export function projectArtifact(manifest: any, options: Presentation, assetUrl: (asset: string) => string) {
  const base = { schemaVersion: 1, kind: manifest.kind, title: options.title, caption: options.caption, sourceUrl: options.sourceUrl, reproducibility: options.reproducibility };
  if (options.preview === false) return { ...base, kind: 'unsupported', reason: 'The author disabled this preview.' };
  const image = (output: any, alt?: string) => ({ kind: 'image', src: assetUrl(output.asset), alt: alt || output.alt });
  if (manifest.kind === 'notebook') {
    const selections = new Map(options.cells?.map(cell => [cell.key, cell]));
    const cells = manifest.cells.flatMap((cell: any) => {
      const selection = selections.get(cell.key);
      if (!selection) return [];
      const code = cell.type === 'code';
      const visible = !code || options.display !== 'results-only';
      return [{
        type: cell.type,
        ...(visible && { source: cell.source, sourceOmitted: cell.sourceOmitted }),
        ...(cell.type === 'markdown' && { attachments: cell.attachments?.map((item: any) => ({ name: item.name, ...image(item) })) }),
        ...(code && options.display !== 'code-only' && {
          outputs: cell.outputs.flatMap((output: any, index: number) => selection.outputs.includes(index) ? [output.kind === 'image' ? image(output, selection.alt) : output] : []),
          omittedOutputs: cell.omittedOutputs,
          noSavedResults: !cell.outputs.length && !cell.omittedOutputs,
          executionCount: cell.executionCount,
        }),
        caption: selection.caption,
      }];
    });
    return { ...base, cells, codeCollapsed: options.codeCollapsed, warnings: manifest.warnings };
  }
  if (manifest.kind === 'spreadsheet') {
    const sheets = manifest.sheets.flatMap((sheet: any) => options.sheets?.includes(sheet.key)
      ? [{ name: sheet.name, rows: sheet.rows, header: options.header ?? sheet.header, truncated: sheet.truncated, missingValues: sheet.missingValues, rowCount: sheet.rowCount, delimiter: sheet.delimiter, encoding: sheet.encoding, ...(options.formulas && { formulas: sheet.formulas }) }] : []);
    return { ...base, sheets };
  }
  if (manifest.kind === 'media') return { ...base, src: assetUrl('preview'), alt: options.alt };
  if (manifest.kind === 'document') return { ...base, parts: manifest.parts?.map((item: any) => item.kind === 'image' ? image(item) : item) };
  if (['text', 'markdown'].includes(manifest.kind)) return { ...base, text: manifest.text, language: manifest.language, omittedCharacters: manifest.omittedCharacters };
  if (manifest.kind === 'saved-output') return { ...base, output: manifest.output };
  if (manifest.kind === 'entries') return { ...base, entries: manifest.entries };
  return { ...base, reason: manifest.reason };
}

export async function selectedNotebook(manifest: any, options: Presentation, readImage: (asset: string) => Promise<[string, Buffer]>) {
  const selected = projectArtifact(manifest, { ...options, preview: true }, asset => asset);
  const outputs = async (output: any) => {
    if (output.kind === 'image') {
      const [mime, bytes] = await readImage(output.src);
      return { output_type: 'display_data', metadata: {}, data: { [mime]: bytes.toString('base64') } };
    }
    return { output_type: 'stream', name: output.kind === 'error' ? 'stderr' : 'stdout',
      text: output.text ?? (output.rows || output.points)?.map((row: string[]) => row.join('\t')).join('\n') ?? output.reason ?? '' };
  };
  const cells = await Promise.all(('cells' in selected ? selected.cells : []).map(async (cell: any) => {
    const base = { cell_type: cell.type, metadata: {}, source: cell.source || '' };
    if (cell.type === 'code') return { ...base, execution_count: cell.executionCount ?? null, outputs: await Promise.all((cell.outputs || []).map(outputs)) };
    if (cell.type === 'markdown' && cell.attachments?.length) {
      return { ...base, attachments: Object.fromEntries(await Promise.all(cell.attachments.map(async (image: any) => {
        const [mime, bytes] = await readImage(image.src);
        return [image.name, { [mime]: bytes.toString('base64') }];
      }))) };
    }
    return base;
  }));
  return { nbformat: 4, nbformat_minor: 4, metadata: {}, cells };
}
