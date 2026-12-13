import type { Editor } from '@tiptap/core';
import { useSyncExternalStore } from 'react';
import { layoutsInNote, reorderNoteLayoutSlot } from './noteLayoutCommands';

type NoteDragSource = { layoutId: string; slotId: string; label: string };

interface NoteDragMarker {
  left: number;
  top: number;
  width: number;
  height: number;
  orientation: 'horizontal' | 'vertical';
}

interface NotePointerDragSnapshot {
  active: boolean;
  label: string;
  pointerX: number;
  pointerY: number;
  marker: NoteDragMarker | null;
}

const IDLE_SNAPSHOT: NotePointerDragSnapshot = {
  active: false,
  label: '',
  pointerX: 0,
  pointerY: 0,
  marker: null,
};

let snapshot: NotePointerDragSnapshot = IDLE_SNAPSHOT;
const listeners = new Set<() => void>();

function emit(next: NotePointerDragSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribeNotePointerDrag(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getNotePointerDragSnapshot() {
  return snapshot;
}

export function useNotePointerDrag() {
  return useSyncExternalStore(
    subscribeNotePointerDrag,
    getNotePointerDragSnapshot,
    getNotePointerDragSnapshot,
  );
}

function suppressNextClick() {
  if (typeof window === 'undefined') return;
  const blockClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', blockClick, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', blockClick, { capture: true }), 0);
}

function pointDistanceSquared(rect: DOMRect, x: number, y: number): number {
  const nearestX = Math.max(rect.left, Math.min(x, rect.right));
  const nearestY = Math.max(rect.top, Math.min(y, rect.bottom));
  return (x - nearestX) ** 2 + (y - nearestY) ** 2;
}

function isPointerInBento(editor: Editor, layoutId: string, x: number, y: number): boolean {
  const layout = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-note-layout-id][data-layout-preset="bento"]');
  return layout?.dataset.noteLayoutId === layoutId && editor.view.dom.contains(layout);
}

function resolveDropTarget(
  editor: Editor,
  source: NoteDragSource,
  clientX: number,
  clientY: number,
): { sourceSlotIndex: number; targetSlotIndex: number; marker: NoteDragMarker } | null {
  if (editor.isDestroyed) return null;
  if (!isPointerInBento(editor, source.layoutId, clientX, clientY)) return null;

  const { doc } = editor.state;
  const layout = layoutsInNote(doc).find(item => item.preset === 'bento' && item.node.attrs.blockId === source.layoutId);
  if (!layout) return null;

  // The nearest tile also makes the gaps inside the Bento grid valid targets.
  let nearestSlot: { index: number; rect: DOMRect } | undefined;
  let nearestDistance = Infinity;
  for (const slot of layout.slots) {
    const dom = editor.view.nodeDOM(slot.pos);
    if (!(dom instanceof HTMLElement) || !slot.node.attrs.blockId) continue;
    const rect = dom.getBoundingClientRect();
    const distance = pointDistanceSquared(rect, clientX, clientY);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestSlot = { index: slot.index, rect };
    }
  }
  if (!nearestSlot) return null;

  const sourceSlot = layout.slots.find(slot => slot.node.attrs.blockId === source.slotId);
  if (!sourceSlot || sourceSlot.index === nearestSlot.index) return null;
  const sourceDom = editor.view.nodeDOM(sourceSlot.pos);
  if (!(sourceDom instanceof HTMLElement)) return null;

  const movingEarlier = nearestSlot.index < sourceSlot.index;
  const { rect } = nearestSlot;
  const sourceRect = sourceDom.getBoundingClientRect();
  const isStacked = sourceRect.left < rect.right && rect.left < sourceRect.right;
  return {
    sourceSlotIndex: sourceSlot.index,
    targetSlotIndex: nearestSlot.index,
    marker: isStacked
      ? { left: rect.left, top: movingEarlier ? rect.top - 2 : rect.bottom + 1, width: rect.width, height: 3, orientation: 'horizontal' }
      : { left: movingEarlier ? rect.left - 3 : rect.right + 1, top: rect.top, width: 3, height: rect.height, orientation: 'vertical' },
  };
}

export function startNotePointerDrag(
  event: React.PointerEvent<HTMLElement>,
  editor: Editor,
  source: NoteDragSource,
) {
  if (!event.isPrimary || event.button !== 0) return;
  if (editor.isDestroyed || typeof window === 'undefined') return;

  const startX = event.clientX;
  const startY = event.clientY;
  const pointerId = event.pointerId;
  let moved = false;
  let lastX = startX;
  let lastY = startY;
  let rafId = 0;

  const scrollEl = editor.view.dom.closest<HTMLElement>('.note-workspace-scroll');

  const updateMarker = () => {
    const resolved = resolveDropTarget(editor, source, lastX, lastY);
    emit({
      active: true,
      label: source.label,
      pointerX: lastX,
      pointerY: lastY,
      marker: resolved?.marker ?? null,
    });
  };

  const scrollDelta = () => {
    if (!scrollEl || editor.isDestroyed || !isPointerInBento(editor, source.layoutId, lastX, lastY)) return 0;
    const rect = scrollEl.getBoundingClientRect();
    const edge = 56;
    if (lastY < rect.top + edge) return -Math.max(4, Math.round((rect.top + edge - lastY) / 3));
    if (lastY > rect.bottom - edge) return Math.max(4, Math.round((lastY - (rect.bottom - edge)) / 3));
    return 0;
  };

  const tickAutoScroll = () => {
    rafId = 0;
    const delta = scrollDelta();
    if (!moved || !scrollEl || !delta) return;
    const previous = scrollEl.scrollTop;
    scrollEl.scrollBy(0, delta);
    if (scrollEl.scrollTop === previous) return;
    updateMarker();
    rafId = window.requestAnimationFrame(tickAutoScroll);
  };

  const cleanup = () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', handleUp);
    window.removeEventListener('pointercancel', handleCancel);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('blur', handleCancel);
    if (moved) {
      document.body.classList.remove('note-pointer-dragging');
    }
    emit(IDLE_SNAPSHOT);
  };

  const handleMove = (moveEvent: PointerEvent) => {
    if (moveEvent.pointerId !== pointerId) return;
    lastX = moveEvent.clientX;
    lastY = moveEvent.clientY;
    if (!moved) {
      if (Math.hypot(lastX - startX, lastY - startY) < 4) return;
      moved = true;
      document.body.classList.add('note-pointer-dragging');
      window.getSelection()?.removeAllRanges();
    }
    moveEvent.preventDefault();
    updateMarker();
    if (!rafId && scrollDelta()) rafId = window.requestAnimationFrame(tickAutoScroll);
  };

  const handleUp = (upEvent: PointerEvent) => {
    if (upEvent.pointerId !== pointerId) return;
    const finalTarget = moved ? resolveDropTarget(editor, source, upEvent.clientX, upEvent.clientY) : null;
    const wasMoved = moved;
    cleanup();
    if (!wasMoved) return;
    suppressNextClick();
    if (!finalTarget) return;

    reorderNoteLayoutSlot(editor, source.layoutId, finalTarget.sourceSlotIndex, finalTarget.targetSlotIndex);
  };

  const handleCancel = () => {
    const wasMoved = moved;
    cleanup();
    if (wasMoved) suppressNextClick();
  };

  const handleKeyDown = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key === 'Escape') {
      keyEvent.preventDefault();
      handleCancel();
    }
  };

  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', handleUp);
  window.addEventListener('pointercancel', handleCancel);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('blur', handleCancel);
}
