import { Plugin, PluginKey, NodeSelection } from '@tiptap/pm/state';
import type { Editor } from '@tiptap/react';

export interface ImagePopoverState {
  active: boolean;
  src: string;
  alt: string;
  rect: DOMRect | null;
  pos: number | null;
}

export const imagePopoverPluginKey = new PluginKey('imagePopover');
const IDLE: ImagePopoverState = { active: false, src: '', alt: '', rect: null, pos: null };

export function closeImagePopover(editor: Editor) {
  editor.view.dispatch(editor.state.tr.setMeta(imagePopoverPluginKey, { ...IDLE }));
}

export function createImagePopoverPlugin(onUpdate: (state: ImagePopoverState) => void) {
  return new Plugin({
    key: imagePopoverPluginKey,
    state: {
      init(): ImagePopoverState {
        return { ...IDLE };
      },
      apply(tr, value): ImagePopoverState {
        const meta = tr.getMeta(imagePopoverPluginKey);
        if (meta) return meta;
        if (!tr.selectionSet && !tr.docChanged) return value;

        const selection = tr.selection;
        if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
          const node = selection.node;
          return { active: true, src: node.attrs.src || '', alt: node.attrs.alt || '', rect: null, pos: selection.from };
        }

        return value.active ? { ...IDLE } : value;
      },
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let previous: ImagePopoverState | null = null;
      const emit = (next: ImagePopoverState) => {
        if (previous && previous.active === next.active && previous.src === next.src && previous.alt === next.alt && previous.pos === next.pos &&
          previous.rect?.left === next.rect?.left && previous.rect?.top === next.rect?.top && previous.rect?.width === next.rect?.width && previous.rect?.height === next.rect?.height) return;
        previous = next;
        onUpdate(next);
      };
      const updateFromSelection = () => {
        const { selection } = editorView.state;
        if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
          const node = selection.node;
          editorView.dispatch(editorView.state.tr.setMeta(imagePopoverPluginKey, {
            active: true, src: node.attrs.src || '', alt: node.attrs.alt || '', rect: null, pos: selection.from,
          }));
        }
      };
      const handleClick = () => { if (timer) clearTimeout(timer); timer = setTimeout(updateFromSelection, 10); };
      const handleTouch = (event: PointerEvent) => {
        if (event.pointerType !== 'touch' || !(event.target instanceof HTMLImageElement)) return;
        const pos = editorView.posAtDOM(event.target, 0, -1);
        if (editorView.state.doc.nodeAt(pos)?.type.name !== 'image') return;
        const selection = NodeSelection.create(editorView.state.doc, pos);
        editorView.dispatch(editorView.state.tr.setSelection(selection).setMeta('addToHistory', false));
      };
      editorView.dom.addEventListener('click', handleClick);
      editorView.dom.addEventListener('pointerup', handleTouch);

      return {
        update(view) {
          const { selection } = view.state;
          const state = imagePopoverPluginKey.getState(view.state) as ImagePopoverState;
          if (state.active && selection instanceof NodeSelection && selection.node.type.name === 'image') {
            const dom = view.nodeDOM(selection.from) as HTMLElement | null;
            const rect = dom ? dom.getBoundingClientRect() : null;
            emit({
              ...state,
              rect,
            });
          } else emit({ ...IDLE });
        },
        destroy() {
          if (timer) clearTimeout(timer);
          editorView.dom.removeEventListener('click', handleClick);
          editorView.dom.removeEventListener('pointerup', handleTouch);
        },
      };
    },
  });
}
