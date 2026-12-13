import React, { useState } from 'react';
import { noteVideoSource } from '@memolab/config';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
export function NoteVideoDialog({ initial, onClose, onSave }: { initial: any; onClose: () => void; onSave: (attrs: any) => void }) {
  const [src, setSrc] = useState(initial.src || '');
  const [poster, setPoster] = useState(initial.poster || '');
  const [caption, setCaption] = useState(initial.caption || '');
  const valid = noteVideoSource(src.trim());
  return <Dialog open onOpenChange={open => !open && onClose()}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Video</DialogTitle><DialogDescription>Paste a YouTube, Vimeo or HTTPS MP4/WebM link.</DialogDescription></DialogHeader>
    <label className="grid gap-2 text-sm">Video URL<input autoFocus className="note-publish-input" value={src} onChange={event => setSrc(event.target.value)} placeholder="https://…" /></label>
    <label className="grid gap-2 text-sm">Poster URL (optional)<input className="note-publish-input" value={poster} onChange={event => setPoster(event.target.value)} /></label>
    <label className="grid gap-2 text-sm">Caption (optional)<input className="note-publish-input" value={caption} onChange={event => setCaption(event.target.value)} /></label>
    {src && !valid && <p role="status" className="text-sm">Use a supported HTTPS video link.</p>}
    <Button disabled={!valid || !!poster && !/^https:\/\//.test(poster)} onClick={() => onSave({ src: src.trim(), poster, caption })}>Save video</Button>
  </DialogContent></Dialog>;
}
