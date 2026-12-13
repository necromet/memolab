import type { Editor } from '@tiptap/react';

// A chart requested from a live Python export runs once. Saved or pasted blocks still use Run.
export const pendingChartRuns = new WeakMap<Editor, Set<string>>();

/**
 * Moves focus to the next SQL or Python cell editor after the current block.
 */
export function focusNextComputeCell(editor: Editor, getPos: () => number | undefined): void {
  if (editor.isDestroyed) return;
  const pos = getPos();
  if (typeof pos !== 'number') return;

  let nextPos: number | null = null;
  editor.state.doc.descendants((node, nodePos) => {
    if (nextPos !== null) return false;
    if (nodePos > pos && (node.type.name === 'sqlCell' || node.type.name === 'pythonCell')) {
      nextPos = nodePos;
      return false;
    }
    return undefined;
  });

  if (nextPos === null) return;
  const dom = editor.view.nodeDOM(nextPos);
  if (!(dom instanceof HTMLElement)) return;
  const target = dom.querySelector<HTMLElement>('.cm-content, textarea');
  target?.focus();
}
