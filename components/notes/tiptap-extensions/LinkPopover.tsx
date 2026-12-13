import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAnchoredOverlay } from '../useAnchoredOverlay';
import { LinkDestinationIcon } from '@memolab/ui/identity-icons';
import { ExternalLink, Pencil, Unlink, X, FileText, ArrowUpRight, Link2, Check } from 'lucide-react';
import type { Editor } from '@tiptap/react';
import { closeLinkPopover } from './LinkPopoverPlugin';

interface LinkPopoverProps {
  editor: Editor;
  href: string;
  rect: DOMRect | null;
  isNoteLink?: boolean;
  noteId?: string | null;
  noteTitle?: string;
  onClose: () => void;
  onNavigateNote?: (noteId: string) => void;
  onEditLink?: () => void;
}

export const LinkPopover: React.FC<LinkPopoverProps> = ({
  editor,
  href,
  rect,
  isNoteLink = false,
  noteId = null,
  noteTitle,
  onClose,
  onNavigateNote,
  onEditLink,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editUrl, setEditUrl] = useState(href);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const anchors = Array.from(editor.view.dom.querySelectorAll('a')).filter(link => link.getAttribute('href') === href);
  const anchor = anchors.sort((left, right) => Math.abs(left.getBoundingClientRect().top - (rect?.top ?? 0)) - Math.abs(right.getBoundingClientRect().top - (rect?.top ?? 0)))[0];
  const popoverStyle = useAnchoredOverlay(popoverRef, rect, 'bottom', anchor);

  useEffect(() => {
    setEditUrl(href);
    setIsEditing(false);
  }, [href]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        closeLinkPopover(editor);
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeLinkPopover(editor); onClose(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [editor, onClose]);

  if (!rect) return null;



  const handleSave = () => {
    if (editUrl) {
      const normalized = /^(https?:\/\/|mailto:|tel:|\/)/i.test(editUrl.trim())
        ? editUrl.trim()
        : `https://${editUrl.trim()}`;
      editor.chain().focus().extendMarkRange('link').unsetNoteLink().run();
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    } else {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    }
    closeLinkPopover(editor);
    onClose();
  };

  const handleUnlink = () => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    editor.chain().focus().extendMarkRange('noteLink').unsetNoteLink().run();
    closeLinkPopover(editor);
    onClose();
  };

  const handleOpen = () => {
    if (isNoteLink && noteId && onNavigateNote) {
      onNavigateNote(noteId);
      closeLinkPopover(editor);
      onClose();
      return;
    }
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  const displayLabel = isNoteLink
    ? noteTitle || href.replace('/notes/', '') || 'Untitled'
    : href;

  return createPortal(
    <div ref={popoverRef} style={popoverStyle} role="dialog" aria-label="Link options">
      <div
        className="tiptap-popover flex items-center gap-1.5"
        style={{ minWidth: isEditing ? 'min(280px, calc(100vw - 24px))' : 'auto', maxWidth: '100%', flexWrap: 'wrap' }}
      >
        {isEditing ? (
          <>
            <input
              ref={inputRef}
              type="text"
              value={editUrl}
              onChange={(e) => setEditUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
                if (e.key === 'Escape') { setIsEditing(false); setEditUrl(href); }
              }}
              className="input input-xs flex-1 min-w-[140px] bg-base-200 text-xs"
              placeholder="https://..."
            />
            <button
              type="button"
              onClick={handleSave}
              title="Save link"
              aria-label="Save link"
              className="btn btn-primary btn-square btn-xs h-7 min-h-7 w-7"
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              onClick={() => { setIsEditing(false); setEditUrl(href); }}
              aria-label="Cancel editing link"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-base-content/70"
            >
              <X size={12} />
            </button>
          </>
        ) : (
          <>
            <span
              className="flex items-center gap-1.5 text-xs px-1.5 py-1 rounded-field min-w-0 text-primary"
              style={{ maxWidth: 220 }}
            >
              {isNoteLink ? <FileText size={12} className="shrink-0" /> : <Link2 size={12} className="shrink-0" />}
              {!isNoteLink && <LinkDestinationIcon href={href} size={14} />}
              <span className="truncate">{displayLabel}</span>
            </span>
            <div className="w-px h-4 mx-0.5 bg-base-300" />
            <button
              type="button"
              onClick={handleOpen}
              title={isNoteLink ? 'Open page (or Cmd/Ctrl+click the link)' : 'Open link'}
              className="btn btn-soft btn-primary btn-xs h-6 min-h-6 px-2 gap-1 text-ui-label"
            >
              {isNoteLink ? <ArrowUpRight size={12} /> : <ExternalLink size={12} />}
              {isNoteLink ? 'Open page' : 'Open'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (onEditLink) {
                  closeLinkPopover(editor);
                  onClose();
                  onEditLink();
                  return;
                }
                setIsEditing(true);
              }}
              title="Edit link"
              aria-label="Edit link"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-base-content/65"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              onClick={handleUnlink}
              title="Remove link"
              aria-label="Remove link"
              className="btn btn-ghost btn-square btn-xs h-6 min-h-6 w-6 text-base-content/65 hover:text-error hover:bg-error/10"
            >
              <Unlink size={12} />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
};
