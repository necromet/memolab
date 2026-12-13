import { defaultPublicOrigin } from '@memolab/config';

function parseInlineContent(text) {
  if (!text) return [];

  const nodes = [];
  let remaining = text;

  const patterns = [
    {
      regex: /^\*\*(.+?)\*\*/,
      handler: (m) => ({
        consumed: m[0],
        node: { type: 'text', text: m[1], marks: [{ type: 'bold' }] },
      }),
    },
    {
      regex: /^\*(.+?)\*/,
      handler: (m) => ({
        consumed: m[0],
        node: { type: 'text', text: m[1], marks: [{ type: 'italic' }] },
      }),
    },
    {
      regex: /^~~(.+?)~~/,
      handler: (m) => ({
        consumed: m[0],
        node: { type: 'text', text: m[1], marks: [{ type: 'strike' }] },
      }),
    },
    {
      regex: /^`(.+?)`/,
      handler: (m) => ({
        consumed: m[0],
        node: { type: 'text', text: m[1], marks: [{ type: 'code' }] },
      }),
    },
    {
      regex: /^==(.+?)==/,
      handler: (m) => ({
        consumed: m[0],
        node: { type: 'text', text: m[1], marks: [{ type: 'highlight' }] },
      }),
    },
    {
      regex: /^\[\[(.+?)\]\]/,
      handler: (m) => ({
        consumed: m[0],
        node: {
          type: 'text',
          text: m[1],
          marks: [
            {
              type: 'noteLink',
              attrs: { noteId: m[1], noteTitle: m[1], noteIcon: 'FileText' },
            },
          ],
        },
      }),
    },
    {
      regex: /^\[(.+?)\]\((.+?)\)/,
      handler: (m) => {
        const href = m[2];
        const noteMatch = href.match(/\/notes\/([\w-]+)/);
        if (href.startsWith('note://') || noteMatch) {
          const noteId = href.startsWith('note://')
            ? href.slice('note://'.length)
            : noteMatch[1];
          return {
            consumed: m[0],
            node: {
              type: 'text',
              text: m[1],
              marks: [
                {
                  type: 'noteLink',
                  attrs: { noteId, noteTitle: m[1], noteIcon: 'FileText' },
                },
              ],
            },
          };
        }
        return {
          consumed: m[0],
          node: {
            type: 'text',
            text: m[1],
            marks: [{ type: 'link', attrs: { href: m[2] } }],
          },
        };
      },
    },
  ];

  while (remaining.length > 0) {
    let matched = false;
    for (const { regex, handler } of patterns) {
      const match = remaining.match(regex);
      if (match) {
        const { consumed, node } = handler(match);
        nodes.push(node);
        remaining = remaining.slice(consumed.length);
        matched = true;
        break;
      }
    }
    if (!matched) {
      const nextSpecial = remaining.search(/[*~=`[]/);
      if (nextSpecial === -1) {
        nodes.push({ type: 'text', text: remaining });
        break;
      }
      if (nextSpecial > 0) {
        nodes.push({ type: 'text', text: remaining.slice(0, nextSpecial) });
        remaining = remaining.slice(nextSpecial);
      } else {
        nodes.push({ type: 'text', text: remaining[0] });
        remaining = remaining.slice(1);
      }
    }
  }

  return nodes;
}

function makeParagraph(text) {
  const inline = parseInlineContent(text);
  return {
    type: 'paragraph',
    ...(inline.length > 0 ? { content: inline } : {}),
  };
}

function convertBlock(block) {
  switch (block.type) {
    case 'heading1':
      return [{ type: 'heading', attrs: { level: 1 }, content: parseInlineContent(block.content) }];
    case 'heading2':
      return [{ type: 'heading', attrs: { level: 2 }, content: parseInlineContent(block.content) }];
    case 'heading3':
      return [{ type: 'heading', attrs: { level: 3 }, content: parseInlineContent(block.content) }];
    case 'bullet_list':
      return [
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [makeParagraph(block.content)] },
          ],
        },
      ];
    case 'numbered_list':
      return [
        {
          type: 'orderedList',
          content: [
            { type: 'listItem', content: [makeParagraph(block.content)] },
          ],
        },
      ];
    case 'todo':
      return [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: (block.props?.checked ?? false) },
              content: [makeParagraph(block.content)],
            },
          ],
        },
      ];
    case 'toggle': {
      const childContent = [makeParagraph(block.content)];
      if (block.children?.length) {
        for (const child of block.children) {
          childContent.push(...convertBlock(child));
        }
      }
      return [
        {
          type: 'toggle',
          attrs: { open: !((block.props?.collapsed ?? false)) },
          content: childContent,
        },
      ];
    }
    case 'code':
      return [
        {
          type: 'codeBlock',
          attrs: { language: block.props?.language || 'javascript' },
          content: block.content ? [{ type: 'text', text: block.content }] : [],
        },
      ];
    case 'callout': {
      const calloutContent = block.content
        ? [makeParagraph(block.content)]
        : [{ type: 'paragraph' }];
      return [
        {
          type: 'callout',
          attrs: { icon: block.props?.emoji || 'Lightbulb', emoji: block.props?.emoji || 'Lightbulb' },
          content: calloutContent,
        },
      ];
    }
    case 'quote':
      return [
        {
          type: 'blockquote',
          content: [makeParagraph(block.content)],
        },
      ];
    case 'divider':
      return [{ type: 'horizontalRule' }];
    case 'image':
      return [
        {
          type: 'image',
          attrs: {
            src: block.props?.imageUrl || '',
            alt: block.props?.caption || '',
            title: block.props?.caption || null,
          },
        },
      ];
    case 'paragraph':
    default:
      return [makeParagraph(block.content)];
  }
}

export function migrateBlocks(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return {
      type: 'doc',
      content: [{ type: 'paragraph' }],
    };
  }

  const content = [];
  for (const block of blocks) {
    content.push(...convertBlock(block));
  }

  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph' }],
  };
}

export function isLegacyBlocks(data) {
  if (!Array.isArray(data)) return false;
  if (data.length === 0) return false;
  return (
    typeof data[0] === 'object' &&
    data[0] !== null &&
    'type' in data[0] &&
    'content' in data[0] &&
    typeof data[0].content === 'string' &&
    typeof data[0].type === 'string' &&
    ['paragraph', 'heading1', 'heading2', 'heading3', 'bullet_list', 'numbered_list', 'todo', 'toggle', 'code', 'callout', 'quote', 'divider', 'image'].includes(data[0].type)
  );
}

export function isTipTapDocument(data) {
  if (!data || typeof data !== 'object') return false;
  const doc = data;
  return doc.type === 'doc' && Array.isArray(doc.content);
}

/**
 * Replace stray non-breaking spaces (\u00A0) in prose with regular breaking spaces
 * so inline code, links, or emphasis never fuse neighboring words across line breaks.
 */
export function normalizeProseSpaces(text) {
  if (typeof text !== 'string' || !text.includes('\u00A0')) return text;
  return text.replace(/\u00A0/g, ' ');
}

/** Convert external `link` marks that point at notes into internal `noteLink` marks, and normalize prose spaces. */
export function normalizeNoteLinks(doc) {
  const walk = (nodes, inCodeBlock = false) =>
    nodes.map((node) => {
      const next = { ...node };
      const isCodeBlock = inCodeBlock || next.type === 'codeBlock';
      const hasCodeMark = Array.isArray(next.marks) && next.marks.some((m) => m.type === 'code');
      if (!isCodeBlock && !hasCodeMark && next.type === 'text' && typeof next.text === 'string' && next.text.includes('\u00A0')) {
        next.text = normalizeProseSpaces(next.text);
      }
      if (next.marks?.length) {
        next.marks = next.marks.map((mark) => {
          if (mark.type !== 'link') return mark;
          const href = String(mark.attrs?.href || '');
          const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : defaultPublicOrigin();
          const path = href.startsWith(origin + '/') ? href.slice(origin.length) : href;
          const noteMatch = path.match(/^\/notes\/([\w.-]+)\/?(?:[?#]|$)/) || href.match(/^note:\/\/([\w.-]+)$/);
          if (!noteMatch) return mark;
          return {
            type: 'noteLink',
            attrs: {
              noteId: noteMatch[1],
              noteTitle: next.text || 'Untitled',
              noteIcon: 'FileText',
            },
          };
        });
        const hasNoteLink = next.marks.some((m) => m.type === 'noteLink');
        const hasLink = next.marks.some((m) => m.type === 'link');
        if (hasNoteLink && hasLink) {
          next.marks = next.marks.filter((m) => m.type !== 'link');
        }
      }
      if (next.content?.length) {
        next.content = walk(next.content, isCodeBlock);
      }
      // Normalize legacy callout emoji attr to icon name
      if (next.type === 'callout' && next.attrs) {
        const raw = String(next.attrs.icon || next.attrs.emoji || '');
        if (raw && raw !== 'FileText' && raw.length <= 2) {
          next.attrs = { ...next.attrs, icon: 'Lightbulb', emoji: 'Lightbulb' };
        }
      }
      return next;
    });

  return { type: 'doc', content: walk(doc.content || []) };
}

export function getNoteDocument(blocks) {
  if (isLegacyBlocks(blocks)) return migrateBlocks(blocks);
  if (isTipTapDocument(blocks)) return blocks;
  return { type: 'doc', content: Array.isArray(blocks) ? blocks : [] };
}

export const NOTE_TOGGLE_FALLBACK = 'Details';

export function isNoteToggleTitle(type) {
  return type === 'paragraph' || type === 'heading';
}

export function noteToggleParts(node) {
  const children = node.content || [];
  const title = isNoteToggleTitle(children[0]?.type) ? children[0] : undefined;
  const bodyStart = title ? 1 : 0;
  const label = title?.content?.map(child => child.text ?? (child.type === 'hardBreak' ? ' ' : '')).join('').trim() || '';
  return { title, label, bodyStart, body: children.slice(bodyStart) };
}

export function noteHeadingFragment(path, blockId) {
  return blockId ? `note-section-block-${encodeURIComponent(blockId)}` : `note-section-${path}`;
}

export function noteWasmCellKey(node, path) {
  return node?.attrs?.blockId ? `id:${node.attrs.blockId}` : `path:${path}`;
}

/** Count prose without including executable code or potentially large saved results. */
export function getNoteDocumentInfo(blocks, includeBlockIds = false) {
  const outline = [];
  const prose = [];
  const text = node => {
    if (node.type === 'text') return node.text || '';
    if (node.type === 'hardBreak') return ' ';
    return Array.isArray(node.content) ? node.content.map(text).join('') : '';
  };
  const walk = (node, path, panelId, inLayout = false) => {
    if (!node || typeof node !== 'object') return;
    if (['codeBlock', 'pythonCell', 'sqlCell', 'evidenceCell', 'noteFilter', 'datasetCard'].includes(node.type)) return;
    if (node.type === 'paragraph' || node.type === 'heading') {
      const label = text(node).trim();
      if (label) prose.push(label);
      if (node.type === 'heading' && label) {
        const blockId = node.attrs?.blockId;
        outline.push({
          id: noteHeadingFragment(path, (panelId || inLayout) && blockId), title: label, level: Math.max(1, Math.min(3, Number(node.attrs?.level) || 2)),
          ...(panelId && { panelId }), ...(includeBlockIds && blockId && { blockId }),
        });
      }
      return;
    }
    if (Array.isArray(node.content)) {
      node.content.forEach((child, index) =>
        walk(
          child,
          `${path}-${index}`,
          node.type === 'noteTabPanel' ? node.attrs?.blockId : panelId,
          inLayout || node.type === 'noteLayout' || node.type === 'noteLayoutSlot',
        ));
    }
  };
  walk(getNoteDocument(blocks), '0');
  const plainText = prose.join('\n');
  const wordCount = Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(plainText))
    .filter(segment => segment.isWordLike).length;
  return { wordCount, readingMinutes: wordCount ? Math.max(1, Math.ceil(wordCount / 200)) : 0, outline };
}

export function noteCellSourceVersion(type, attrs) {
  let source;
  if (type === 'pythonCell') {
    source = attrs?.code ?? '';
  } else if (attrs?.sourceKind === 'local-duckdb') {
    source = JSON.stringify(['local-duckdb', attrs.sql ?? '']);
  } else if (attrs?.sourceKind === 'note-query') {
    source = JSON.stringify(['note-query', attrs.sourceQueryName || '']);
  } else if (attrs?.sourceKind === 'data-project-view') {
    source = attrs.projectId || attrs.viewId
      ? JSON.stringify(['data-project-view', attrs.projectId || '', attrs.viewId || '', attrs.viewRevision ?? 0])
      : JSON.stringify(['data-project-view-public', attrs.projectName || '', attrs.viewName || '']);
  } else if (attrs?.sourceKind === 'data-project') {
    source = attrs.projectId
      ? JSON.stringify(['data-project', attrs.projectId || '', attrs.sql ?? ''])
      : JSON.stringify(['data-project-public', attrs.projectName || '', attrs.queryName || '']);
  } else {
    source = JSON.stringify([attrs?.sql ?? '', attrs?.connectionId || 'default']);
  }
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return `${source.length}:${(hash >>> 0).toString(16)}`;
}

export function noteCellResultStatus(type, attrs) {
  if (attrs.run) {
    if (attrs.run.source !== noteCellSourceVersion(type, attrs)) return 'Previous run';
    if (attrs.run.diagnostic) return 'Run failed';
    return attrs.run.truncated ? 'Truncated result' : 'Current result';
  }
  if (attrs.executionTime != null || attrs.stdout || attrs.stderr || attrs.exitCode != null ||
      attrs.images?.length || attrs.savedArtifacts?.length || attrs.tableOutput || attrs.columns?.length || attrs.rows?.length) {
    return 'Stored output · freshness unknown';
  }
  return 'Ready to run';
}
