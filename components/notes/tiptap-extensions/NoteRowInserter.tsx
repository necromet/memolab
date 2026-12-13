import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { NodeSelection } from '@tiptap/pm/state';
import { Plus } from 'lucide-react';
import {
  collectInsertableSeams,
  insertRowAt,
  isStructuredBlockNode,
  type NoteRowSeam,
} from './noteRowCommands';

interface MeasuredSeam {
  seam: NoteRowSeam;
  orientation: 'horizontal' | 'vertical';
  /** Coordinates relative to the editor wrapper container. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Viewport anchor coordinates for pointer distance checks. */
  viewportX: number;
  viewportY: number;
  viewportLeft: number;
  viewportRight: number;
  viewportTop: number;
  viewportBottom: number;
}

interface ActiveSeamState {
  measured: MeasuredSeam;
  source: 'hover' | 'keyboard' | 'touch';
}

const HORIZONTAL_HIT_BAND = 22;
const EDGE_OUTSIDE_HIT_BAND = 26;
const EDGE_INSIDE_HIT_BAND = 12;
const VERTICAL_HIT_BAND = 24;

function resolveBlockElement(
  editor: Editor,
  pos: number | undefined,
  blockId: string | undefined,
): HTMLElement | null {
  if (typeof pos === 'number') {
    try {
      const dom = editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) return dom;
      if (dom?.parentElement) return dom.parentElement;
    } catch {
      // Position can be momentarily stale during teardown; fall back to blockId lookup.
    }
  }
  if (blockId) {
    return editor.view.dom.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
  }
  return null;
}

function measureVisibleSeams(
  editor: Editor,
  host: HTMLElement,
): MeasuredSeam[] {
  const hostRect = host.getBoundingClientRect();
  if (hostRect.width <= 0) return [];

  const seams = collectInsertableSeams(editor.state);
  const measured: MeasuredSeam[] = [];

  for (const seam of seams) {
    const prevEl = seam.prevBlockPos !== undefined
      ? resolveBlockElement(editor, seam.prevBlockPos, seam.prevBlockId)
      : null;
    const nextEl = seam.nextBlockPos !== undefined
      ? resolveBlockElement(editor, seam.nextBlockPos, seam.nextBlockId)
      : null;

    const prevRect = prevEl ? prevEl.getBoundingClientRect() : null;
    const nextRect = nextEl ? nextEl.getBoundingClientRect() : null;
    const prevVisible = Boolean(prevRect && prevRect.width > 0 && prevRect.height > 0);
    const nextVisible = Boolean(nextRect && nextRect.width > 0 && nextRect.height > 0);

    if (seam.kind === 'between') {
      if (!prevVisible || !nextVisible || !prevRect || !nextRect) continue;

      const minHeight = Math.min(prevRect.height, nextRect.height);
      const isSideBySide =
        nextRect.left >= prevRect.right - 4 &&
        Math.abs(prevRect.top - nextRect.top) < minHeight * 0.65;

      if (isSideBySide) {
        const vx = (prevRect.right + nextRect.left) / 2;
        const vTop = Math.min(prevRect.top, nextRect.top);
        const vBottom = Math.max(prevRect.bottom, nextRect.bottom);
        const height = Math.max(40, vBottom - vTop);
        measured.push({
          seam,
          orientation: 'vertical',
          left: Math.max(0, Math.min(hostRect.width - 28, vx - hostRect.left - 14)),
          top: vTop - hostRect.top,
          width: 28,
          height,
          viewportX: vx,
          viewportY: (vTop + vBottom) / 2,
          viewportLeft: vx - VERTICAL_HIT_BAND,
          viewportRight: vx + VERTICAL_HIT_BAND,
          viewportTop: vTop,
          viewportBottom: vBottom,
        });
      } else {
        const vy = (prevRect.bottom + nextRect.top) / 2;
        const vLeft = Math.max(hostRect.left, Math.min(prevRect.left, nextRect.left));
        const vRight = Math.min(hostRect.right, Math.max(prevRect.right, nextRect.right));
        const width = Math.max(120, vRight - vLeft);
        measured.push({
          seam,
          orientation: 'horizontal',
          left: vLeft - hostRect.left,
          top: vy - hostRect.top - 14,
          width: Math.min(width, hostRect.width - Math.max(0, vLeft - hostRect.left)),
          height: 28,
          viewportX: (vLeft + vRight) / 2,
          viewportY: vy,
          viewportLeft: vLeft - 12,
          viewportRight: vRight + 12,
          viewportTop: vy - HORIZONTAL_HIT_BAND,
          viewportBottom: vy + HORIZONTAL_HIT_BAND,
        });
      }
      continue;
    }

    if (seam.kind === 'before-first') {
      if (!nextVisible || !nextRect) continue;
      const vy = nextRect.top - 6;
      const vLeft = Math.max(hostRect.left, nextRect.left);
      const vRight = Math.min(hostRect.right, nextRect.right);
      const width = Math.max(120, vRight - vLeft);
      measured.push({
        seam,
        orientation: 'horizontal',
        left: vLeft - hostRect.left,
        top: vy - hostRect.top - 14,
        width: Math.min(width, hostRect.width - Math.max(0, vLeft - hostRect.left)),
        height: 28,
        viewportX: (vLeft + vRight) / 2,
        viewportY: vy,
        viewportLeft: vLeft - 12,
        viewportRight: vRight + 12,
        viewportTop: vy - EDGE_OUTSIDE_HIT_BAND,
        viewportBottom: vy + EDGE_INSIDE_HIT_BAND,
      });
      continue;
    }

    if (seam.kind === 'after-last') {
      if (!prevVisible || !prevRect) continue;
      const vy = prevRect.bottom + 8;
      const vLeft = Math.max(hostRect.left, prevRect.left);
      const vRight = Math.min(hostRect.right, prevRect.right);
      const width = Math.max(120, vRight - vLeft);
      measured.push({
        seam,
        orientation: 'horizontal',
        left: vLeft - hostRect.left,
        top: vy - hostRect.top - 14,
        width: Math.min(width, hostRect.width - Math.max(0, vLeft - hostRect.left)),
        height: 28,
        viewportX: (vLeft + vRight) / 2,
        viewportY: vy,
        viewportLeft: vLeft - 12,
        viewportRight: vRight + 12,
        viewportTop: vy - EDGE_INSIDE_HIT_BAND,
        viewportBottom: vy + EDGE_OUTSIDE_HIT_BAND,
      });
    }
  }

  return measured;
}

function findClosestSeamForPoint(
  seams: MeasuredSeam[],
  clientX: number,
  clientY: number,
): MeasuredSeam | null {
  let best: MeasuredSeam | null = null;
  let bestScore = Infinity;

  for (const item of seams) {
    if (
      clientX < item.viewportLeft ||
      clientX > item.viewportRight ||
      clientY < item.viewportTop ||
      clientY > item.viewportBottom
    ) {
      continue;
    }

    const distance = item.orientation === 'horizontal'
      ? Math.abs(clientY - item.viewportY)
      : Math.abs(clientX - item.viewportX);

    // Slight tie-breaker favoring "between" seams over outer edges when containers nest.
    const kindBonus = item.seam.kind === 'between' ? 0 : 3;
    const score = distance + kindBonus;
    if (score < bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best;
}

function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export function NoteRowInserter({
  editor,
  containerRef,
  focusedBlockId,
  disabled = false,
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
  focusedBlockId?: string;
  disabled?: boolean;
}) {
  const [active, setActive] = useState<ActiveSeamState | null>(null);
  const hoveringControlRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const syncSelectionSeam = useCallback(() => {
    if (disabled || editor.isDestroyed || !editor.isEditable) {
      setActive(null);
      return;
    }
    const host = containerRef.current;
    if (!host) return;
    const { selection } = editor.state;

    if (selection instanceof GapCursor) {
      const seams = measureVisibleSeams(editor, host);
      const match = seams.find(item => item.seam.pos === selection.head);
      if (match) {
        setActive({ measured: match, source: 'keyboard' });
        return;
      }
    }

    if (isCoarsePointer()) {
      const targetBlockPos =
        selection instanceof NodeSelection && isStructuredBlockNode(selection.node)
          ? selection.from
          : undefined;
      if (targetBlockPos !== undefined || focusedBlockId) {
        const seams = measureVisibleSeams(editor, host);
        const match =
          seams.find(
            item =>
              ((targetBlockPos !== undefined && item.seam.prevBlockPos === targetBlockPos) ||
                (focusedBlockId && item.seam.prevBlockId === focusedBlockId)) &&
              item.seam.kind === 'between',
          ) ??
          seams.find(
            item =>
              ((targetBlockPos !== undefined && item.seam.prevBlockPos === targetBlockPos) ||
                (focusedBlockId && item.seam.prevBlockId === focusedBlockId)) &&
              item.seam.kind === 'after-last',
          ) ??
          seams.find(
            item =>
              (targetBlockPos !== undefined && item.seam.nextBlockPos === targetBlockPos) ||
              (focusedBlockId && item.seam.nextBlockId === focusedBlockId),
          );
        if (match) {
          setActive({ measured: match, source: 'touch' });
          return;
        }
      }
    }

    setActive(prev => (prev && prev.source !== 'hover' ? null : prev));
  }, [containerRef, disabled, editor, focusedBlockId]);

  useEffect(() => {
    if (disabled || editor.isDestroyed) {
      setActive(null);
      return;
    }

    const onUpdate = () => {
      syncSelectionSeam();
      // Clear stale hover geometry after document edits so we never click a stale position.
      if (!hoveringControlRef.current) {
        setActive(prev => (prev?.source === 'hover' ? null : prev));
      }
    };

    editor.on('selectionUpdate', syncSelectionSeam);
    editor.on('transaction', onUpdate);
    window.addEventListener('resize', syncSelectionSeam);
    syncSelectionSeam();

    return () => {
      editor.off('selectionUpdate', syncSelectionSeam);
      editor.off('transaction', onUpdate);
      window.removeEventListener('resize', syncSelectionSeam);
    };
  }, [disabled, editor, syncSelectionSeam]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host || disabled) return;

    const evaluatePointer = () => {
      rafRef.current = null;
      if (hoveringControlRef.current) return;
      if (disabled || editor.isDestroyed || !editor.isEditable) return;
      if (document.body.classList.contains('note-pointer-dragging')) {
        setActive(null);
        return;
      }
      const point = lastPointerRef.current;
      if (!point) return;

      const seams = measureVisibleSeams(editor, host);
      const hit = findClosestSeamForPoint(seams, point.x, point.y);

      if (hit) {
        setActive(prev => {
          if (
            prev &&
            prev.source === 'hover' &&
            prev.measured.seam.id === hit.seam.id &&
            Math.abs(prev.measured.top - hit.top) < 1 &&
            Math.abs(prev.measured.left - hit.left) < 1 &&
            Math.abs(prev.measured.width - hit.width) < 1
          ) {
            return prev;
          }
          return { measured: hit, source: 'hover' };
        });
      } else {
        setActive(prev => (prev?.source === 'hover' ? null : prev));
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      // Hover reveal applies only to fine pointer devices (never phantom hover on touch).
      if (event.pointerType === 'touch') return;
      if (event.buttons !== 0) {
        setActive(prev => (prev?.source === 'hover' ? null : prev));
        return;
      }
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(evaluatePointer);
      }
    };

    const handlePointerLeave = () => {
      lastPointerRef.current = null;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      hoveringControlRef.current = false;
      setActive(prev => (prev?.source === 'hover' ? null : prev));
    };

    host.addEventListener('pointermove', handlePointerMove, { passive: true });
    host.addEventListener('pointerleave', handlePointerLeave);
    return () => {
      host.removeEventListener('pointermove', handlePointerMove);
      host.removeEventListener('pointerleave', handlePointerLeave);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [containerRef, disabled, editor]);

  if (disabled || !active) return null;

  const { measured, source } = active;
  const { seam, orientation, left, top, width, height } = measured;
  const isInstant = source === 'keyboard';

  return (
    <div
      className="note-row-inserter"
      data-note-row-inserter=""
      data-orientation={orientation}
      data-seam-kind={seam.kind}
      data-instant={isInstant ? 'true' : undefined}
      style={{ left, top, width, height }}
      onPointerEnter={() => {
        hoveringControlRef.current = true;
      }}
      onPointerLeave={() => {
        hoveringControlRef.current = false;
      }}
    >
      <span className="note-row-inserter-line" aria-hidden="true" />
      <button
        type="button"
        className="note-row-inserter-btn"
        aria-label={seam.label}
        title={`${seam.label} (click to add a new writing row)`}
        onMouseDown={event => {
          // Keep ProseMirror focus/selection stable until the click inserts the row.
          event.preventDefault();
        }}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          hoveringControlRef.current = false;
          setActive(null);
          insertRowAt(editor, seam.pos);
        }}
      >
        <Plus size={12} strokeWidth={2.25} aria-hidden="true" />
        {orientation === 'horizontal' && <span>Add row</span>}
      </button>
    </div>
  );
}
