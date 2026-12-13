import React from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { NoteVideo } from '@memolab/ui/note-document';

function VideoView({ node, getPos, editor, deleteNode }: NodeViewProps) {
  return <NodeViewWrapper contentEditable={false} data-block-id={node.attrs.blockId} data-note-cell-id={node.attrs.blockId} className="note-video-editor">
    <NoteVideo {...node.attrs} src={node.attrs.src} />
    <div className="flex gap-3 text-xs mb-4">
      <button type="button" className="note-control" onClick={() => window.dispatchEvent(new CustomEvent('memolab:notes_insert_video', { detail: { pos: getPos(), ...node.attrs } }))}>Edit video</button>
      <button type="button" className="note-control" onClick={() => { deleteNode(); editor.commands.focus(); }}>Remove video</button>
    </div>
  </NodeViewWrapper>;
}

export const VideoNode = Node.create({
  name: 'video', group: 'block', atom: true, draggable: true,
  addAttributes() { return { src: { default: '' }, poster: { default: '' }, caption: { default: '' } }; },
  parseHTML() { return [{ tag: 'div[data-type="note-video"]' }]; },
  renderHTML({ HTMLAttributes }) { return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'note-video' })]; },
  addNodeView() { return ReactNodeViewRenderer(VideoView); },
});
