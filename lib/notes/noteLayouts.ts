export const NOTE_LAYOUT_PRESET_SLOTS = {
  'columns-2': 2,
  'columns-3': 3,
  bento: 3,
} as const;

export type NoteLayoutPreset = keyof typeof NOTE_LAYOUT_PRESET_SLOTS;

const NOTE_LAYOUT_ID = /^[\w-]{1,128}$/;

export function isNoteLayoutPreset(value: unknown): value is NoteLayoutPreset {
  return typeof value === 'string' && Object.hasOwn(NOTE_LAYOUT_PRESET_SLOTS, value);
}

export function noteLayoutLabel(preset: NoteLayoutPreset): string {
  switch (preset) {
    case 'columns-2':
      return '2 columns';
    case 'columns-3':
      return '3 columns';
    case 'bento':
      return 'Bento box';
  }
}

export function noteLayoutSlotLabel(preset: NoteLayoutPreset, index: number): string {
  if (preset === 'bento') {
    return index === 0 ? 'Lead tile' : `Tile ${index + 1}`;
  }
  return `Column ${index + 1}`;
}

export function validateNoteLayouts(
  value: unknown,
  requireHeadingIds = false,
  options?: { requireContainerIds?: boolean },
): boolean {
  const requireContainerIds = options?.requireContainerIds ?? true;
  const ids = new Map<string, number>();
  const requiredIds: string[] = [];
  const pending = [{ node: value as any, parent: null as null | { type?: string }, inSlot: false }];
  let hasLayouts = false;

  while (pending.length) {
    const { node, parent, inSlot } = pending.pop()!;
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const child of node) pending.push({ node: child, parent: null as null | { type?: string }, inSlot: false });
      continue;
    }

    const { type, attrs, content } = node;
    const isLayout = type === 'noteLayout';
    const isSlot = type === 'noteLayoutSlot';
    const id = attrs?.blockId;
    if (typeof id === 'string') ids.set(id, (ids.get(id) ?? 0) + 1);

    if ((requireContainerIds && (isLayout || isSlot)) || (requireHeadingIds && inSlot && type === 'heading')) {
      if (typeof id !== 'string' || !NOTE_LAYOUT_ID.test(id)) {
        throw new Error('Layouts, slots, and their headings require stable block IDs.');
      }
      requiredIds.push(id);
    } else if ((isLayout || isSlot) && id !== undefined && id !== null) {
      if (typeof id !== 'string' || !NOTE_LAYOUT_ID.test(id)) {
        throw new Error('Layouts, slots, and their headings require stable block IDs.');
      }
      requiredIds.push(id);
    }

    if (isLayout) {
      hasLayouts = true;
      const validParent = parent === value || parent?.type === 'noteTabPanel';
      const preset = attrs?.preset;
      if (!validParent || (value as any)?.type !== 'doc' || !isNoteLayoutPreset(preset) || node.marks || node.text !== undefined) {
        throw new Error('Place layouts in the memo or a tab panel with a valid preset.');
      }
      const expectedSlots = NOTE_LAYOUT_PRESET_SLOTS[preset];
      if (!Array.isArray(content) || content.length !== expectedSlots || content.some(child => child?.type !== 'noteLayoutSlot')) {
        throw new Error(`Layout "${preset}" requires ${expectedSlots} slots.`);
      }
      if (Object.keys(attrs || {}).some(key => key !== 'blockId' && key !== 'preset')) {
        throw new Error('Invalid layout attributes.');
      }
    }

    if (isSlot) {
      hasLayouts = true;
      if (parent?.type !== 'noteLayout' || !Array.isArray(content) || content.length === 0 || node.marks || node.text !== undefined) {
        throw new Error('Layout slots must sit inside a layout and contain at least one block.');
      }
      if (content.some(child => !child?.type || ['text', 'doc', 'hardBreak', 'noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot'].includes(child.type))) {
        throw new Error('Layout slots may contain only ordinary memo blocks.');
      }
      if (Object.keys(attrs || {}).some(key => key !== 'blockId')) {
        throw new Error('Invalid layout slot attributes.');
      }
    }

    if (Array.isArray(content)) {
      for (const child of content) pending.push({ node: child, parent: node, inSlot: inSlot || isSlot });
    }
  }

  if (hasLayouts && requiredIds.some(id => ids.get(id) !== 1)) {
    throw new Error('Layout block IDs must be unique in the memo.');
  }
  return hasLayouts;
}
