import type { Node as ProseMirrorNode } from '@tiptap/pm/model';

export function findNoteBlock(doc: ProseMirrorNode, id: string) {
  let result: { node: ProseMirrorNode; pos: number } | undefined;
  doc.descendants((node, pos) => {
    if (node.attrs.blockId === id) result = { node, pos };
    return true;
  });
  return result;
}
