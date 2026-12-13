#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { chmod, copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  escapeHtml,
  tiptapDocToClipboardHtml,
  tiptapDocToPreviewHtml,
  tiptapNodesToClipboardHtml,
} from './tiptap-to-memolab-html.mjs';
import { tiptapDocToMarkdown } from './tiptap-to-markdown.mjs';
import {
  LIMITS,
  sanitizeTableIdentifier,
  validateFolder,
  validateNoteDocument,
  validatePortfolioDraftShape,
} from './validate-memolab-folder.mjs';

const BLOCK_ID_TYPES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem',
  'tableRow', 'tableCell', 'tableHeader', 'image', 'video', 'horizontalRule',
  'table', 'bulletList', 'orderedList', 'taskList', 'callout', 'toggle',
  'datasetCard', 'sqlCell', 'noteFilter', 'pythonCell', 'artifact', 'importedResult',
  'dashboardEmbed', 'noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot',
]);

const ALLOWED_PORTFOLIO_META_KEYS = new Set([
  'tags', 'languages', 'technologies', 'githubLink', 'demoUrl', 'projectName',
  'role', 'period', 'status', 'category', 'readingFont', 'reproducibility',
  'resources', 'featured', 'listed',
]);

function slugify(value) {
  return String(value || 'memo')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'memo';
}

function sanitizeFilename(name) {
  const clean = basename(String(name || 'file')).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'file';
}

function attachBlockIds(doc) {
  const seen = new Set();
  function visit(node) {
    if (!node || typeof node !== 'object') return node;
    const next = { ...node };
    if (BLOCK_ID_TYPES.has(next.type)) {
      let id = next.attrs?.blockId;
      if (!id || typeof id !== 'string' || seen.has(id)) {
        id = `block_${randomUUID()}`;
      }
      seen.add(id);
      next.attrs = { ...(next.attrs || {}), blockId: id };
    }
    if (Array.isArray(next.content)) next.content = next.content.map(visit);
    return next;
  }
  return visit(doc);
}

function collectComponentBadges(doc) {
  const found = new Set();
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'noteLayout': found.add(`Layout:${node.attrs?.preset || 'columns'}`); break;
      case 'noteTabs': found.add('Tabs'); break;
      case 'toggle': found.add('Expandable Cards'); break;
      case 'callout': found.add('Callouts'); break;
      case 'sqlCell':
        if (node.attrs?.viewMode === 'kpi') found.add('KPI Cards');
        else if (node.attrs?.viewMode === 'chart') found.add(`Chart:${node.attrs?.chartType || 'bar'}`);
        else found.add('DuckDB SQL');
        break;
      case 'noteFilter': found.add('Page Filters'); break;
      case 'pythonCell': found.add('Pyodide Python'); break;
      case 'table': found.add('Tables'); break;
      case 'taskList': found.add('Checklists'); break;
      case 'video': found.add('Video'); break;
      default: break;
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  }
  walk(doc);
  return [...found];
}

function cleanPortableMarks(marks) {
  if (!Array.isArray(marks)) return undefined;
  const kept = [];
  for (const mark of marks) {
    if (!mark) continue;
    if (['bold', 'italic', 'code'].includes(mark.type)) {
      kept.push({ type: mark.type });
    } else if (mark.type === 'link' && /^https:\/\//i.test(mark.attrs?.href || '')) {
      kept.push({ type: 'link', attrs: { href: mark.attrs.href } });
    }
  }
  return kept.length ? kept : undefined;
}

function projectPortableInline(nodes) {
  if (!Array.isArray(nodes)) return [];
  const out = [];
  for (const node of nodes) {
    if (!node) continue;
    if (node.type === 'text' && node.text) {
      const marks = cleanPortableMarks(node.marks);
      out.push({ type: 'text', text: node.text, ...(marks ? { marks } : {}) });
    } else if (node.type === 'hardBreak') {
      out.push({ type: 'hardBreak' });
    }
  }
  return out;
}

function makePortableParagraph(text, marks) {
  if (!text) return { type: 'paragraph' };
  return {
    type: 'paragraph',
    content: [{ type: 'text', text, ...(marks ? { marks } : {}) }],
  };
}

function projectPortableBlocks(nodes) {
  const out = [];
  for (const node of nodes || []) {
    if (!node || typeof node !== 'object') continue;
    const attrs = node.attrs || {};

    switch (node.type) {
      case 'paragraph': {
        const inline = projectPortableInline(node.content);
        out.push(inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' });
        break;
      }
      case 'heading': {
        const level = Number(attrs.level) === 3 ? 3 : 2;
        const inline = projectPortableInline(node.content);
        out.push(inline.length ? { type: 'heading', attrs: { level }, content: inline } : { type: 'heading', attrs: { level } });
        break;
      }
      case 'bulletList':
      case 'orderedList': {
        const items = (node.content || []).map((li) => ({
          type: 'listItem',
          content: projectPortableBlocks(li?.content || []),
        }));
        if (items.length) {
          const validStart = Number.isInteger(attrs.start) && attrs.start >= 1 && attrs.start <= 9999;
          out.push({
            type: node.type,
            ...(node.type === 'orderedList' && validStart ? { attrs: { start: attrs.start } } : {}),
            content: items,
          });
        }
        break;
      }
      case 'taskList': {
        const items = (node.content || []).map((ti) => {
          const prefix = ti?.attrs?.checked ? '[x] ' : '[ ] ';
          const inner = projectPortableBlocks(ti?.content || []);
          if (inner[0]?.type === 'paragraph') {
            inner[0] = {
              type: 'paragraph',
              content: [{ type: 'text', text: prefix }, ...(inner[0].content || [])],
            };
          } else {
            inner.unshift(makePortableParagraph(prefix.trim()));
          }
          return { type: 'listItem', content: inner };
        });
        if (items.length) out.push({ type: 'bulletList', content: items });
        break;
      }
      case 'codeBlock': {
        const language = /^[\w+-]{1,32}$/.test(attrs.language || '') ? attrs.language : 'plaintext';
        const code = (node.content || []).map((c) => c?.text || '').join('');
        out.push({
          type: 'codeBlock',
          attrs: { language },
          ...(code ? { content: [{ type: 'text', text: code }] } : {}),
        });
        break;
      }
      case 'table': {
        const rows = (node.content || []).map((row) => {
          const cells = [];
          for (const cell of row?.content || []) {
            const cellType = cell?.type === 'tableHeader' ? 'tableHeader' : 'tableCell';
            cells.push({ type: cellType, content: projectPortableBlocks(cell?.content || []) });
            const extraCols = Math.max(0, (Number(cell?.attrs?.colspan) || 1) - 1);
            for (let i = 0; i < extraCols; i++) {
              cells.push({ type: cellType, content: [{ type: 'paragraph' }] });
            }
          }
          return { type: 'tableRow', content: cells };
        });
        if (rows.length) out.push({ type: 'table', content: rows });
        break;
      }
      case 'image':
        if (/^https:\/\//i.test(attrs.src || '')) {
          const alt = String(attrs.alt || attrs.caption || 'Image').trim().slice(0, 500) || 'Image';
          const caption = typeof attrs.caption === 'string' && attrs.caption.trim() ? attrs.caption.trim().slice(0, 500) : undefined;
          out.push({
            type: 'image',
            attrs: {
              src: attrs.src,
              alt,
              ...(caption ? { caption } : {}),
            },
          });
        }
        break;
      case 'callout':
      case 'blockquote':
        out.push(...projectPortableBlocks(node.content || []));
        break;
      case 'toggle': {
        const [first, ...rest] = node.content || [];
        const titleInline = projectPortableInline(first?.content || []);
        if (titleInline.length) out.push({ type: 'heading', attrs: { level: 3 }, content: titleInline });
        out.push(...projectPortableBlocks(rest));
        break;
      }
      case 'noteLayout':
        for (const slot of node.content || []) {
          out.push(...projectPortableBlocks(slot?.content || []));
        }
        break;
      case 'noteTabs':
        for (const panel of node.content || []) {
          if (panel?.attrs?.title) {
            out.push({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: String(panel.attrs.title) }] });
          }
          out.push(...projectPortableBlocks(panel?.content || []));
        }
        break;
      case 'sqlCell':
        if (attrs.sql) {
          out.push(makePortableParagraph(`SQL Query (${attrs.queryName || attrs.sourceQueryName || 'DuckDB'}):`, [{ type: 'bold' }]));
          out.push({ type: 'codeBlock', attrs: { language: 'sql' }, content: [{ type: 'text', text: attrs.sql }] });
        }
        break;
      case 'pythonCell':
        if (attrs.code) {
          out.push(makePortableParagraph(`Python (${attrs.title || 'Pyodide Cell'}):`, [{ type: 'bold' }]));
          out.push({ type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: attrs.code }] });
        }
        break;
      case 'video':
        if (/^https:\/\//i.test(attrs.src || '')) {
          out.push({
            type: 'paragraph',
            content: [
              { type: 'text', text: attrs.caption ? `${attrs.caption}: ` : 'Video demo: ' },
              { type: 'text', text: attrs.src, marks: [{ type: 'link', attrs: { href: attrs.src } }] },
            ],
          });
        }
        break;
      default:
        break;
    }
  }
  return out.length ? out : [{ type: 'paragraph' }];
}

function buildPortablePortfolioDraft(spec, docForPortfolio) {
  const slug = spec.portfolio?.slug || slugify(spec.title);
  const summary = spec.portfolio?.summary;
  if (!summary || typeof summary !== 'string') {
    throw new Error('Portfolio mode requires spec.portfolio.summary.');
  }
  const rawMeta = spec.portfolio?.metadata || {};
  const metadata = {};
  for (const [k, v] of Object.entries(rawMeta)) {
    if (ALLOWED_PORTFOLIO_META_KEYS.has(k) && v !== undefined) {
      metadata[k] = v;
    }
  }
  const projectedDoc = spec.portfolioDocument
    ? spec.portfolioDocument
    : { type: 'doc', content: projectPortableBlocks(docForPortfolio.content) };

  const draft = {
    formatVersion: 1,
    title: spec.title,
    document: projectedDoc,
    portfolio: {
      slug,
      summary,
      ...(spec.portfolio?.coverUrl ? { coverUrl: spec.portfolio.coverUrl } : {}),
      metadata,
    },
  };
  validatePortfolioDraftShape(draft);
  return draft;
}

function splitSections(doc, title) {
  const sections = [];
  let current = { title: 'Introduction', nodes: [] };
  for (const node of doc.content || []) {
    if (node.type === 'heading' && Number(node.attrs?.level) === 2) {
      if (current.nodes.length > 0) sections.push(current);
      const headingText = (node.content || []).map((c) => c?.text || '').join('').trim() || 'Section';
      current = { title: headingText, nodes: [node] };
    } else {
      current.nodes.push(node);
    }
  }
  if (current.nodes.length > 0) sections.push(current);

  return sections.map((sec) => ({
    title: sec.title,
    html: tiptapNodesToClipboardHtml(sec.nodes),
    markdown: tiptapDocToMarkdown({ type: 'doc', content: sec.nodes }, title),
  }));
}

function renderInteractivePreviewWithSectionBars(doc) {
  const sections = [];
  let current = { title: 'Introduction', nodes: [], hasH2: false };
  for (const node of doc.content || []) {
    if (node.type === 'heading' && Number(node.attrs?.level) === 2) {
      if (current.nodes.length > 0) sections.push(current);
      const headingText = (node.content || []).map((c) => c?.text || '').join('').trim() || 'Section';
      current = { title: headingText, nodes: [node], hasH2: true };
    } else {
      current.nodes.push(node);
    }
  }
  if (current.nodes.length > 0) sections.push(current);

  return sections
    .map((sec, idx) => {
      if (!sec.hasH2) {
        return tiptapDocToPreviewHtml({ type: 'doc', content: sec.nodes });
      }
      const [h2, ...rest] = sec.nodes;
      const h2Html = tiptapDocToPreviewHtml({ type: 'doc', content: [h2] });
      const restHtml = tiptapDocToPreviewHtml({ type: 'doc', content: rest });
      return `<div class="section-copy-bar">${h2Html}<button type="button" class="section-copy-btn" data-copy-section="${idx}">Copy Section</button></div>${restHtml}`;
    })
    .join('');
}

async function findGitRoot(startDir) {
  let cur = resolve(startDir);
  while (true) {
    try {
      await stat(join(cur, '.git'));
      return cur;
    } catch {}
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function isInsideDir(target, parent) {
  const rel = relative(resolve(parent), resolve(target));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function resolveNewOutputDir(requestedOut, slug) {
  if (requestedOut) {
    const abs = resolve(requestedOut);
    try {
      const existing = await readdir(abs);
      if (existing.length > 0) {
        const err = new Error(`Refusing to overwrite non-empty directory: ${abs}`);
        err.code = 'EEXIST';
        throw err;
      }
    } catch (err) {
      if (err.code === 'ENOTDIR') {
        const fileErr = new Error(`Output path exists as a file: ${abs}`);
        fileErr.code = 'EEXIST';
        throw fileErr;
      }
      if (err.code !== 'ENOENT') throw err;
    }
    return abs;
  }

  const today = new Date().toISOString().slice(0, 10);
  const baseDir = join(homedir(), 'Documents', 'MemoLab-Drop');
  await mkdir(baseDir, { recursive: true });
  for (let n = 1; n < 1000; n++) {
    const suffix = n === 1 ? '' : `-${n}`;
    const candidate = join(baseDir, `${slug}-${today}${suffix}`);
    try {
      await stat(candidate);
    } catch (err) {
      if (err.code === 'ENOENT') return candidate;
    }
  }
  throw new Error('Could not find an unused output directory name.');
}

function buildStartHereMarkdown({ title, mode, stagedDatasets, stagedImages, stagedAttachments, hasPortfolioDraft, badges }) {
  const lines = [
    `# Move & Paste Guide: ${title}`,
    '',
    `Generated for **MemoLab** (${mode} mode). Active components in this package: ${badges.length ? badges.map((b) => `\`${b}\``).join(', ') : '`Standard Rich Text`'}.`,
    '',
    '## Step 1 — Stage Local Files First (If Listed Below)',
    '',
  ];

  if (!stagedDatasets.length && !stagedImages.length && !stagedAttachments.length) {
    lines.push('No local files need uploading first — jump straight to **Step 2**!');
  } else {
    if (stagedDatasets.length) {
      lines.push('### Datasets (Drop & Click "Import for analysis" Before Running SQL / Python)');
      for (const ds of stagedDatasets) {
        lines.push(`- Drag \`datasets/${ds.targetName}\` onto your MemoLab page and choose **Import for analysis** (not *Attach for readers*) -> loads table \`"${ds.tableName || basename(ds.targetName, extname(ds.targetName))}"\`. Or paste first and click the inline **Import** button on any SQL cell.`);
      }
      lines.push('');
    }
    if (stagedImages.length) {
      lines.push('### Images (Drop at Numbered Markers After Pasting)');
      for (const img of stagedImages) {
        lines.push(`- \`images/${img.targetName}\` -> ${img.section || 'Body'}${img.alt ? ` (Alt: "${img.alt}")` : ''}`);
      }
      lines.push('');
    }
    if (stagedAttachments.length) {
      lines.push('### Notebooks & Attachments (Drop onto Page)');
      for (const att of stagedAttachments) {
        lines.push(`- \`attachments/${att.targetName}\`${att.note ? ` — ${att.note}` : ''}`);
      }
      lines.push('');
    }
  }

  lines.push(
    '## Step 2 — Paste All Native MemoLab Components (`Cmd+V`)',
    '',
    '### Option A: Visual Bridge (Recommended)',
    '1. Open `00-COPY-TO-MEMOLAB.html` in your browser.',
    '2. Click **Copy Entire Memo for MemoLab** (or click **Copy Section** on any individual `H2` section).',
    '3. In MemoLab, click an **empty top-level line** of your page (outside any list, callout, toggle, or tab) and press **`Cmd+V`**.',
    '   - This preserves `noteTabs`, `noteLayout` (`columns-2` / `columns-3` / `bento`), expandable `toggle` cards, `callout` blocks, DuckDB `sqlCell`s, all BI charts, KPIs, `noteFilter` controls, `pythonCell`s, merged tables, typography, and videos.',
    '4. Click **Run All** in MemoLab to execute DuckDB SQL and Pyodide Python cells.',
    '',
    '### Option B: macOS Terminal Clipboard Helper',
    'Run `./copy-to-clipboard.sh` from inside this folder, then press **`Cmd+V`** onto an empty top-level line in MemoLab.',
    '',
    '## Step 3 — Fallbacks & Portfolio Settings',
    '',
    '- **Markdown fallback**: `02-memo.md` works with MemoLab **Import Markdown (.md)…** (keeps headings, callouts, `<details>` expandable cards, tables, and code blocks, without layouts/tabs/interactive SQL/Python cells).',
  );

  if (hasPortfolioDraft) {
    lines.push(
      '- **Portfolio settings**: Copy the fields from `04-portfolio-settings.md` into MemoLab **Publish / Portfolio settings**, OR import `03-portfolio-draft.noteslab.json` first via **Import portfolio draft…** to prefill Portfolio settings, clear the body, and paste `00-COPY-TO-MEMOLAB.html` for the full interactive memo.',
    );
  }

  lines.push(
    '',
    '> Do **not** upload or paste `_private/verification-log.md` — it contains internal review citations only.',
    '',
  );
  return lines.join('\n');
}

function buildPortfolioSettingsMarkdown(draft) {
  const m = draft.portfolio.metadata || {};
  const lines = [
    '# MemoLab Portfolio Settings (Copy-Paste Reference)',
    '',
    `- **Title**: ${draft.title}`,
    `- **Slug**: \`${draft.portfolio.slug}\` (\`/projects/${draft.portfolio.slug}\`)`,
    `- **Summary**: ${draft.portfolio.summary}`,
  ];
  if (m.category) lines.push(`- **Category**: \`${m.category}\``);
  if (m.readingFont) lines.push(`- **Reading Font**: \`${m.readingFont}\``);
  if (m.languages?.length) lines.push(`- **Languages**: ${m.languages.join(', ')}`);
  if (m.technologies?.length) lines.push(`- **Technologies**: ${m.technologies.join(', ')}`);
  if (m.tags?.length) lines.push(`- **Tags**: ${m.tags.join(', ')}`);
  if (m.role) lines.push(`- **Role**: ${m.role}`);
  if (m.period) lines.push(`- **Period**: ${m.period}`);
  if (m.status) lines.push(`- **Status**: ${m.status}`);
  if (m.githubLink) lines.push(`- **GitHub**: ${m.githubLink}`);
  if (m.demoUrl) lines.push(`- **Live Demo**: ${m.demoUrl}`);
  if (draft.portfolio.coverUrl) lines.push(`- **Cover URL**: ${draft.portfolio.coverUrl}`);
  if (m.reproducibility) {
    lines.push('', '## Reproducibility Instructions', '', m.reproducibility);
  }
  lines.push('');
  return lines.join('\n');
}

function buildMacClipboardScript() {
  return `#!/bin/zsh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
HTML_FILE="$DIR/00-COPY-TO-MEMOLAB.html"

if [ ! -f "$HTML_FILE" ]; then
  echo "Missing $HTML_FILE" >&2
  exit 1
fi

osascript -l JavaScript - "$HTML_FILE" <<'JXA'
ObjC.import('Foundation');
ObjC.import('AppKit');

function run(argv) {
  const path = argv[0];
  const raw = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  if (!raw) throw new Error('Could not read ' + path);
  const htmlDoc = ObjC.unwrap(raw);
  const markerStart = '<script type="application/json" id="memolab-payload">';
  const startIdx = htmlDoc.indexOf(markerStart);
  if (startIdx === -1) throw new Error('Payload script tag not found');
  const jsonStart = startIdx + markerStart.length;
  const endIdx = htmlDoc.indexOf('<\\/script>', jsonStart);
  if (endIdx === -1) throw new Error('Payload closing script tag not found');
  const payload = JSON.parse(htmlDoc.slice(jsonStart, endIdx).replace(/<\\\\\\/script/g, '</script'));

  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  pb.setStringForType($(payload.fullHtml), $.NSPasteboardTypeHTML);
  pb.setStringForType($(payload.fullMarkdown), $.NSPasteboardTypeString);
  return 'Copied MemoLab HTML + Markdown fallback to macOS clipboard.';
}
JXA
`;
}

export async function packMemolab(specPath, requestedOut, options = {}) {
  const absSpec = resolve(specPath);
  const specDir = dirname(absSpec);
  const spec = JSON.parse(await readFile(absSpec, 'utf8'));

  if (!spec || typeof spec !== 'object') throw new Error('Input spec must be a JSON object.');
  if (!spec.title || typeof spec.title !== 'string') throw new Error('spec.title is required.');
  if (!spec.document || spec.document.type !== 'doc') throw new Error('spec.document must be a TipTap doc.');

  const mode = spec.mode || 'portfolio';
  const slug = slugify(spec.portfolio?.slug || spec.title);

  // Validate input document before touching disk
  validateNoteDocument(spec.document);

  // Build & validate portable portfolio draft before touching disk when mode === 'portfolio'
  let portfolioDraft = null;
  if (mode === 'portfolio' || spec.portfolio?.summary) {
    portfolioDraft = buildPortablePortfolioDraft(spec, spec.document);
  }

  // Verify staged asset sources upfront
  const assetGroups = [
    { list: spec.datasets || [], folder: 'datasets', maxBytes: null },
    { list: spec.images || [], folder: 'images', maxBytes: LIMITS.MAX_IMAGE_BYTES },
    { list: spec.attachments || [], folder: 'attachments', maxBytes: null },
  ];
  for (const group of assetGroups) {
    for (const item of group.list) {
      const srcPath = resolve(specDir, item.source);
      const st = await stat(srcPath);
      if (!st.isFile()) throw new Error(`Asset is not a file: ${item.source}`);
      if (group.maxBytes && st.size > group.maxBytes) {
        throw new Error(`Image ${item.source} exceeds 5 MiB limit (${st.size} bytes).`);
      }
    }
  }

  const outDir = await resolveNewOutputDir(requestedOut, slug);
  const repoRoot = options.sourceRepo
    ? await findGitRoot(options.sourceRepo) || resolve(options.sourceRepo)
    : await findGitRoot(specDir) || await findGitRoot(process.cwd());

  if (!options.allowInRepo && repoRoot && isInsideDir(outDir, repoRoot)) {
    throw new Error(`Refusing to create MemoLab drop folder inside source repository (${repoRoot}). Pass a path outside the repo or omit output-dir to use ~/Documents/MemoLab-Drop/.`);
  }

  await mkdir(outDir, { recursive: true });

  try {
    const docWithIds = attachBlockIds(spec.document);
    const clipboardHtml = tiptapDocToClipboardHtml(docWithIds);
    const markdownText = tiptapDocToMarkdown(docWithIds, spec.title);
    const sections = splitSections(docWithIds, spec.title);
    const previewHtml = renderInteractivePreviewWithSectionBars(docWithIds);
    const badges = collectComponentBadges(docWithIds);

    const stagedDatasets = [];
    const stagedImages = [];
    const stagedAttachments = [];

    for (const [group, targetList] of [
      [spec.datasets || [], stagedDatasets],
      [spec.images || [], stagedImages],
      [spec.attachments || [], stagedAttachments],
    ]) {
      const folderName =
        group === (spec.datasets || []) ? 'datasets' : group === (spec.images || []) ? 'images' : 'attachments';
      if (!group.length) continue;
      await mkdir(join(outDir, folderName), { recursive: true });
      for (const item of group) {
        const srcPath = resolve(specDir, item.source);
        const defaultName = folderName === 'datasets' && item.tableName
          ? `${sanitizeTableIdentifier(item.tableName)}${extname(srcPath)}`
          : basename(srcPath);
        const targetName = sanitizeFilename(item.targetName || defaultName);
        await copyFile(srcPath, join(outDir, folderName, targetName));
        targetList.push({ ...item, targetName });
      }
    }

    const shellTemplatePath = new URL('../assets/copy-bridge-shell.html', import.meta.url);
    const shellTemplate = await readFile(shellTemplatePath, 'utf8');
    const safePayloadJson = JSON.stringify({
      fullHtml: clipboardHtml,
      fullMarkdown: markdownText,
      sections,
    }).replace(/<\/script/gi, '<\\/script');

    const stagedNoteParts = [];
    if (stagedDatasets.length) stagedNoteParts.push(`Drop <code>datasets/</code> (${stagedDatasets.map((d) => escapeHtml(d.targetName)).join(', ')}) into MemoLab and click <strong>Import for analysis</strong> (or paste first and click the inline <strong>Import</strong> button on any SQL cell).`);
    if (stagedImages.length) stagedNoteParts.push(`Drop <code>images/</code> (${stagedImages.length} file${stagedImages.length > 1 ? 's' : ''}) at numbered markers after pasting.`);
    if (stagedAttachments.length) stagedNoteParts.push(`Drop <code>attachments/</code> (${stagedAttachments.length} file${stagedAttachments.length > 1 ? 's' : ''}) onto the MemoLab page.`);

    const copyBridgeHtml = shellTemplate
      .replaceAll('__PAGE_TITLE__', () => escapeHtml(spec.title))
      .replace('__BADGE_PILLS__', () => badges.map((b) => `<span class="pill">${escapeHtml(b)}</span>`).join(''))
      .replace('__STAGED_FILES_NOTE__', () => (stagedNoteParts.length ? `<li>${stagedNoteParts.join(' ')}</li>` : ''))
      .replace('__PREVIEW_HTML__', () => previewHtml)
      .replace('__PAYLOAD_JSON__', () => safePayloadJson);

    await writeFile(join(outDir, '00-COPY-TO-MEMOLAB.html'), copyBridgeHtml, 'utf8');
    await writeFile(join(outDir, '01-memolab-document.json'), JSON.stringify(docWithIds, null, 2) + '\n', 'utf8');
    await writeFile(join(outDir, '02-memo.md'), markdownText, 'utf8');
    await writeFile(
      join(outDir, '00-START-HERE.md'),
      buildStartHereMarkdown({
        title: spec.title,
        mode,
        stagedDatasets,
        stagedImages,
        stagedAttachments,
        hasPortfolioDraft: Boolean(portfolioDraft),
        badges,
      }),
      'utf8',
    );

    if (portfolioDraft) {
      await writeFile(join(outDir, '03-portfolio-draft.noteslab.json'), JSON.stringify(portfolioDraft, null, 2) + '\n', 'utf8');
      await writeFile(join(outDir, '04-portfolio-settings.md'), buildPortfolioSettingsMarkdown(portfolioDraft), 'utf8');
    }

    const clipScriptPath = join(outDir, 'copy-to-clipboard.sh');
    await writeFile(clipScriptPath, buildMacClipboardScript(), 'utf8');
    await chmod(clipScriptPath, 0o755);

    await mkdir(join(outDir, '_private'), { recursive: true });
    const verificationLines = [
      '# Verification Log (DO NOT PASTE OR UPLOAD TO MEMOLAB)',
      '',
      `- **Title**: ${spec.title}`,
      `- **Mode**: ${mode}`,
      `- **Generated At**: ${new Date().toISOString()}`,
      ...(spec.revision ? [`- **Reviewed Revision / State**: ${spec.revision}`] : []),
      '',
      '## Verification Notes & Evidence',
      '',
      ...(Array.isArray(spec.verificationNotes) && spec.verificationNotes.length
        ? spec.verificationNotes.map((n) => `- ${n}`)
        : ['- No verification notes recorded in input spec.']),
      '',
    ];
    await writeFile(join(outDir, '_private', 'verification-log.md'), verificationLines.join('\n'), 'utf8');

    const validation = await validateFolder(outDir);
    if (!validation.ok) {
      throw new Error(`Generated folder failed MemoLab validation:\n${validation.errors.join('\n')}`);
    }

    return { outDir, badges, warnings: validation.warnings };
  } catch (err) {
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

function parseCliArgs(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--allow-in-repo') opts.allowInRepo = true;
    else if (a === '--source-repo') opts.sourceRepo = argv[++i];
    else args.push(a);
  }
  return { specPath: args[0], outDir: args[1], opts };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isCli) {
  const { specPath, outDir, opts } = parseCliArgs(process.argv.slice(2));
  if (!specPath) {
    console.error('Usage: pack-memolab.mjs <spec.json> [new-output-dir] [--source-repo <path>] [--allow-in-repo]');
    process.exit(1);
  }
  try {
    const res = await packMemolab(specPath, outDir, opts);
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
