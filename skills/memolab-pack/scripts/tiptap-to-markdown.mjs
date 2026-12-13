/**
 * Converts a canonical MemoLab TipTap JSON document into MemoLab-compatible
 * Markdown (02-memo.md fallback for Import Markdown dialog).
 */

function wrapInlineCode(text) {
  const matches = String(text).match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(maxRun + 1);
  const needsPadding = text.startsWith('`') || text.endsWith('`');
  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function serializeMarks(text, marks) {
  let out = String(text ?? '');
  if (!Array.isArray(marks) || marks.length === 0) return out;
  const codeMark = marks.find((m) => m?.type === 'code');
  const linkMark = marks.find((m) => m?.type === 'link');
  const noteLinkMark = marks.find((m) => m?.type === 'noteLink');
  const formatting = marks.filter((m) => m && !['code', 'link', 'noteLink', 'textStyle'].includes(m.type));

  if (codeMark) out = wrapInlineCode(out);
  for (const mark of formatting) {
    switch (mark.type) {
      case 'bold':
        out = `**${out}**`;
        break;
      case 'italic':
        out = `*${out}*`;
        break;
      case 'strike':
        out = `~~${out}~~`;
        break;
      case 'highlight':
        out = `==${out}==`;
        break;
      case 'underline':
        out = `<u>${out}</u>`;
        break;
      default:
        break;
    }
  }
  if (noteLinkMark) {
    out = `[[${noteLinkMark.attrs?.noteTitle || text}]]`;
  } else if (linkMark?.attrs?.href) {
    out = `[${out}](${linkMark.attrs.href})`;
  }
  return out;
}

function serializeInline(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (!node) return '';
      if (node.type === 'text') return serializeMarks(node.text || '', node.marks);
      if (node.type === 'hardBreak') return '  \n';
      if (node.type === 'image' && node.attrs?.src) {
        return `![${String(node.attrs.alt || '').replace(/\]/g, '\\]')}](${node.attrs.src})`;
      }
      if (Array.isArray(node.content)) return serializeInline(node.content);
      return '';
    })
    .join('');
}

function fenceCode(code, lang = '') {
  const matches = String(code).match(/`{3,}/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  const safeLang = String(lang || '').trim().replace(/\s+/g, '');
  const body = String(code).replace(/\n$/, '');
  return `${fence}${safeLang}\n${body}\n${fence}`;
}

function prefixLines(text, prefix) {
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? `${prefix}${line}` : prefix.trimEnd()))
    .join('\n');
}

function calloutKind(icon) {
  const key = String(icon || '').toLowerCase();
  if (key === 'info') return 'NOTE';
  if (key === 'alerttriangle') return 'WARNING';
  if (key === 'xcircle') return 'CAUTION';
  if (['star', 'rocket', 'shieldcheck', 'flame'].includes(key)) return 'IMPORTANT';
  return 'TIP';
}

function serializeList(node, indent, ordered, task) {
  const start = Number(node.attrs?.start) || 1;
  return (node.content || [])
    .map((item, idx) => {
      const marker = task ? (item.attrs?.checked ? '- [x] ' : '- [ ] ') : ordered ? `${start + idx}. ` : '- ';
      const children = item.content || [];
      const chunks = [];
      let wroteFirst = false;
      for (const child of children) {
        if (child.type === 'paragraph') {
          const text = serializeInline(child.content);
          if (!wroteFirst) {
            chunks.push(`${indent}${marker}${text}`);
            wroteFirst = true;
          } else {
            chunks.push(`${indent}  ${text}`);
          }
        } else if (child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList') {
          if (!wroteFirst) {
            chunks.push(`${indent}${marker}`);
            wroteFirst = true;
          }
          chunks.push(
            serializeList(child, `${indent}  `, child.type === 'orderedList', child.type === 'taskList'),
          );
        } else {
          if (!wroteFirst) {
            chunks.push(`${indent}${marker}`);
            wroteFirst = true;
          }
          chunks.push(prefixLines(serializeBlock(child), `${indent}  `));
        }
      }
      return chunks.join('\n');
    })
    .join('\n');
}

function serializeTable(node) {
  const rows = node.content || [];
  if (!rows.length) return '';
  const matrix = rows.map((row) => {
    const cells = [];
    for (const cell of row.content || []) {
      const raw = (cell.content || [])
        .map((block) => (block.type === 'paragraph' ? serializeInline(block.content) : serializeBlock(block)))
        .filter(Boolean)
        .join('<br>');
      const clean = raw.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
      const span = Math.max(1, Number(cell.attrs?.colspan) || 1);
      cells.push(clean);
      for (let extra = 1; extra < span; extra++) cells.push('');
    }
    return cells;
  });
  const cols = Math.max(1, ...matrix.map((r) => r.length));
  const pad = (r) => {
    const next = [...r];
    while (next.length < cols) next.push('');
    return `| ${next.join(' | ')} |`;
  };
  const header = pad(matrix[0]);
  const sep = `| ${Array(cols).fill('---').join(' | ')} |`;
  const body = matrix.slice(1).map(pad);
  return [header, sep, ...body].join('\n');
}

function serializeBlock(node) {
  if (!node || typeof node !== 'object') return '';
  const attrs = node.attrs || {};

  switch (node.type) {
    case 'paragraph':
      return serializeInline(node.content);

    case 'heading': {
      const level = Math.max(1, Math.min(3, Number(attrs.level) || 2));
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }

    case 'horizontalRule':
      return '---';

    case 'blockquote': {
      const body = (node.content || []).map(serializeBlock).filter(Boolean).join('\n\n');
      return prefixLines(body, '> ');
    }

    case 'codeBlock': {
      const code = (node.content || []).map((c) => c?.text || '').join('');
      return fenceCode(code, attrs.language || '');
    }

    case 'bulletList':
      return serializeList(node, '', false, false);

    case 'orderedList':
      return serializeList(node, '', true, false);

    case 'taskList':
      return serializeList(node, '', false, true);

    case 'table':
      return serializeTable(node);

    case 'callout': {
      const kind = calloutKind(attrs.icon || attrs.emoji);
      const body = (node.content || []).map(serializeBlock).filter(Boolean).join('\n\n');
      return prefixLines(`[!${kind}]\n${body}`, '> ');
    }

    case 'toggle': {
      const [first, ...rest] = node.content || [];
      const titleText = first ? serializeInline(first.content) : 'Details';
      const summary = first?.type === 'heading'
        ? `<h${Math.max(1, Math.min(3, Number(first.attrs?.level) || 3))}>${titleText}</h${Math.max(1, Math.min(3, Number(first.attrs?.level) || 3))}>`
        : titleText;
      const body = rest.map(serializeBlock).filter(Boolean).join('\n\n');
      return `<details${attrs.open ? ' open' : ''}>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;
    }

    case 'noteLayout':
      return (node.content || [])
        .map((slot) => (slot.content || []).map(serializeBlock).filter(Boolean).join('\n\n'))
        .filter(Boolean)
        .join('\n\n');

    case 'noteTabs':
      return (node.content || [])
        .map((panel) => {
          const title = panel?.attrs?.title || 'Tab';
          const body = (panel?.content || []).map(serializeBlock).filter(Boolean).join('\n\n');
          return `### ${title}\n\n${body}`;
        })
        .join('\n\n');

    case 'image':
      if (!/^https:\/\//i.test(attrs.src || '')) {
        return `> [!TIP]\n> Insert image: ${attrs.alt || 'image'}`;
      }
      return attrs.caption
        ? `![${attrs.alt || ''}](${attrs.src} "${String(attrs.caption).replace(/"/g, '\\"')}")`
        : `![${attrs.alt || ''}](${attrs.src})`;

    case 'video':
      return `> [!NOTE]\n> Video embed: [${attrs.caption || 'Watch video'}](${attrs.src || ''})`;

    case 'sqlCell': {
      const mode = attrs.viewMode || 'table';
      const desc =
        mode === 'kpi'
          ? `MemoLab KPI Card (${attrs.kpiConfig?.title || attrs.kpiConfig?.valueColumn || 'Metric'}) from \`${attrs.sourceQueryName || attrs.queryName || 'query'}\``
          : mode === 'chart'
            ? `MemoLab Chart (${attrs.chartType || 'bar'}): ${attrs.chartTitle || attrs.xAxis || 'Chart'} from \`${attrs.sourceQueryName || attrs.queryName || 'query'}\``
            : `MemoLab SQL Cell (\`${attrs.queryName || attrs.sourceQueryName || 'local-duckdb'}\`)`;
      const parts = [`> [!NOTE]\n> ${desc}`];
      if (attrs.sql) parts.push(fenceCode(attrs.sql, 'sql'));
      return parts.join('\n\n');
    }

    case 'noteFilter':
      return `> [!NOTE]\n> MemoLab Page Filter (\`${attrs.controlType || 'dropdown'}\`): **${attrs.label || attrs.filterName}** on \`${attrs.sourceQueryName}.${attrs.column}\``;

    case 'pythonCell': {
      const parts = [`> [!NOTE]\n> MemoLab Python Cell (Pyodide): **${attrs.title || 'Python'}**`];
      if (attrs.code) parts.push(fenceCode(attrs.code, 'python'));
      return parts.join('\n\n');
    }

    default:
      return '';
  }
}

export function tiptapDocToMarkdown(doc, title) {
  const safeTitle = String(title || 'Untitled').replace(/"/g, '\\"');
  const blocks = (doc?.content || []).map(serializeBlock).filter(Boolean);
  return [
    '---',
    `title: "${safeTitle}"`,
    '---',
    '',
    `# ${title || 'Untitled'}`,
    '',
    blocks.join('\n\n'),
    '',
  ].join('\n');
}
