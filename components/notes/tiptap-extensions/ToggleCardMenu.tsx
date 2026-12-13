import { useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { ArrowDown, ArrowUp, ArrowUpRight, Ellipsis, Pencil, Ungroup } from 'lucide-react';
import { isNoteToggleTitle } from '@memolab/ui/note-document-data';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem,
  DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  containerTargetsInNote, moveNoteBlocksOrLayout, resolveBlockSpan, type NoteFlowContainer,
} from './noteLayoutCommands';
import { setToggleDefault, ungroupToggle } from './noteToggleCommands';

export function ToggleCardMenu({ editor, id, title, defaultOpen, onRename }: {
  editor: Editor;
  id: string;
  title: string;
  defaultOpen: boolean;
  onRename: () => void;
}) {
  const [open, setOpen] = useState(false);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const { doc } = editor.state;
  const span = open ? resolveBlockSpan(doc, [id]) : undefined;
  const container = span?.sourceContainer;
  const firstIndex = container?.kind === 'toggle' && isNoteToggleTitle(container.node.firstChild?.type.name) ? 1 : 0;
  const destinations = span ? containerTargetsInNote(doc, 'blocks', container).filter(target => !target.current) : [];

  function closeThen(event: Event, action: () => void) {
    event.preventDefault();
    afterClose.current = action;
    setOpen(false);
  }

  function move(kind: NoteFlowContainer['kind'], containerId: string, index: number) {
    moveNoteBlocksOrLayout(editor, {
      blockIds: [id], destKind: kind, destContainerId: containerId, destChildIndex: index,
      focusMovedContent: true,
      restoreFocusSelector: `[data-block-id="${CSS.escape(id)}"] > .note-card-menu-trigger`,
    });
  }

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" contentEditable={false}
          className="note-card-menu-trigger" title="Card options" aria-label={`Card options for ${title}`}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={event => {
        const action = afterClose.current;
        afterClose.current = undefined;
        if (!action || editor.isDestroyed) return;
        event.preventDefault();
        action();
      }}>
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={event => closeThen(event, onRename)}>
            <Pencil aria-hidden="true" />Rename card
          </DropdownMenuItem>
          <DropdownMenuCheckboxItem checked={defaultOpen} onCheckedChange={() => setToggleDefault(editor, id)}>
            Open by default
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        {span && container && <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={span.startIndex <= firstIndex}
              onSelect={event => closeThen(event, () => move(container.kind, container.id, span.startIndex - 1))}>
              <ArrowUp aria-hidden="true" />Move earlier
            </DropdownMenuItem>
            <DropdownMenuItem disabled={span.endIndex >= container.node.childCount - 1}
              onSelect={event => closeThen(event, () => move(container.kind, container.id, span.endIndex + 2))}>
              <ArrowDown aria-hidden="true" />Move later
            </DropdownMenuItem>
            {destinations.length > 0 && <DropdownMenuSub>
              <DropdownMenuSubTrigger><ArrowUpRight aria-hidden="true" />Move to…</DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent>
                  <DropdownMenuGroup>
                    {destinations.map(target => (
                      <DropdownMenuItem key={target.id} onSelect={event => closeThen(event, () => move(target.containerKind, target.containerId, target.childIndex))}>
                        {target.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>}
          </DropdownMenuGroup>
        </>}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={event => closeThen(event, () => ungroupToggle(editor, id))}><Ungroup aria-hidden="true" />Ungroup card</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
