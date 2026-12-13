import { StorageError } from './config';
import { PARQUET_STORAGE_MIME } from '../../../lib/notes/datasetStorage';

const types: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  parquet: PARQUET_STORAGE_MIME,
  pq: PARQUET_STORAGE_MIME,
  txt: 'text/plain',
  md: 'text/plain',
  mdx: 'text/plain',
  ipynb: 'application/json',
  json: 'application/json',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
};
Object.assign(types, {
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  bz2: 'application/x-bzip2',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  aac: 'audio/aac',
});
const code = new Set(
  'js ts tsx jsx css scss py go rb java c cpp h rs sql sh yml yaml toml log ini conf vue svelte graphql'.split(
    ' ',
  ),
);
export function fileMime(name: string) {
  const ext = name.split('.').at(-1)!.toLowerCase();
  const mime = types[ext] || (code.has(ext) ? 'text/plain' : undefined);
  if (!mime)
    throw new StorageError(
      'unsupported_type',
      'This file extension is not supported',
      415,
    );
  return mime;
}
export function validateFileHeader(name: string, header: Buffer) {
  const mime = fileMime(name),
    ext = name.split('.').at(-1)!.toLowerCase();
  // Image exports can retain a different raster extension. Use their bytes for
  // the stored MIME so previews and downloads describe the original correctly.
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff'].includes(ext)) {
    if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
      return 'image/png';
    if (header[0] === 255 && header[1] === 216 && header[2] === 255)
      return 'image/jpeg';
    if (/^GIF8[79]a/.test(header.toString('ascii', 0, 6)))
      return 'image/gif';
    if (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP')
      return 'image/webp';
  }
  const matches =
    ext === 'png'
      ? header
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : ['jpg', 'jpeg'].includes(ext)
        ? header[0] === 255 && header[1] === 216 && header[2] === 255
        : ext === 'gif'
          ? /^GIF8[79]a/.test(header.toString('ascii', 0, 6))
          : ext === 'webp'
            ? header.toString('ascii', 0, 4) === 'RIFF' &&
              header.toString('ascii', 8, 12) === 'WEBP'
            : ext === 'pdf'
              ? header.toString('ascii', 0, 5) === '%PDF-'
              : ['zip', 'docx', 'xlsx', 'pptx', 'ods'].includes(ext)
                ? header[0] === 0x50 && header[1] === 0x4b
                : mime.startsWith('text/') ||
                    ['json', 'xml', 'svg'].includes(ext)
                  ? !header.includes(0) || ['csv', 'tsv'].includes(ext) && (header[0] === 0xff && header[1] === 0xfe || header[0] === 0xfe && header[1] === 0xff)
                  : true;
  if (!matches)
    throw new StorageError(
      'type_mismatch',
      'File contents do not match the filename',
      415,
    );
  return mime;
}
export function parseRange(header: string | undefined, size: number) {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]))
    throw new StorageError('range', 'Invalid byte range', 416);
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start > end ||
    start >= size ||
    start < 0 ||
    (!match[1] && Number(match[2]) === 0)
  )
    throw new StorageError('range', 'Unsatisfiable byte range', 416);
  return { start, end };
}
