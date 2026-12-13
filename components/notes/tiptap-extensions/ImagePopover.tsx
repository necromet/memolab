import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAnchoredOverlay } from '../useAnchoredOverlay';
import { ExternalLink, Trash2, X } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import type { ImagePopoverState } from './ImagePopoverPlugin';
import { noteImageDownloadPath } from '../../../lib/native-agent/noteImagePaths';
import { Button } from '@/components/ui/button';

interface ImagePopoverProps {
  editor: Editor;
  noteId: string;
  state: ImagePopoverState;
  onClose: () => void;
}

export const ImagePopover: React.FC<ImagePopoverProps> = ({ editor, noteId, state, onClose }) => {
  const [editAlt, setEditAlt] = useState(state.alt);
  const [caption, setCaption] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const anchor = state.pos == null ? null : editor.view.nodeDOM(state.pos) as HTMLElement | null;
  const popoverStyle = useAnchoredOverlay(popoverRef, state.rect, 'top', anchor);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditAlt(state.alt);
    setIsEditing(false);
  }, [state.src, state.alt]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isEditing]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (popoverRef.current?.contains(document.activeElement)) editor.view.focus();
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [editor, onClose]);

  if (!state.rect || !state.active) return null;

  const handleDelete = () => {
    if (state.pos !== null) {
      editor.chain().focus().deleteRange({ from: state.pos, to: state.pos + 1 }).run();
    }
    onClose();
  };

  const handleSaveAlt = () => {
    if (state.pos !== null) {
      const imageNode = editor.view.state.doc.nodeAt(state.pos);
      if (imageNode?.type.name === 'image' && imageNode.attrs.src === state.src) {
        const tr = editor.view.state.tr;
        tr.setNodeMarkup(state.pos, undefined, { ...imageNode.attrs, alt: editAlt, caption });
        editor.view.dispatch(tr);
      }
    }
    setIsEditing(false);
  };

  const handleOpen = () => {
    window.open(state.src, '_blank', 'noopener,noreferrer');
  };



  const download = noteImageDownloadPath(noteId, state.src);
  return createPortal(
    <div ref={popoverRef} style={popoverStyle} role="dialog" aria-label="Image options" data-note-image-options>
      <div
        className="tiptap-popover flex items-center gap-1.5 rounded-box border border-base-300 bg-base-100 text-base-content shadow-xl p-1.5"
        data-placement="bottom"
        style={{ minWidth: isEditing ? 'min(240px, calc(100vw - 24px))' : 'auto', maxWidth: '100%', flexWrap: 'wrap' }}
      >
        {isEditing ? (
          <>
            <input
              ref={inputRef}
              type="text"
              value={editAlt}
              onChange={(e) => setEditAlt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveAlt();
                if (e.key === 'Escape') setIsEditing(false);
              }}
              className="input input-xs flex-1 min-w-[110px] bg-base-200 text-xs"
              placeholder="Alt text..."
            />
            <input
              className="input input-xs min-w-[110px] bg-base-200 text-xs"
              aria-label="Image caption"
              placeholder="Caption (optional)"
              value={caption}
              onChange={event => setCaption(event.target.value)}
            />
            <button
              type="button"
              onClick={handleSaveAlt}
              className="btn btn-primary btn-xs text-ui-label"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              aria-label="Cancel editing alt text"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-base-content/70"
            >
              <X size={12} />
            </button>
          </>
        ) : (
          <>
            <span className="text-xs truncate max-w-[160px] px-1 text-base-content/75">
              {state.alt || 'No alt text'}
            </span>
            <div className="w-px h-4 mx-0.5 bg-base-300" />
            <button
              type="button"
              onClick={() => { setCaption(state.pos == null ? '' : editor.state.doc.nodeAt(state.pos)?.attrs.caption || ''); setIsEditing(true); }}
              title="Edit alt text"
              className="btn btn-ghost btn-xs h-6 min-h-6 px-1.5 text-ui-label"
            >
              ALT
            </button>
            <button
              type="button"
              onClick={handleOpen}
              title="Open image"
              aria-label="Open image"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-base-content/65"
            >
              <ExternalLink size={12} />
            </button>
            {download && <Button asChild variant="ghost" size="xs" className="h-auto min-h-6 whitespace-normal px-2 text-xs">
              <a href={download}>Download original image</a>
            </Button>}
            <button
              type="button"
              onClick={handleDelete}
              title="Delete image"
              aria-label="Delete image"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-error hover:bg-error/10"
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
};
