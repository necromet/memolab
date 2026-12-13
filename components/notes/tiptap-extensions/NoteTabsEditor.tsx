import { Extension } from '@tiptap/core';
import { Fragment, Slice, type Node, type Schema } from '@tiptap/pm/model';
import { Plugin, Selection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type NodeViewProps } from '@tiptap/react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Ellipsis, Pencil, Plus, Trash2, Ungroup } from 'lucide-react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { normalizeProseSpaces } from '@memolab/ui/note-document-data';
import { NOTE_TAB_REVEAL, NoteTabBar, noteTabDomIds } from '@memolab/ui/note-tabs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { NOTE_LAYOUT_PRESET_SLOTS, isNoteLayoutPreset } from '../../../lib/notes/noteLayouts';
import { NOTE_TAB_TITLE_MAX, noteTabTitle } from '../../../lib/notes/noteTabs';
import { NoteTabsNode, NoteTabPanelNode } from './NoteTabsSchema';
import { layoutSlotAt } from './noteLayoutCommands';
import { addNoteTab, groupsInNote, moveNoteTabContentOut, noteTabsKey, renameNoteTab, reorderNoteTab, revealEditorTab, tabAt, takeNoteTabOut, NOTE_REMOVE_TAB_REQUEST, type NoteRemoveTabRequest } from './noteTabCommands';

function TabGroupView({ editor, node }: NodeViewProps) {
  const groupId = node.attrs.blockId as string;
  const tabs: { id: string; title: string }[] = [];
  node.forEach(panel => tabs.push({ id: panel.attrs.blockId, title: panel.attrs.title }));
  const selected = useEditorState({ editor, selector: ({ editor }) => noteTabsKey.getState(editor.state)?.get(groupId) });
  const active = tabs.find(tab => tab.id === selected) ?? tabs[0];
  const index = tabs.indexOf(active);
  const panel = node.child(index);
  const empty = panel.childCount === 1 && panel.firstChild?.type.name === 'paragraph' && !panel.firstChild.content.size;
  const [renamingId, setRenamingId] = useState<string>();
  const [title, setTitle] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const afterMenu = useRef<(() => void) | undefined>(undefined);
  function closeMenuThen(event: Event, action: () => void) {
    event.preventDefault();
    afterMenu.current = action;
    setMenuOpen(false);
  }
  const prefix = `note-editor-${editor.instanceId}-${groupId}`;

  useLayoutEffect(() => {
    const group = root.current;
    if (!group) return;
    const reveal = (event: Event) => revealEditorTab(editor, (event as CustomEvent<string>).detail);
    group.addEventListener(NOTE_TAB_REVEAL, reveal);
    return () => group.removeEventListener(NOTE_TAB_REVEAL, reveal);
  }, [editor]);

  useLayoutEffect(() => {
    const group = root.current;
    if (group) setVisiblePanel(group, active?.id, prefix);
  }, [active?.id, node, prefix]);

  function handleResult(ok: boolean) {
    if (!ok) toast.error('The tab changed. Open its menu and try again.');
  }

  return <NodeViewWrapper ref={root} className="note-tabs" data-note-tabs="">
    <div contentEditable={false}>
      <NoteTabBar tabs={tabs} activeId={active?.id} prefix={prefix}
        onActivate={id => revealEditorTab(editor, id)} onEnterPanel={id => revealEditorTab(editor, id, true)}
        actions={<>
          <Button type="button" variant="ghost" size="icon" title="Add tab" aria-label="Add tab" onClick={() => handleResult(addNoteTab(editor, groupId))}><Plus /></Button>
          <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button ref={menuTrigger} type="button" variant="ghost" size="icon" title="Tab options" aria-label={`Options for ${active?.title ?? 'tab'}`}><Ellipsis /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => {
              const action = afterMenu.current;
              afterMenu.current = undefined;
              if (action) {
                event.preventDefault();
                action();
              } else if (!editor.isDestroyed && editor.view.hasFocus()) event.preventDefault();
            }}>
              <DropdownMenuItem onSelect={event => closeMenuThen(event, () => {
                setTitle(active.title);
                setRenamingId(active.id);
              })}><Pencil aria-hidden="true" />Rename tab…</DropdownMenuItem>
              <DropdownMenuItem disabled={index === 0} onSelect={() => handleResult(reorderNoteTab(editor, groupId, active.id, -1))}><ArrowLeft />Move tab left</DropdownMenuItem>
              <DropdownMenuItem disabled={index === tabs.length - 1} onSelect={() => handleResult(reorderNoteTab(editor, groupId, active.id, 1))}><ArrowRight />Move tab right</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={empty} onSelect={() => handleResult(moveNoteTabContentOut(editor, groupId, active.id))}><ArrowUpRight aria-hidden="true" />Move content out of tab</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleResult(takeNoteTabOut(editor, groupId))}><Ungroup aria-hidden="true" />Ungroup tabs</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={event => {
                if (empty || tabs.length === 1) handleResult(takeNoteTabOut(editor, groupId, active.id, false));
                else closeMenuThen(event, () => {
                  if (editor.isDestroyed) return;
                  editor.view.dom.dispatchEvent(new CustomEvent<NoteRemoveTabRequest>(NOTE_REMOVE_TAB_REQUEST, {
                    detail: { groupId, panelId: active.id, title: active.title, trigger: menuTrigger.current },
                  }));
                });
              }}><Trash2 aria-hidden="true" />Remove tab</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>}
      />
      {renamingId && <Dialog open onOpenChange={open => { if (!open) setRenamingId(undefined); }}>
        <DialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          if (!editor.isDestroyed) menuTrigger.current?.focus();
        }}>
          <form onSubmit={event => {
            event.preventDefault();
            if (renameNoteTab(editor, groupId, renamingId, title)) setRenamingId(undefined);
            else handleResult(false);
          }}>
            <DialogHeader>
              <DialogTitle>Rename tab</DialogTitle>
              <DialogDescription>Enter a label for this tab.</DialogDescription>
            </DialogHeader>
            <Input className="my-4" aria-label="Tab name" maxLength={NOTE_TAB_TITLE_MAX} value={title} onChange={event => setTitle(event.target.value)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenamingId(undefined)}>Cancel</Button>
              <Button type="submit" disabled={!noteTabTitle(title, '')}>Save name</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
    </div>
    <NodeViewContent className="note-tabs-panels" />
  </NodeViewWrapper>;
}

export const EditableNoteTabs = NoteTabsNode.extend({
  addNodeView: () => ReactNodeViewRenderer(TabGroupView),
});

export const EditableNoteTabPanel = NoteTabPanelNode.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'note-tab-panel';
      dom.setAttribute('data-note-tab-panel', '');
      dom.setAttribute('role', 'tabpanel');
      dom.dataset.blockId = node.attrs.blockId;
      return {
        dom,
        contentDOM: dom,
        update(next) {
          if (next.type !== node.type) return false;
          dom.dataset.blockId = next.attrs.blockId;
          return true;
        },
        ignoreMutation: mutation => mutation.type === 'attributes' && mutation.target === dom,
      };
    };
  },
});

function setVisiblePanel(group: HTMLElement, activeId: string | undefined, prefix: string) {
  const panels = group.querySelectorAll<HTMLElement>('[data-note-tab-panel]');
  for (const panel of panels) {
    const id = panel.dataset.blockId;
    if (!id) continue;
    const ids = noteTabDomIds(prefix, id);
    if (panel.id !== ids.panel) panel.id = ids.panel;
    if (panel.getAttribute('aria-labelledby') !== ids.tab) panel.setAttribute('aria-labelledby', ids.tab);
    const hidden = activeId ? id !== activeId : panel !== panels[0];
    if (panel.hidden !== hidden) panel.hidden = hidden;
    if (panel.inert !== hidden) panel.inert = hidden;
  }
}

function updateTabVisibility(view: EditorView, prefix: string) {
  const active = noteTabsKey.getState(view.state);
  for (const group of groupsInNote(view.state.doc)) {
    const dom = view.nodeDOM(group.pos);
    const groupId = group.node.attrs.blockId;
    if (dom instanceof HTMLElement) setVisiblePanel(dom, active?.get(groupId), `${prefix}-${groupId}`);
  }
}

function copiedBlocks(fragment: Fragment, schema?: Schema, inCodeBlock = false): Fragment {
  const content: Node[] = [];
  fragment.forEach(node => {
    const isCodeBlock = inCodeBlock || node.type.name === 'codeBlock';
    const hasCodeMark = node.marks.some(mark => mark.type.name === 'code');
    if (node.isText) {
      if (!isCodeBlock && !hasCodeMark && schema && node.text?.includes('\u00A0')) {
        content.push(schema.text(normalizeProseSpaces(node.text), node.marks));
      } else {
        content.push(node);
      }
      return;
    }
    const attrs = 'blockId' in node.attrs ? { ...node.attrs, blockId: `block_${crypto.randomUUID()}` } : node.attrs;
    content.push(node.type.create(attrs, copiedBlocks(node.content, schema, isCodeBlock), node.marks));
  });
  return Fragment.fromArray(content);
}

function isValidPastedLayout(node: Node): boolean {
  const preset = node.attrs?.preset;
  if (!isNoteLayoutPreset(preset) || node.childCount !== NOTE_LAYOUT_PRESET_SLOTS[preset]) return false;
  let valid = true;
  node.forEach(slot => {
    if (slot.type.name !== 'noteLayoutSlot' || slot.childCount === 0) valid = false;
  });
  return valid;
}

function flattenPastedContainers(
  fragment: Fragment,
  options: { allowTabs: boolean; allowLayout: boolean },
  openStart = 0,
  openEnd = 0,
): { fragment: Fragment; openStart: number; openEnd: number } {
  const blocks: Node[] = [];
  let nextOpenStart = openStart;
  let nextOpenEnd = openEnd;

  fragment.forEach((node, _offset, index) => {
    const isFirst = index === 0;
    const isLast = index === fragment.childCount - 1;
    if (node.type.name === 'noteTabs' && !options.allowTabs) {
      if (isFirst) nextOpenStart = Math.max(0, nextOpenStart - 2);
      if (isLast) nextOpenEnd = Math.max(0, nextOpenEnd - 2);
      node.forEach(panel => {
        const inner = flattenPastedContainers(panel.content, options);
        inner.fragment.forEach(child => blocks.push(child));
      });
      return;
    }
    if (node.type.name === 'noteLayout' && (!options.allowLayout || !isValidPastedLayout(node))) {
      if (isFirst) nextOpenStart = Math.max(0, nextOpenStart - 2);
      if (isLast) nextOpenEnd = Math.max(0, nextOpenEnd - 2);
      node.forEach(slot => {
        const inner = flattenPastedContainers(slot.content, options);
        inner.fragment.forEach(child => blocks.push(child));
      });
      return;
    }
    blocks.push(node);
  });

  return { fragment: Fragment.fromArray(blocks), openStart: nextOpenStart, openEnd: nextOpenEnd };
}

export function flattenPastedSlice(slice: Slice, allowTabs: boolean, allowLayout: boolean) {
  const next = flattenPastedContainers(slice.content, { allowTabs, allowLayout }, slice.openStart, slice.openEnd);
  return new Slice(next.fragment, next.openStart, next.openEnd);
}

export const NoteTabBehavior = Extension.create({
  name: 'noteTabBehavior',
  addProseMirrorPlugins() {
    const prefix = `note-editor-${this.editor.instanceId}`;
    return [new Plugin({
      key: noteTabsKey,
      state: {
        init: (_config, { doc }) => new Map(groupsInNote(doc).map(group => [group.node.attrs.blockId, group.panels[0].node.attrs.blockId])),
        apply(tr, previous) {
          const activation = tr.getMeta(noteTabsKey) as { groupId: string; id: string } | undefined;
          if (!tr.docChanged && !tr.selectionSet && !activation) return previous;
          const selection = tabAt(tr.selection.$head);
          const next = new Map(groupsInNote(tr.doc).map(group => {
            const groupId = group.node.attrs.blockId;
            const id = activation?.groupId === groupId ? activation.id
              : selection?.groupId === groupId ? selection.node.attrs.blockId : previous.get(groupId);
            const active = group.panels.some(({ node }) => node.attrs.blockId === id) ? id : group.panels[0].node.attrs.blockId;
            return [groupId, active];
          }));
          return next.size === previous.size && [...next].every(([group, panel]) => previous.get(group) === panel) ? previous : next;
        },
      },
      view(view) {
        updateTabVisibility(view, prefix);
        return {
          update(view, previous) {
            if (view.state.doc !== previous.doc || noteTabsKey.getState(view.state) !== noteTabsKey.getState(previous)) {
              updateTabVisibility(view, prefix);
            }
          },
        };
      },
      props: {
        transformPasted(slice, view) {
          return view.dragging
            ? slice
            : new Slice(copiedBlocks(slice.content, view.state.schema), slice.openStart, slice.openEnd);
        },
        handlePaste(view, _event, slice) {
          const $from = view.state.selection.$from;
          const tab = tabAt($from);
          const inSlot = Boolean(layoutSlotAt($from));
          const directInDoc = !tab && !inSlot && $from.depth <= 1;
          const directInPanel = Boolean(tab && !inSlot && $from.depth <= tab.depth + 1);
          const allowTabs = directInDoc;
          const allowLayout = directInDoc || directInPanel;
          const flattened = flattenPastedSlice(slice, allowTabs, allowLayout);
          if (flattened.content.eq(slice.content)) return false;
          view.dispatch(view.state.tr.replaceSelection(flattened).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
          return true;
        },
        handleKeyDown(view, event) {
          const { selection, doc } = view.state;
          const panel = tabAt(selection.$head);
          if (!panel || !selection.empty || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
          const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
          if (!backward && event.key !== 'ArrowRight' && event.key !== 'ArrowDown') return false;
          const group = groupsInNote(doc).find(group => group.node.attrs.blockId === panel.groupId);
          if (!group || group.panels.length === 1) return false;
          const panelBoundary = backward ? panel.pos + 1 : panel.pos + panel.node.nodeSize - 1;
          const direction = backward ? -1 : 1;
          const edge = Selection.findFrom(doc.resolve(panelBoundary), -direction);
          if (edge?.head !== selection.head) return false;
          const outside = backward ? group.pos : group.pos + group.node.nodeSize;
          const next = Selection.findFrom(doc.resolve(outside), direction);
          if (next) view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
          return true;
        },
      },
    })];
  },
});
