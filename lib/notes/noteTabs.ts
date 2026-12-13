export const NOTE_TAB_TITLE_MAX = 80;
const NOTE_TAB_ID = /^[\w-]{1,128}$/;

export function noteTabTitle(value: unknown, fallback = 'Tab'): string {
  return typeof value === 'string' ? value.trim().slice(0, NOTE_TAB_TITLE_MAX).trimEnd() || fallback : fallback;
}

/** The ordinary note write path has its own size limit and supports legacy blocks. */
export function validateNoteTabs(
  value: unknown,
  requireHeadingIds = false,
  options?: { requireContainerIds?: boolean },
) {
  const requireContainerIds = options?.requireContainerIds ?? true;
  const ids = new Map<string, number>();
  const requiredIds: string[] = [];
  const pending = [{ node: value as any, parent: null as null | { type?: string }, inPanel: false }];
  let hasTabs = false;

  while (pending.length) {
    const { node, parent, inPanel } = pending.pop()!;
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const child of node) pending.push({ node: child, parent: null as null | { type?: string }, inPanel: false });
      continue;
    }
    const { type, attrs, content } = node;
    const group = type === 'noteTabs';
    const panel = type === 'noteTabPanel';
    const id = attrs?.blockId;
    if (typeof id === 'string') ids.set(id, (ids.get(id) ?? 0) + 1);
    if ((requireContainerIds && (group || panel)) || (requireHeadingIds && inPanel && type === 'heading')) {
      if (typeof id !== 'string' || !NOTE_TAB_ID.test(id)) throw new Error('Tab groups, panels and their headings require stable block IDs.');
      requiredIds.push(id);
    } else if ((group || panel) && id !== undefined && id !== null) {
      if (typeof id !== 'string' || !NOTE_TAB_ID.test(id)) throw new Error('Tab groups, panels and their headings require stable block IDs.');
      requiredIds.push(id);
    }
    if (group || panel) {
      hasTabs = true;
      const validParent = group ? parent === value : parent?.type === 'noteTabs';
      if (!validParent || (value as any)?.type !== 'doc' || !Array.isArray(content) || !content.length || node.marks || node.text !== undefined) {
        throw new Error('Place tab groups in the memo and keep at least one block in every tab.');
      }
      if (group && content.some(child => child?.type !== 'noteTabPanel')) throw new Error('A tab group must contain only tab panels.');
      if (panel && (!attrs?.title || attrs.title !== noteTabTitle(attrs.title) || content.some(child => !child?.type || ['text', 'doc', 'hardBreak', 'noteTabs', 'noteTabPanel', 'noteLayoutSlot'].includes(child.type)))) {
        throw new Error('Provide a tab title and valid blocks for the panel.');
      }
      if (Object.keys(attrs || {}).some(key => key !== 'blockId' && !(panel && key === 'title'))) throw new Error('Invalid tab attributes.');
    }
    if (Array.isArray(content)) {
      for (const child of content) pending.push({ node: child, parent: node, inPanel: inPanel || panel });
    }
  }
  if (hasTabs && requiredIds.some(id => ids.get(id) !== 1)) throw new Error('Tab block IDs must be unique in the memo.');
  return hasTabs;
}
