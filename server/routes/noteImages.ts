import type { RequestHandler } from 'express';
import { noteImageFilename, readIncludedNoteImage, readNoteImage } from '../services/noteImageAssets';
import { contentDisposition } from '../services/storage/contentDisposition';

export function serveNoteImage(publicOnly = false, download = false, linked = false): RequestHandler {
  return async (req, res) => {
    try {
      const noteId = String(req.params.noteId);
      const imageId = String(req.params.imageId);
      const revision = Number(req.params.revision);
      const row = linked
        ? Number.isInteger(revision) && revision > 0 && revision <= 2147483647
          && await readIncludedNoteImage(String(req.params.parentId), revision, noteId, imageId)
        : await readNoteImage(noteId, imageId, publicOnly);
      if (!row) { res.status(404).json({ error: 'Image not found' }); return; }
      res.set({
        'Content-Type': download ? 'application/octet-stream' : row.mime_type,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': download ? 'private, no-store' : 'no-store',
        'Content-Disposition': download ? contentDisposition(noteImageFilename(row), true) : 'inline',
      }).send(row.image_data);
    } catch { res.status(500).json({ error: 'Could not load this image' }); }
  };
}
