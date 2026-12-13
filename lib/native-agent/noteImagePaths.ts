export const noteImagePath = (noteId: string, imageId: string) => `/api/notes/${encodeURIComponent(noteId)}/images/${encodeURIComponent(imageId)}`;
export const publicNoteImagePath = (noteId: string, imageId: string) => `/api/public/notes/${encodeURIComponent(noteId)}/images/${encodeURIComponent(imageId)}`;
export const NOTE_IMAGE_FILENAME_HEADER = 'X-Note-Image-Filename';
export const MAX_ENCODED_IMAGE_FILENAME = 3000;

export function noteImageDownloadPath(noteId: string, src: string) {
  const prefix = noteImagePath(noteId, '');
  return src.startsWith(prefix) && /^image_[a-f0-9]{40}$/.test(src.slice(prefix.length)) ? `${src}/download` : undefined;
}

export function publicNoteImages(document: unknown, noteId: string, origin = ''): unknown {
  const prefix = `/api/notes/${encodeURIComponent(noteId)}/images/`;
  const visit = (value: any): any => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object') return value;
    const result = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)]));
    if (result.type === 'image' && typeof result.attrs?.src === 'string' && result.attrs.src.startsWith(prefix)) {
      result.attrs.src = `${origin}${publicNoteImagePath(noteId, result.attrs.src.slice(prefix.length))}`;
    }
    return result;
  };
  return visit(document);
}
export function noteReferencesImage(document: unknown, noteId: string, imageId: string): boolean {
  const src = noteImagePath(noteId, imageId);
  const visit = (node: any): boolean => {
    if (typeof node === 'string') return node === src;
    if (Array.isArray(node)) return node.some(visit);
    if (!node || typeof node !== 'object') return false;
    return Object.entries(node).some(([key, value]) => ['coverUrl', 'poster', 'src', 'images', 'blocks', 'content', 'attrs'].includes(key) && visit(value));
  };
  return visit(document);
}
