import { createHash } from 'node:crypto';
import { query } from '../db/pg';
import { MAX_ENCODED_IMAGE_FILENAME, noteImagePath, noteReferencesImage } from '../../lib/native-agent/noteImagePaths';

export const MAX_NOTE_IMAGE_BYTES = 5 * 1024 * 1024;
export const NOTE_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export function uploadedImageFilename(encoded?: string) {
  if (encoded && encoded.length <= MAX_ENCODED_IMAGE_FILENAME) {
    try {
      const name = decodeURIComponent(encoded);
      if (name.trim() && !['.', '..'].includes(name.trim()) && name.length <= 255 && !/[\x00-\x1f\x7f/\\]/.test(name)) return name;
    } catch { /* Accept legacy uploads without a usable filename. */ }
  }
  return 'Uploaded image';
}

export function noteImageFilename(row: { mime_type: string; filename: string }) {
  if (row.filename && !['Uploaded image', 'Published image'].includes(row.filename)) return row.filename;
  const subtype = row.mime_type.split('/')[1];
  return `image.${subtype === 'jpeg' ? 'jpg' : subtype}`;
}
export function validateNoteImage(bytes: Buffer, mimeType: string) {
  if (!bytes.length || bytes.length > MAX_NOTE_IMAGE_BYTES) throw new Error('Images must be between 1 byte and 5 MiB');
  const detected = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg'
    : ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString()) ? 'image/gif'
    : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : undefined;
  if (!detected || detected !== mimeType) throw new Error('Image contents must match a supported PNG, JPEG, WebP, or GIF type');
}
export const noteImageId = (noteId: string, executionId: string, key: string) => `image_${createHash('sha256').update(`${noteId}:${executionId}:${key}`).digest('hex').slice(0, 40)}`;
export function noteImageResult(row: any, alt = '') {
  const src = noteImagePath(row.note_id, row.id);
  const title = row.attribution || row.filename;
  return { imageId: row.id, resourceId: row.note_id, src, mimeType: row.mime_type, attribution: row.attribution || '', ...(row.source_url ? { sourceUrl: row.source_url } : {}), imageNode: { type: 'image', attrs: { src, alt, title } }, requiresUserApply: true, message: 'Image stored. Insert this imageNode or src in a Notes draft proposal for review.' };
}
export async function storeNoteImage(input: { id: string; noteId: string; bytes: Buffer; mimeType: string; filename: string; sourceUrl?: string; attribution?: string }) {
  validateNoteImage(input.bytes, input.mimeType);
  return (await query('INSERT INTO note_image_assets(id,note_id,mime_type,filename,image_data,source_url,attribution) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET id=EXCLUDED.id RETURNING id,note_id,mime_type,filename,source_url,attribution', [input.id, input.noteId, input.mimeType, input.filename, input.bytes, input.sourceUrl || null, input.attribution || null])).rows[0];
}
export async function readNoteImage(noteId: string, imageId: string, publicOnly = false) {
  const row = (await query(`SELECT a.*,n.is_published,p.snapshot_json FROM note_image_assets a JOIN notes n ON n.id=a.note_id LEFT JOIN note_publications p ON p.note_id=n.id WHERE a.note_id=$1 AND a.id=$2${publicOnly ? ' AND n.is_published=TRUE' : ''}`, [noteId, imageId])).rows[0];
  if (!row) return undefined;
  if (publicOnly) {
    let blocks: unknown;
    try { blocks = typeof row.snapshot_json === 'string' ? JSON.parse(row.snapshot_json) : row.snapshot_json; } catch { return undefined; }
    if (!row.is_published || !noteReferencesImage(blocks, noteId, imageId)) return undefined;
  }
  return row;
}

export function readIncludedNoteImage(parentId: string, revision: number, noteId: string, imageId: string) {
  return query(`SELECT image.mime_type, image.image_data FROM note_publication_inclusion_images image
    JOIN note_publication_inclusions i USING(parent_id, child_id)
    JOIN note_publications p ON p.note_id=i.parent_id AND p.revision=i.revision
    JOIN notes n ON n.id=p.note_id AND n.is_published
    WHERE i.parent_id=$1 AND i.revision=$2 AND i.child_id=$3 AND image.image_id=$4`, [parentId, revision, noteId, imageId])
    .then(result => result.rows[0]);
}
