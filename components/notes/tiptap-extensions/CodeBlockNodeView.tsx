import React, { useState } from 'react';
import { NodeViewWrapper, NodeViewContent, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { NoteCodeToolbar } from '@memolab/ui/note-code';
import { noteLowlight } from '@memolab/ui/note-code-data';

function CodeBlockNodeView({ node, updateAttributes }: NodeViewProps) {
  const [wrap, setWrap] = useState(false);
  return <NodeViewWrapper className="note-code-frame" data-code-wrap={wrap} data-block-id={node.attrs.blockId || undefined}>
    <NoteCodeToolbar code={node.textContent} language={node.attrs.language} wrap={wrap} onWrapChange={setWrap} onLanguageChange={language => updateAttributes({ language: language === 'auto' ? null : language })} />
    <pre className="note-code-body"><NodeViewContent as={'code' as any} className={`language-${node.attrs.language || 'auto'}`} style={{ whiteSpace: wrap ? 'pre-wrap' : 'pre' }} /></pre>
  </NodeViewWrapper>;
}

export const NoteCodeBlockExtension = CodeBlockLowlight.extend({
  addNodeView() { return ReactNodeViewRenderer(CodeBlockNodeView); },
}).configure({ lowlight: noteLowlight, enableTabIndentation: true, tabSize: 2 });
