import { readFile, writeFile } from 'node:fs/promises';
import { parseArtifact } from './parse';

const [input, output, name, mime, options] = process.argv.slice(2);
try {
  const result = await parseArtifact(await readFile(input), name, mime, options ? JSON.parse(options) : undefined);
  const serialized = JSON.stringify(result);
  if (Buffer.byteLength(serialized) > 24 * 1024 ** 2) throw new Error('Normalized preview exceeds its size budget.');
  await writeFile(output, serialized, { mode: 0o600 });
} catch (error) {
  await writeFile(output, JSON.stringify({ manifest: { schemaVersion: 1, kind: 'unsupported', reason: error instanceof SyntaxError ? 'Malformed notebook or structured data.' : error instanceof Error && /^(Only notebook|The (?:notebook|archive)|Expanded archive|Invalid notebook|Code cell|Normalized preview)/.test(error.message) ? error.message : 'File parsing failed. The format may be damaged, encrypted, or unsupported.' }, images: [] }), { mode: 0o600 });
}
