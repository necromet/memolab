import React, { useId, useLayoutEffect, useRef } from 'react';
import { NodeViewContent, NodeViewWrapper, useEditorState, type NodeViewProps } from '@tiptap/react';
import { ChevronRight } from 'lucide-react';
import { NOTE_TOGGLE_FALLBACK, isNoteToggleTitle, noteToggleParts } from '@memolab/ui/note-document-data';
import { NoteInlineContent } from '@memolab/ui/note-document';
import { NOTE_TOGGLE_REVEAL } from '@memolab/ui/note-tabs';
import { Button } from '@/components/ui/button';
import { addToggleTitle, noteToggleViewKey, setToggleExpanded } from './noteToggleCommands';
import { ToggleCardMenu } from './ToggleCardMenu';

export function ToggleNodeView({ editor, node, getPos }: NodeViewProps) {
  const id = node.attrs.blockId;
  const override = useEditorState({ editor, selector: ({ editor }) => noteToggleViewKey.getState(editor.state)?.get(id) });
  const expanded = override ?? node.attrs.open !== false;
  const title = isNoteToggleTitle(node.firstChild?.type.name) ? node.firstChild!.toJSON() : undefined;
  const { label } = noteToggleParts({ content: title ? [title] : [] });
  const titleLabel = label || NOTE_TOGGLE_FALLBACK;
  const headingLevel = title?.type === 'heading' ? title.attrs?.level : undefined;
  const regionId = useId();
  const root = useRef<HTMLDivElement>(null);
  const disclosure = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const card = root.current;
    if (!card) return;
    const reveal = (event: Event) => {
      if (event.target !== card) return;
      const pos = getPos();
      if (typeof pos === 'number') setToggleExpanded(editor, pos, true);
    };
    card.addEventListener(NOTE_TOGGLE_REVEAL, reveal);
    return () => card.removeEventListener(NOTE_TOGGLE_REVEAL, reveal);
  }, [editor, getPos]);

  function rename() {
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const currentTitle = editor.state.doc.nodeAt(pos)?.firstChild;
    if (!expanded) setToggleExpanded(editor, pos, true);
    if (!currentTitle || !isNoteToggleTitle(currentTitle.type.name)) {
      addToggleTitle(editor, pos);
      return;
    }
    const from = pos + 2;
    editor.chain().setMeta('addToHistory', false).setMeta('skipTrailingNode', true)
      .setTextSelection({ from, to: from + currentTitle.content.size }).focus().run();
  }

  return (
    <NodeViewWrapper ref={root} className="note-card note-card-editor" data-type="toggle" data-block-id={id}
      data-expanded={expanded} data-has-title={Boolean(title)} data-empty-title={!label}>
      <Button ref={disclosure} type="button" variant="ghost" className="note-card-disclosure"
        contentEditable={false} aria-expanded={expanded} aria-controls={regionId}
        aria-label={titleLabel}
        onClick={() => {
          disclosure.current?.focus({ preventScroll: true });
          const pos = getPos();
          if (typeof pos === 'number') setToggleExpanded(editor, pos, !expanded, true);
        }}>
        {!expanded && <span className="note-card-label" data-heading-level={headingLevel}>
          {label ? <NoteInlineContent content={title?.content} interactive={false} /> : titleLabel}
        </span>}
        <ChevronRight className="note-card-chevron" size={16} aria-hidden="true" />
      </Button>
      <ToggleCardMenu editor={editor} id={id} title={titleLabel} defaultOpen={node.attrs.open !== false} onRename={rename} />
      {expanded && !title && (
        <Button type="button" variant="ghost" contentEditable={false} className="note-card-legacy-title"
          aria-label="Add card title" onClick={() => {
            const pos = getPos();
            if (typeof pos === 'number') addToggleTitle(editor, pos);
          }}>{NOTE_TOGGLE_FALLBACK}</Button>
      )}
      <NodeViewContent id={regionId} className="note-card-editable" hidden={!expanded} inert={!expanded} />
    </NodeViewWrapper>
  );
}
