import React from 'react';
import { NodeViewWrapper, NodeViewContent } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import { NoteIconPicker } from '../NoteIconPicker';
import { DEFAULT_CALLOUT_ICON, resolveNoteIconName } from '../noteIcons';

export const CalloutNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes }) => {
  const iconName = resolveNoteIconName(node.attrs.icon || node.attrs.emoji || DEFAULT_CALLOUT_ICON);

  return (
    <NodeViewWrapper
      data-type="callout"
      className="alert alert-soft flex items-start gap-3 p-4 rounded-box my-2 border border-primary/20 border-l-4 border-l-primary text-base-content"
    >
      <div contentEditable={false} className="flex-shrink-0">
        <NoteIconPicker value={iconName} size={18} title="Change callout icon" onChange={icon => updateAttributes({ icon, emoji: icon })} />
      </div>
      <NodeViewContent className="flex-1 min-h-[1.5em] outline-none" />
    </NodeViewWrapper>
  );
};
