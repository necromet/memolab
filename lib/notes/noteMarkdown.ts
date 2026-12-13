import { getNoteDocument, noteToggleParts } from '@memolab/ui/note-document-data';
import { NOTE_BLOCK_ID_TYPES } from '../native-agent/noteDocument';

export interface TipTapMark {
  type: string;
  attrs?: Record<string, any>;
}

export interface TipTapNode {
  type: string;
  attrs?: Record<string, any>;
  text?: string;
  marks?: TipTapMark[];
  content?: TipTapNode[];
}

export interface ParsedMarkdownNote {
  title: string;
  doc: { type: 'doc'; content: TipTapNode[] };
}

const BLOCK_ID_TYPES = new Set<string>(NOTE_BLOCK_ID_TYPES);

const SAFE_LINK_RE = /^(https?:\/\/|\/[^/]|#|mailto:)/i;
const SAFE_IMAGE_RE = /^(https?:\/\/|\/[^/]|data:image\/(png|jpe?g|gif|webp);base64,)/i;

function makeBlockId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `block_${crypto.randomUUID()}`;
  }
  return `block_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

export function attachBlockIds<T extends TipTapNode>(doc: T): T {
  const seen = new Set<string>();
  const visit = (node: TipTapNode): TipTapNode => {
    if (!node || typeof node !== 'object') return node;
    const next: TipTapNode = { ...node };
    if (typeof next.type === 'string' && BLOCK_ID_TYPES.has(next.type)) {
      let id = next.attrs?.blockId;
      if (!id || typeof id !== 'string' || seen.has(id)) {
        id = makeBlockId();
      }
      seen.add(id);
      next.attrs = { ...(next.attrs || {}), blockId: id };
    }
    if (Array.isArray(next.content)) {
      next.content = next.content.map(visit);
    }
    return next;
  };
  return visit(doc) as T;
}

// ---------------------------------------------------------------------------
// Export: TipTap JSON -> GitHub-Flavored Markdown
// ---------------------------------------------------------------------------

function wrapInlineCode(text: string): string {
  const matches = text.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map(m => m.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const needsPadding = text.startsWith('`') || text.endsWith('`');
  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function escapeSummaryMarkup(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function unescapeSummaryMarkup(text: string) {
  return text.replace(/&(amp|lt|gt);/g, (_entity, name) => ({ amp: '&', lt: '<', gt: '>' })[name]!);
}

function serializeMarks(text: string, marks?: TipTapMark[], inSummary = false): string {
  const escape = inSummary ? escapeSummaryMarkup : (value: string) => value;
  let result = escape(text);
  if (!marks || marks.length === 0) return result;
  // Apply code first so other marks don't corrupt code fences, links last so formatting stays inside label.
  const codeMark = marks.find(m => m.type === 'code');
  const linkMark = marks.find(m => m.type === 'link');
  const noteLinkMark = marks.find(m => m.type === 'noteLink');
  const formattingMarks = marks.filter(m => !['code', 'link', 'noteLink'].includes(m.type));

  if (codeMark) {
    result = wrapInlineCode(result);
  }
  for (const mark of formattingMarks) {
    switch (mark.type) {
      case 'bold':
        result = `**${result}**`;
        break;
      case 'italic':
        result = `*${result}*`;
        break;
      case 'strike':
        result = `~~${result}~~`;
        break;
      case 'highlight':
        result = `==${result}==`;
        break;
      case 'underline':
        result = `<u>${result}</u>`;
        break;
      default:
        break;
    }
  }
  if (noteLinkMark) {
    const label = escape(noteLinkMark.attrs?.noteTitle || text);
    result = `[[${label}]]`;
  } else if (linkMark?.attrs?.href) {
    result = `[${result}](${linkMark.attrs.href})`;
  }
  return result;
}

function serializeInline(nodes?: TipTapNode[], inSummary = false): string {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';
  return nodes
    .map(node => {
      if (node.type === 'text') {
        return serializeMarks(node.text || '', node.marks, inSummary);
      }
      if (node.type === 'hardBreak') {
        return inSummary ? '<br>' : '  \n';
      }
      if (node.type === 'image' && node.attrs?.src) {
        const alt = String(node.attrs.alt || node.attrs.caption || '').replace(/\]/g, '\\]');
        return `![${alt}](${node.attrs.src})`;
      }
      if (Array.isArray(node.content)) {
        return serializeInline(node.content, inSummary);
      }
      return '';
    })
    .join('');
}

function fenceForCode(code: string, lang: string): string {
  const matches = code.match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map(m => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  const safeLang = (lang || '').trim().replace(/\s+/g, '');
  const body = code.endsWith('\n') ? code.slice(0, -1) : code;
  return `${fence}${safeLang}\n${body}\n${fence}`;
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split('\n')
    .map(line => (line.length > 0 ? `${prefix}${line}` : prefix.trimEnd()))
    .join('\n');
}

function serializeList(node: TipTapNode, indent: string, ordered: boolean, task: boolean): string {
  const items = Array.isArray(node.content) ? node.content : [];
  const start = ordered ? Number(node.attrs?.start || 1) : 1;
  const lines: string[] = [];

  items.forEach((item, index) => {
    const marker = task
      ? `- [${item.attrs?.checked ? 'x' : ' '}] `
      : ordered
        ? `${start + index}. `
        : '- ';
    const childIndent = indent + ' '.repeat(ordered ? marker.length : 2);
    const children = Array.isArray(item.content) ? item.content : [];
    if (children.length === 0) {
      lines.push(`${indent}${marker}`.trimEnd());
      return;
    }

    const parts: string[] = [];
    children.forEach((child, childIdx) => {
      if (child.type === 'bulletList') {
        parts.push(serializeList(child, childIndent, false, false));
      } else if (child.type === 'orderedList') {
        parts.push(serializeList(child, childIndent, true, false));
      } else if (child.type === 'taskList') {
        parts.push(serializeList(child, childIndent, false, true));
      } else {
        const rendered = serializeBlock(child, '');
        if (childIdx === 0) {
          const split = rendered.split('\n');
          parts.push(
            `${indent}${marker}${split[0]}` +
              (split.length > 1 ? '\n' + split.slice(1).map(l => `${childIndent}${l}`).join('\n') : '')
          );
        } else {
          parts.push(
            rendered
              .split('\n')
              .map(l => (l ? `${childIndent}${l}` : ''))
              .join('\n')
          );
        }
      }
    });
    lines.push(parts.join('\n'));
  });

  return lines.join('\n');
}

function serializeTable(node: TipTapNode): string {
  const rows = (node.content || []).filter(r => r.type === 'tableRow');
  if (rows.length === 0) return '';

  const matrix = rows.map(row =>
    (row.content || []).map(cell => {
      const blocks = Array.isArray(cell.content) ? cell.content : [];
      const text = blocks
        .map(b => (b.type === 'paragraph' ? serializeInline(b.content) : serializeBlock(b, '')))
        .join(' ')
        .trim();
      return escapeTableCell(text);
    })
  );

  const colCount = Math.max(1, ...matrix.map(r => r.length));
  const normalizeRow = (r: string[]) => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const header = normalizeRow(matrix[0] || []);
  const separator = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const body = matrix.slice(1).map(normalizeRow);
  return [header, separator, ...body].join('\n');
}

function serializeBlock(node: TipTapNode, indent = ''): string {
  if (!node || typeof node !== 'object') return '';
  switch (node.type) {
    case 'noteLayout':
      return serializeBlocks(node.content || []);
    case 'noteLayoutSlot':
      return serializeBlocks(node.content || []);
    case 'noteTabs':
      return (node.content || []).map(panel => {
        const label = String(panel.attrs?.title || 'Tab').replace(/\s+/g, ' ').replace(/[\\#*_~`\[\]<>]/g, '\\$&');
        return [`## ${label}`, serializeBlocks(panel.content || [])].filter(Boolean).join('\n\n');
      }).join('\n\n');
    case 'heading': {
      const level = Math.max(1, Math.min(3, Number(node.attrs?.level) || 2));
      return `${'#'.repeat(level)} ${serializeInline(node.content).trim()}`;
    }
    case 'paragraph': {
      return serializeInline(node.content);
    }
    case 'bulletList':
      return serializeList(node, indent, false, false);
    case 'orderedList':
      return serializeList(node, indent, true, false);
    case 'taskList':
      return serializeList(node, indent, false, true);
    case 'blockquote': {
      const inner = serializeBlocks(node.content || []);
      return prefixLines(inner, '> ');
    }
    case 'callout': {
      const inner = serializeBlocks(node.content || []);
      return `> [!NOTE]\n${prefixLines(inner, '> ')}`;
    }
    case 'toggle':
    case 'details': {
      const first = node.content?.[0];
      const { title, body } = first?.type === 'detailsSummary' && node.type === 'details'
        ? { title: first, body: node.content!.slice(1).flatMap(child => child.type === 'detailsContent' ? child.content || [] : [child]) }
        : noteToggleParts(node);
      const summaryText = serializeInline(title?.content, true).trim();
      const level = title?.type === 'heading' ? Math.max(1, Math.min(3, Number(title.attrs?.level) || 2)) : undefined;
      const summary = level ? `<h${level}>${summaryText}</h${level}>` : summaryText;
      const rest = serializeBlocks(body);
      const open = node.attrs?.open !== false ? ' open' : '';
      return [`<details${open}>\n<summary>${summary}</summary>`, rest, '</details>'].filter(Boolean).join('\n\n');
    }
    case 'codeBlock': {
      const text = (node.content || []).map(c => c.text || '').join('');
      return fenceForCode(text, String(node.attrs?.language || ''));
    }
    case 'horizontalRule':
      return '---';
    case 'image': {
      const src = String(node.attrs?.src || '');
      if (!src) return '';
      const alt = String(node.attrs?.alt || node.attrs?.caption || '').replace(/\]/g, '\\]');
      const title = node.attrs?.caption && node.attrs.caption !== alt
        ? ` "${String(node.attrs.caption).replace(/"/g, '\\"')}"`
        : '';
      return `![${alt}](${src}${title})`;
    }
    case 'video': {
      const src = String(node.attrs?.src || '');
      if (!src) return '';
      const label = String(node.attrs?.caption || 'Video');
      return `[${label}](${src})`;
    }
    case 'table':
      return serializeTable(node);
    case 'datasetCard': {
      const name = String(node.attrs?.tableName || node.attrs?.fileName || 'dataset');
      const rows = Number(node.attrs?.rowCount || 0);
      const cols = Number(node.attrs?.columnCount || 0);
      return `> Dataset: **${name}** (${rows.toLocaleString()} rows × ${cols} cols)`;
    }
    case 'sqlCell': {
      const attrs = node.attrs || {};
      const sql = String(attrs.sql || '').trim();
      const meta: string[] = [];
      if (attrs.queryName) meta.push(`-- query: ${attrs.queryName}`);
      if (attrs.sourceKind === 'note-query' && attrs.sourceQueryName) {
        meta.push(`-- linked view (${attrs.viewMode || 'table'}) of: ${attrs.sourceQueryName}`);
      } else if (attrs.sourceKind === 'local-duckdb') {
        meta.push('-- engine: DuckDB WASM');
      } else if (attrs.projectName) {
        meta.push(`-- project: ${attrs.projectName}`);
      } else if (attrs.connectionName) {
        meta.push(`-- connection: ${attrs.connectionName}`);
      }
      const body = [...meta, sql].filter(Boolean).join('\n');
      return fenceForCode(body || '-- SQL cell', 'sql');
    }
    case 'pythonCell': {
      const code = String(node.attrs?.code || '');
      return fenceForCode(code, 'python');
    }
    case 'noteFilter': {
      const label = String(node.attrs?.label || node.attrs?.column || 'Page Filter');
      return `> Filter: **${label}**`;
    }
    case 'artifact':
    case 'importedResult':
    case 'dashboardEmbed': {
      const title = String(node.attrs?.title || node.attrs?.label || node.type);
      return `> Embedded ${title}`;
    }
    default:
      if (Array.isArray(node.content)) {
        return serializeBlocks(node.content);
      }
      return '';
  }
}

function serializeBlocks(nodes: TipTapNode[]): string {
  const rendered: string[] = [];
  for (const node of nodes) {
    const out = serializeBlock(node);
    if (out !== '' || node.type === 'paragraph') {
      rendered.push(out);
    }
  }
  // Collapse consecutive empty paragraphs into a single blank line separation.
  const cleaned: string[] = [];
  for (const block of rendered) {
    if (block === '' && (cleaned.length === 0 || cleaned[cleaned.length - 1] === '')) continue;
    cleaned.push(block);
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === '') cleaned.pop();
  return cleaned.join('\n\n');
}

export function noteToMarkdown(options: {
  title?: string;
  blocks: unknown;
  includeTitleHeading?: boolean;
}): string {
  const doc = getNoteDocument(options.blocks) as { type: 'doc'; content?: TipTapNode[] };
  const content = Array.isArray(doc.content) ? doc.content : [];
  const body = serializeBlocks(content);
  const title = (options.title || '').trim();
  const includeTitle = options.includeTitleHeading !== false;

  if (includeTitle && title) {
    const firstNode = content[0];
    const firstIsSameH1 =
      firstNode?.type === 'heading' &&
      Number(firstNode.attrs?.level) === 1 &&
      serializeInline(firstNode.content).trim().toLowerCase() === title.toLowerCase();
    if (!firstIsSameH1) {
      return body ? `# ${title}\n\n${body}\n` : `# ${title}\n`;
    }
  }

  return body ? `${body}\n` : '';
}

export function buildMarkdownFilename(title?: string): string {
  const cleaned = (title || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return `${cleaned || 'untitled'}.md`;
}

export function downloadNoteMarkdown(title: string | undefined, blocks: unknown): string {
  const markdown = noteToMarkdown({ title, blocks, includeTitleHeading: true });
  const filename = buildMarkdownFilename(title);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

// ---------------------------------------------------------------------------
// Import: GitHub-Flavored Markdown -> TipTap JSON
// ---------------------------------------------------------------------------

function mergeTextNodes(nodes: TipTapNode[]): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text' && !node.text) continue;
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.type === 'text' &&
      node.type === 'text' &&
      JSON.stringify(prev.marks || []) === JSON.stringify(node.marks || [])
    ) {
      prev.text = (prev.text || '') + (node.text || '');
    } else {
      out.push(node);
    }
  }
  return out;
}

function appendMark(nodes: TipTapNode[], mark: TipTapMark): TipTapNode[] {
  return nodes.map(node => {
    if (node.type !== 'text') return node;
    const existing = node.marks || [];
    if (existing.some(m => m.type === mark.type)) return node;
    return { ...node, marks: [...existing, mark] };
  });
}

function parseInlineMarkdown(input: string, depth = 0): TipTapNode[] {
  if (!input) return [];
  if (depth > 8) return [{ type: 'text', text: input }];

  const nodes: TipTapNode[] = [];
  let i = 0;
  let plain = '';

  const flushPlain = () => {
    if (plain) {
      nodes.push({ type: 'text', text: plain });
      plain = '';
    }
  };

  while (i < input.length) {
    const rest = input.slice(i);

    // Escaped punctuation
    if (rest[0] === '\\' && rest.length > 1 && /[\\`*_{}[\]()#+\-.!~|=<>]/.test(rest[1])) {
      plain += rest[1];
      i += 2;
      continue;
    }

    // Hard break: <br> or <br/> or two spaces before newline
    const brMatch = rest.match(/^<br\s*\/?>/i);
    if (brMatch) {
      flushPlain();
      nodes.push({ type: 'hardBreak' });
      i += brMatch[0].length;
      continue;
    }
    if (rest.startsWith('  \n')) {
      flushPlain();
      nodes.push({ type: 'hardBreak' });
      i += 3;
      continue;
    }
    if (rest[0] === '\n') {
      plain += ' ';
      i += 1;
      continue;
    }

    // Inline code: `code` or ``code``
    if (rest[0] === '`') {
      const fenceMatch = rest.match(/^(`+)/);
      const fence = fenceMatch![1];
      const endIdx = rest.indexOf(fence, fence.length);
      if (endIdx !== -1) {
        let inner = rest.slice(fence.length, endIdx);
        if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim().length > 0) {
          inner = inner.slice(1, -1);
        }
        flushPlain();
        if (inner) nodes.push({ type: 'text', text: inner, marks: [{ type: 'code' }] });
        i += endIdx + fence.length;
        continue;
      }
    }

    // Wiki link: [[Page Title]]
    const wikiMatch = rest.match(/^\[\[([^[\]\n]+?)\]\]/);
    if (wikiMatch) {
      flushPlain();
      const label = wikiMatch[1].trim();
      if (label) {
        nodes.push({
          type: 'text',
          text: label,
          marks: [{ type: 'noteLink', attrs: { noteId: label, noteTitle: label, noteIcon: 'FileText' } }],
        });
      }
      i += wikiMatch[0].length;
      continue;
    }

    // Inline image: ![alt](url) -> keep alt or link text safely inside paragraph
    const imgMatch = rest.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/);
    if (imgMatch) {
      const alt = imgMatch[1] || imgMatch[3] || 'Image';
      const src = imgMatch[2];
      flushPlain();
      if (SAFE_LINK_RE.test(src)) {
        nodes.push({ type: 'text', text: alt, marks: [{ type: 'link', attrs: { href: src } }] });
      } else {
        nodes.push({ type: 'text', text: alt });
      }
      i += imgMatch[0].length;
      continue;
    }

    // Markdown link: [label](href)
    const linkMatch = rest.match(/^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/);
    if (linkMatch) {
      const rawLabel = linkMatch[1];
      const href = linkMatch[2];
      flushPlain();
      const innerNodes = parseInlineMarkdown(rawLabel, depth + 1);
      const noteMatch = href.match(/^\/notes\/([\w.-]+)/) || href.match(/^note:\/\/([\w.-]+)/);
      if (noteMatch) {
        nodes.push(
          ...appendMark(innerNodes, {
            type: 'noteLink',
            attrs: { noteId: noteMatch[1], noteTitle: rawLabel, noteIcon: 'FileText' },
          })
        );
      } else if (SAFE_LINK_RE.test(href)) {
        nodes.push(...appendMark(innerNodes, { type: 'link', attrs: { href } }));
      } else {
        nodes.push(...innerNodes);
      }
      i += linkMatch[0].length;
      continue;
    }

    // Bold + italic: ***text*** or ___text___
    const boldItalicMatch = rest.match(/^(\*\*\*|___)(?=\S)(.+?)(?<=\S)\1/);
    if (boldItalicMatch) {
      flushPlain();
      const inner = parseInlineMarkdown(boldItalicMatch[2], depth + 1);
      nodes.push(...appendMark(appendMark(inner, { type: 'bold' }), { type: 'italic' }));
      i += boldItalicMatch[0].length;
      continue;
    }

    // Bold: **text** or __text__
    const boldMatch = rest.match(/^(\*\*|__)(?=\S)(.+?)(?<=\S)\1/);
    if (boldMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(boldMatch[2], depth + 1), { type: 'bold' }));
      i += boldMatch[0].length;
      continue;
    }

    // Strikethrough: ~~text~~
    const strikeMatch = rest.match(/^~~(?=\S)(.+?)(?<=\S)~~/);
    if (strikeMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(strikeMatch[1], depth + 1), { type: 'strike' }));
      i += strikeMatch[0].length;
      continue;
    }

    // Highlight: ==text==
    const highlightMatch = rest.match(/^==(?=\S)(.+?)(?<=\S)==/);
    if (highlightMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(highlightMatch[1], depth + 1), { type: 'highlight' }));
      i += highlightMatch[0].length;
      continue;
    }

    // Underline HTML tag: <u>text</u>
    const underlineMatch = rest.match(/^<u>([\s\S]+?)<\/u>/i);
    if (underlineMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(underlineMatch[1], depth + 1), { type: 'underline' }));
      i += underlineMatch[0].length;
      continue;
    }

    // Italic: *text* or _text_ (avoid matching snake_case mid-word)
    const italicStarMatch = rest.match(/^\*(?=\S)([^*]+?)(?<=\S)\*/);
    if (italicStarMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(italicStarMatch[1], depth + 1), { type: 'italic' }));
      i += italicStarMatch[0].length;
      continue;
    }
    const prevChar = i > 0 ? input[i - 1] : '';
    const italicUnderMatch = !/[A-Za-z0-9]/.test(prevChar) ? rest.match(/^_(?=\S)([^_]+?)(?<=\S)_(?![A-Za-z0-9])/) : null;
    if (italicUnderMatch) {
      flushPlain();
      nodes.push(...appendMark(parseInlineMarkdown(italicUnderMatch[1], depth + 1), { type: 'italic' }));
      i += italicUnderMatch[0].length;
      continue;
    }

    plain += rest[0];
    i += 1;
  }

  flushPlain();
  return mergeTextNodes(nodes);
}

function makeParagraphNode(text: string): TipTapNode {
  const inline = parseInlineMarkdown(text.trim());
  return inline.length > 0 ? { type: 'paragraph', content: inline } : { type: 'paragraph' };
}

function parseFrontmatter(raw: string): { title?: string; body: string } {
  if (!raw.startsWith('---\n')) return { body: raw };
  const endIdx = raw.indexOf('\n---', 4);
  if (endIdx === -1) return { body: raw };
  const afterClose = raw.slice(endIdx + 4);
  if (afterClose.length > 0 && !afterClose.startsWith('\n')) return { body: raw };

  const fmBlock = raw.slice(4, endIdx);
  let title: string | undefined;
  for (const line of fmBlock.split('\n')) {
    const match = line.match(/^title\s*:\s*(.+)$/i);
    if (match) {
      title = match[1].trim().replace(/^["']|["']$/g, '').trim();
      break;
    }
  }
  return { title, body: afterClose.replace(/^\n+/, '') };
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = stripped.split('|').map(c => c.trim());
  return cells.length >= 1 && cells.every(c => /^:?-{3,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

interface ParsedListItem {
  indent: number;
  kind: 'bullet' | 'ordered' | 'task';
  checked?: boolean;
  text: string;
}

function matchListLine(line: string): ParsedListItem | null {
  const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
  if (taskMatch) {
    return {
      indent: taskMatch[1].replace(/\t/g, '  ').length,
      kind: 'task',
      checked: taskMatch[2].toLowerCase() === 'x',
      text: taskMatch[3],
    };
  }
  const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
  if (bulletMatch) {
    return {
      indent: bulletMatch[1].replace(/\t/g, '  ').length,
      kind: 'bullet',
      text: bulletMatch[2],
    };
  }
  const orderedMatch = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
  if (orderedMatch) {
    return {
      indent: orderedMatch[1].replace(/\t/g, '  ').length,
      kind: 'ordered',
      text: orderedMatch[2],
    };
  }
  return null;
}

function buildListTree(items: ParsedListItem[], startIdx: number, baseIndent: number): { node: TipTapNode; nextIdx: number } {
  const first = items[startIdx];
  const listType =
    first.kind === 'task' ? 'taskList' : first.kind === 'ordered' ? 'orderedList' : 'bulletList';
  const listItems: TipTapNode[] = [];
  let idx = startIdx;

  while (idx < items.length) {
    const item = items[idx];
    if (item.indent < baseIndent) break;
    if (item.indent === baseIndent && item.kind !== first.kind) break;

    if (item.indent > baseIndent) {
      // Attach nested list to previous item if available
      const nested = buildListTree(items, idx, item.indent);
      const lastItem = listItems[listItems.length - 1];
      if (lastItem && Array.isArray(lastItem.content)) {
        lastItem.content.push(nested.node);
      } else {
        listItems.push({
          type: first.kind === 'task' ? 'taskItem' : 'listItem',
          ...(first.kind === 'task' ? { attrs: { checked: false } } : {}),
          content: [{ type: 'paragraph' }, nested.node],
        });
      }
      idx = nested.nextIdx;
      continue;
    }

    const itemNode: TipTapNode =
      item.kind === 'task'
        ? {
            type: 'taskItem',
            attrs: { checked: Boolean(item.checked) },
            content: [makeParagraphNode(item.text)],
          }
        : {
            type: 'listItem',
            content: [makeParagraphNode(item.text)],
          };
    listItems.push(itemNode);
    idx++;
  }

  return { node: { type: listType, content: listItems }, nextIdx: idx };
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line || !line.trim()) return true;
  if (/^(`{3,}|~{3,})/.test(line.trim())) return true;
  if (/^#{1,6}\s+/.test(line.trim())) return true;
  if (/^(\*\s*\*\s*\*+|-\s*-\s*-+|_\s*_\s*_+)\s*$/.test(line.trim())) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (matchListLine(line)) return true;
  if (DETAILS_OPEN.test(line.trim())) return true;
  if (/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/.test(line.trim())) return true;
  if (line.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) return true;
  return false;
}

const DETAILS_OPEN = /^<details(?=[\s>])((?:[^>"']|"[^"]*"|'[^']*')*)>/i;
const DETAILS_CLOSE = /(?:<\/details>\s*)+$/i;

function readDetails(lines: string[], start: number, opening: RegExpMatchArray) {
  const inner: string[] = [];
  let depth = 1;
  let fence: RegExp | undefined;
  for (let index = start; index < lines.length; index++) {
    const line = index === start ? lines[index].trim().slice(opening[0].length) : lines[index];
    const trimmed = line.trim();
    if (fence) {
      if (fence.test(trimmed)) fence = undefined;
      inner.push(line);
      continue;
    }
    const fenceStart = trimmed.match(/^(\x60{3,}|~{3,})/);
    if (fenceStart) {
      const marker = fenceStart[1];
      fence = new RegExp('^' + marker[0] + '{' + marker.length + ',}\\s*$');
      inner.push(line);
      continue;
    }
    let rest = trimmed;
    for (let nested = rest.match(DETAILS_OPEN); nested; nested = rest.match(DETAILS_OPEN)) {
      depth++;
      rest = rest.slice(nested[0].length).trimStart();
    }
    const suffix = trimmed.startsWith('>') ? null : line.match(DETAILS_CLOSE);
    const closures = suffix?.[0].match(/<\/details>/gi);
    if (closures && closures.length >= depth) {
      // Keep any nested closing tags on the same line for the recursive parser.
      const closeIndex = suffix!.index!;
      inner.push(line.slice(0, closeIndex) + closures.slice(0, depth - 1).join(''));
      return { inner, next: index + 1 };
    }
    depth -= closures?.length || 0;
    inner.push(line);
  }
}

function detailsBlock(lines: string[], index: number, opening: RegExpMatchArray) {
  const section = readDetails(lines, index, opening);
  if (!section) return;
  const inner = section.inner.join('\n').trimStart();
  const summary = inner.match(/^<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary\s*>/i);
  const body = summary ? inner.slice(summary[0].length) : inner;
  const summaryText = summary?.[1].trim() || '';
  const heading = summaryText.match(/^<h([1-3])>([\s\S]*?)<\/h\1>$/i);
  const inline = parseInlineMarkdown(heading?.[2].trim() ?? summaryText).map(node =>
    node.text === undefined ? node : { ...node, text: unescapeSummaryMarkup(node.text) });
  const attributes = opening[1].matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g);
  const open = Array.from(attributes).some(attribute => attribute[1].toLowerCase() === 'open');
  const title: TipTapNode = heading ? { type: 'heading', attrs: { level: Number(heading[1]) } } : { type: 'paragraph' };
  if (inline.length) title.content = inline;
  const node: TipTapNode = {
    type: 'toggle', attrs: { open },
    content: [title, ...parseBlocks(body.split('\n'))],
  };
  return { node, next: section.next };
}

function parseBlocks(lines: string[]): TipTapNode[] {
  const blocks: TipTapNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const language = fenceMatch[2].trim().split(/\s+/)[0] || 'plaintext';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeMatch = lines[i].trim().match(new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`));
        if (closeMatch) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      const codeText = codeLines.join('\n');
      blocks.push({
        type: 'codeBlock',
        attrs: { language },
        ...(codeText ? { content: [{ type: 'text', text: codeText }] } : {}),
      });
      continue;
    }

    const opening = trimmed.match(DETAILS_OPEN);
    const section = opening && detailsBlock(lines, i, opening);
    if (section) {
      blocks.push(section.node);
      i = section.next;
      continue;
    }

    // Horizontal rule
    if (/^(\*\s*\*\s*\*+|-\s*-\s*-+|_\s*_\s*_+)\s*$/.test(trimmed)) {
      blocks.push({ type: 'horizontalRule' });
      i++;
      continue;
    }

    // Heading (# .. ###### clamped to 1..3)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = Math.max(1, Math.min(3, headingMatch[1].length));
      const inline = parseInlineMarkdown(headingMatch[2].trim());
      blocks.push({
        type: 'heading',
        attrs: { level },
        ...(inline.length > 0 ? { content: inline } : {}),
      });
      i++;
      continue;
    }

    // Standalone image
    const standaloneImg = trimmed.match(/^!\[((?:[^\]\\]|\\.)*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/);
    if (standaloneImg) {
      const alt = standaloneImg[1].replace(/\\([\\\]])/g, '$1');
      const src = standaloneImg[2];
      const caption = standaloneImg[3] || alt;
      if (SAFE_IMAGE_RE.test(src)) {
        blocks.push({
          type: 'image',
          attrs: { src, alt, caption },
        });
      } else {
        blocks.push(makeParagraphNode(alt || src));
      }
      i++;
      continue;
    }

    // GFM pipe table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headerCells = splitTableRow(line);
      const dataRows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        dataRows.push(splitTableRow(lines[i]));
        i++;
      }
      const colCount = Math.max(headerCells.length, ...dataRows.map(r => r.length), 1);
      const pad = (cells: string[]) => {
        const next = [...cells];
        while (next.length < colCount) next.push('');
        return next.slice(0, colCount);
      };
      const tableRows: TipTapNode[] = [
        {
          type: 'tableRow',
          content: pad(headerCells).map(cell => ({
            type: 'tableHeader',
            content: [makeParagraphNode(cell)],
          })),
        },
        ...dataRows.map(row => ({
          type: 'tableRow',
          content: pad(row).map(cell => ({
            type: 'tableCell',
            content: [makeParagraphNode(cell)],
          })),
        })),
      ];
      blocks.push({ type: 'table', content: tableRows });
      continue;
    }

    // Blockquote / GitHub Callout (> [!NOTE|TIP|WARNING|IMPORTANT|CAUTION])
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const calloutMatch = quoteLines[0]?.trim().match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/i);
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase();
        const iconMap: Record<string, string> = {
          NOTE: 'Info',
          TIP: 'Lightbulb',
          IMPORTANT: 'Star',
          WARNING: 'AlertTriangle',
          CAUTION: 'AlertCircle',
        };
        const icon = iconMap[kind] || 'Lightbulb';
        const inner = parseBlocks(quoteLines.slice(1));
        blocks.push({
          type: 'callout',
          attrs: { icon, emoji: icon },
          content: inner.length > 0 ? inner : [{ type: 'paragraph' }],
        });
      } else {
        const inner = parseBlocks(quoteLines);
        blocks.push({
          type: 'blockquote',
          content: inner.length > 0 ? inner : [{ type: 'paragraph' }],
        });
      }
      continue;
    }

    // Lists (bullet, ordered, task — supports nesting)
    const firstListItem = matchListLine(line);
    if (firstListItem) {
      const collected: ParsedListItem[] = [];
      while (i < lines.length) {
        const matched = matchListLine(lines[i]);
        if (matched) {
          collected.push(matched);
          i++;
          continue;
        }
        // Continuation line indented under the previous list item
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && collected.length > 0) {
          collected[collected.length - 1].text += ` ${lines[i].trim()}`;
          i++;
          continue;
        }
        break;
      }
      let cursor = 0;
      while (cursor < collected.length) {
        const built = buildListTree(collected, cursor, collected[cursor].indent);
        blocks.push(built.node);
        cursor = built.nextIdx;
      }
      continue;
    }

    // Paragraph (collect consecutive non-block-starter lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    const paragraphText = paraLines.join('\n').trim();
    if (paragraphText) {
      blocks.push(makeParagraphNode(paragraphText));
    }
  }

  return blocks.length > 0 ? blocks : [{ type: 'paragraph' }];
}

function filenameToTitle(filename?: string): string {
  if (!filename) return '';
  return filename
    .replace(/\.(md|markdown|mdx|txt)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function markdownToNoteDocument(
  rawMarkdown: string,
  options?: { filename?: string; stripLeadingH1?: boolean }
): ParsedMarkdownNote {
  const normalized = String(rawMarkdown || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  const { title: fmTitle, body } = parseFrontmatter(normalized);
  const blocks = parseBlocks(body.split('\n'));

  let inferredTitle = fmTitle || '';
  let content = blocks;

  if (blocks[0]?.type === 'heading' && Number(blocks[0].attrs?.level) === 1) {
    const h1Text = serializeInline(blocks[0].content).trim();
    if (!inferredTitle && h1Text) {
      inferredTitle = h1Text;
    }
    if (options?.stripLeadingH1 && h1Text && (!fmTitle || fmTitle.toLowerCase() === h1Text.toLowerCase())) {
      const remaining = blocks.slice(1);
      content = remaining.length > 0 ? remaining : [{ type: 'paragraph' }];
    }
  }

  if (!inferredTitle) {
    inferredTitle = filenameToTitle(options?.filename) || 'Untitled';
  }

  const doc = attachBlockIds({ type: 'doc' as const, content });
  return { title: inferredTitle, doc };
}
