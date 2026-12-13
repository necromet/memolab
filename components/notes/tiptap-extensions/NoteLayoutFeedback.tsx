import { useEffect, useState } from 'react';
import { NOTE_MOVE_ANNOUNCE_EVENT } from './noteLayoutCommands';
import { useNotePointerDrag } from './useNotePointerDrag';

export function NoteLayoutFeedback() {
  const [announcement, setAnnouncement] = useState('');
  const drag = useNotePointerDrag();

  useEffect(() => {
    const announce = (event: Event) => {
      const message = (event as CustomEvent<{ message: string }>).detail?.message;
      if (message) setAnnouncement(message);
    };
    window.addEventListener(NOTE_MOVE_ANNOUNCE_EVENT, announce);
    return () => window.removeEventListener(NOTE_MOVE_ANNOUNCE_EVENT, announce);
  }, []);

  return <>
    <div className="sr-only" role="status">{announcement}</div>
    {drag.marker && (
      <div className="note-drop-marker" data-orientation={drag.marker.orientation} aria-hidden="true"
        style={{
          left: drag.marker.left,
          top: drag.marker.top,
          width: drag.marker.width,
          height: drag.marker.height,
        }} />
    )}
    {drag.active && (
      <div className="note-drag-ghost" aria-hidden="true"
        style={{ left: drag.pointerX + 12, top: drag.pointerY + 12 }}>
        {drag.label}
      </div>
    )}
  </>;
}
