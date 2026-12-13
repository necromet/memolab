import StorageFilePicker from '../storage/StorageFilePicker';
import { storageRequest } from '../../services/storageService';
import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import './note-publishing.css';
export function NoteImageDialog({ onClose, onSave, noteId }: { onClose: () => void; onSave: (attrs: any) => void; noteId?: string }) {
  const [storagePicker, setStoragePicker] = useState(false);
  const [src, setSrc] = useState(''), [alt, setAlt] = useState(''), [caption, setCaption] = useState('');
  let valid = false;
  try { const url = new URL(src); valid = url.protocol === 'https:' && !url.username && !url.password; } catch { /* An empty or incomplete URL is not ready to insert. */ }
  return <Dialog open onOpenChange={open => !open && onClose()}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Image from URL</DialogTitle><DialogDescription>Add an image or animated GIF using its HTTPS URL.</DialogDescription></DialogHeader>
    <label className="grid gap-2 text-sm">Image URL<input autoFocus className="note-publish-input" value={src} onChange={event => setSrc(event.target.value)} placeholder="https://…" /></label>
    <label className="grid gap-2 text-sm">Alt text<input className="note-publish-input" value={alt} onChange={event => setAlt(event.target.value)} /></label>
    <label className="grid gap-2 text-sm">Caption (optional)<input className="note-publish-input" value={caption} onChange={event => setCaption(event.target.value)} /></label>
    {noteId && <><Button variant="outline" onClick={() => setStoragePicker(true)}>Choose from Storage</Button><StorageFilePicker open={storagePicker} onClose={() => setStoragePicker(false)} title="Copy an image from Storage" accept={file => file.size <= 5 * 1024 ** 2 && ['image/png','image/jpeg','image/webp','image/gif'].includes(file.mime)} onSelect={async file => { const result = await storageRequest('/imports/notes', { method: 'POST', body: JSON.stringify({ fileId: file.id, noteId }) }); onSave({ src: result.src, alt: alt || file.name, caption }); }}/></>}
    <Button disabled={!valid} onClick={() => onSave({ src, alt, caption })}>Insert image</Button>
  </DialogContent></Dialog>;
}
