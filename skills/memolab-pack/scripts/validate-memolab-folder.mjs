#!/usr/bin/env node
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LIMITS = Object.freeze({
  MAX_NOTE_DOCUMENT_BYTES: 2 * 1024 * 1024,
  MAX_NOTE_AUTHORED_BYTES: 256 * 1024,
  MAX_NODES: 2000,
  MAX_DEPTH: 30,
  MAX_MARKDOWN_BYTES: 512 * 1024,
  MAX_PORTFOLIO_DRAFT_BYTES: 512 * 1024,
  MAX_IMAGE_BYTES: 5 * 1024 * 1024,
  MAX_TAB_TITLE: 80,
});

const VALID_NODES = new Set([
  'doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem',
  'taskList', 'taskItem', 'blockquote', 'codeBlock', 'hardBreak', 'horizontalRule',
  'image', 'video', 'table', 'tableRow', 'tableCell', 'tableHeader', 'callout', 'toggle',
  'datasetCard', 'sqlCell', 'noteFilter', 'pythonCell', 'artifact', 'importedResult',
  'dashboardEmbed', 'noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot',
]);

const VALID_MARKS = new Set([
  'bold', 'italic', 'strike', 'code', 'underline', 'highlight', 'link', 'noteLink', 'textStyle',
]);

const VALID_LAYOUT_PRESETS = Object.freeze({ 'columns-2': 2, 'columns-3': 3, bento: 3 });
const VALID_SQL_SOURCE_KINDS = new Set(['local-duckdb', 'connection', 'data-project-view', 'data-project', 'note-query']);
const VALID_SQL_CHART_TYPES = new Set([
  'table', 'bar', 'grouped-bar', 'stacked-bar', 'horizontal-bar', 'line',
  'area', 'pie', 'scatter', 'bubble', 'histogram', 'funnel', 'heatmap',
]);
const VALID_SQL_VIEW_MODES = new Set(['table', 'chart', 'kpi']);
const VALID_WIDTHS = new Set(['full', '1/2', '1/3']);
const VALID_FILTER_TYPES = new Set(['dropdown', 'button-group', 'date-range', 'slider']);
const VALID_PORTFOLIO_CATEGORIES = new Set(['analytics', 'data-engineering', 'machine-learning', 'software']);
const VALID_READING_FONTS = new Set(['portfolio-default', 'sans', 'serif', 'inter', 'lora']);
const VALID_RESOURCE_TYPES = new Set(['notebook', 'dashboard', 'dataset', 'documentation', 'reproducibility']);

const QUERY_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;
const SAFE_FONT_SIZE_RE = /^\d+(\.\d+)?(px|pt|em|rem|%)$/;
const SAFE_COLOR_RE = /^(#[\da-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i;
const SAFE_URL_RE = /^(https?:\/\/|\/[^/]|#|mailto:)/i;
const SAFE_IMAGE_URL_RE = /^(https?:\/\/|\/[^/]|data:image\/(png|jpe?g|gif|webp);base64,)/i;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const ALLOWED_DUCKDB_ROOTS = new Set([
  'select', 'with', 'pivot', 'unpivot', 'summarize', 'describe', 'desc', 'show', 'from',
]);
const SQL_RESERVED_IDENTIFIERS = new Set([
  'select', 'from', 'where', 'join', 'inner', 'left', 'right', 'full', 'outer', 'cross',
  'on', 'using', 'group', 'by', 'order', 'having', 'limit', 'offset', 'union', 'all',
  'distinct', 'as', 'and', 'or', 'not', 'in', 'is', 'null', 'true', 'false', 'case',
  'when', 'then', 'else', 'end', 'with', 'recursive', 'values', 'unnest', 'lateral',
  'generate_series', 'range', 'read_csv', 'read_csv_auto', 'read_parquet', 'read_json',
]);
const PYTHON_WASM_BLOCKERS_RE = /\b(?:import\s+(?:subprocess|multiprocessing|ctypes|socket|fastapi|flask|django|uvicorn|gunicorn|torch|psycopg2?)|from\s+(?:subprocess|multiprocessing|ctypes|socket|fastapi|flask|django|uvicorn|torch|psycopg2?)\s+import)\b/;
const PYTHON_WASM_CANDIDATE_RE = /\b(?:note\.(?:sql|asql|export)|import\s+(?:pandas|numpy|matplotlib|scipy|sklearn|statistics|math|json|re)|from\s+(?:pandas|numpy|matplotlib|scipy|sklearn|statistics|math)\s+import)\b/;
const DISALLOWED_DUCKDB_KEYWORDS = new Set([
  'drop', 'delete', 'insert', 'update', 'merge', 'alter', 'create', 'truncate',
  'attach', 'detach', 'install', 'load', 'copy', 'export', 'import', 'pragma',
  'call', 'checkpoint', 'vacuum', 'use', 'reset', 'set',
]);
const DISALLOWED_DUCKDB_FUNCTIONS = new Set([
  'read_csv', 'read_csv_auto', 'read_parquet', 'read_json', 'read_json_auto',
  'read_ndjson', 'read_ndjson_auto', 'read_text', 'read_blob', 'parquet_scan',
  'iceberg_scan', 'delta_scan', 'postgres_scan', 'sqlite_scan', 'mysql_scan',
  'glob', 'http_get', 'http_post', 'getenv',
]);

const PORTABLE_NODE_ATTRS = new Map([
  ...['doc', 'paragraph', 'text', 'hardBreak', 'bulletList', 'listItem', 'table', 'tableRow', 'tableCell', 'tableHeader']
    .map((type) => [type, (attrs) => attrs === undefined || isPlainEmptyObject(attrs)]),
  ['heading', (attrs) => isStrictKeys(attrs, ['level']) && (attrs.level === 2 || attrs.level === 3)],
  ['orderedList', (attrs) => attrs === undefined || (isStrictKeys(attrs, ['start']) && (attrs.start === undefined || (Number.isInteger(attrs.start) && attrs.start >= 1 && attrs.start <= 9999)))],
  ['codeBlock', (attrs) => isStrictKeys(attrs, ['language']) && typeof attrs.language === 'string' && /^[\w+-]{1,32}$/.test(attrs.language)],
  ['image', (attrs) => isStrictKeys(attrs, ['src', 'alt', 'caption']) && isHttpsUrl(attrs.src) && isShortText(attrs.alt) && (attrs.caption === undefined || isShortText(attrs.caption))],
]);

const SECRET_AND_PATH_PATTERNS = [
  { label: 'macOS user path', regex: /\/Users\/[A-Za-z0-9._-]+\//g },
  { label: 'Linux home path', regex: /\/home\/[A-Za-z0-9._-]+\//g },
  { label: 'Windows user path', regex: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/g },
  { label: 'file:// URI', regex: /file:\/\/\//gi },
  { label: 'Private key block', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { label: 'OpenAI/OpenRouter-style secret key', regex: /\bsk-(?:or-v1-|proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { label: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { label: 'AWS access key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'Env password/secret assignment', regex: /^(?:PG_PASSWORD|SESSION_SECRET|DB_ENCRYPTION_KEY|DEVELOPER_PASSWORD|DEV_ACCESS_KEY|OPENROUTER_API_KEY|NOTESLAB_PASSWORD)\s*=\s*\S+/gm },
];

function isPlainEmptyObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;
}

function isStrictKeys(obj, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  return Object.keys(obj).every((k) => allowed.includes(k));
}

function isShortText(value) {
  return typeof value === 'string' && value.trim().length >= 1 && value.length <= 500 && !/[\x00-\x1f]/.test(value);
}

export function isHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2000 || !/^https:\/\//i.test(value) || /[\s\\]/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

export function isSupportedVideoUrl(value) {
  if (!isHttpsUrl(value)) return false;
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'].includes(host)) {
    const id = host === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v') || url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1];
    return /^[\w-]{11}$/.test(id || '');
  }
  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host)) {
    return Boolean(url.pathname.match(/^\/(?:video\/)?(\d+)$/)?.[1]);
  }
  return /\.(mp4|webm)$/i.test(url.pathname);
}

export function sanitizeTableIdentifier(raw, fallback = 'dataset') {
  const stem = String(raw || '')
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!stem) return fallback;
  const prefixed = /^[0-9]/.test(stem) ? `t_${stem}` : stem;
  return prefixed.slice(0, 63);
}

function unquoteIdentifier(token) {
  const trimmed = token.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

export function extractSqlTableReferences(maskedSql) {
  const cteNames = new Set();
  const cteRegex = /(?:\bwith(?:\s+recursive)?\b|,)\s*("[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)\s*(?:\([^)]*\))?\s+as\s*\(/gi;
  let cteMatch;
  while ((cteMatch = cteRegex.exec(maskedSql)) !== null) {
    cteNames.add(unquoteIdentifier(cteMatch[1]).toLowerCase());
  }

  const refs = new Set();
  const tableClauseRegex = /\b(?:from|join)\s+((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)(?:\s*\.\s*(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*))?)/gi;
  let match;
  while ((match = tableClauseRegex.exec(maskedSql)) !== null) {
    const rawTarget = match[1].trim();
    const afterMatch = maskedSql.slice(match.index + match[0].length).trimStart();
    if (afterMatch.startsWith('(')) continue;
    const parts = rawTarget.split('.').map(unquoteIdentifier);
    const leaf = (parts[parts.length - 1] || '').trim();
    if (!leaf) continue;
    const lower = leaf.toLowerCase();
    if (SQL_RESERVED_IDENTIFIERS.has(lower) || cteNames.has(lower)) continue;
    refs.add(leaf);
  }
  return Array.from(refs);
}

export function validateLocalDuckDbSql(sql) {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new Error('local-duckdb sqlCell requires a non-empty SQL string.');
  }
  let masked = '';
  let maskedWithQuotedIdents = '';
  let i = 0;
  let mode = 'normal';
  let dollarTag = '';
  let statements = 0;
  let hasTokenInStmt = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (mode === 'line') {
      if (ch === '\n') { mode = 'normal'; masked += '\n'; maskedWithQuotedIdents += '\n'; }
      else { masked += ' '; maskedWithQuotedIdents += ' '; }
      i++;
      continue;
    }
    if (mode === 'block') {
      if (ch === '*' && next === '/') { masked += '  '; maskedWithQuotedIdents += '  '; i += 2; mode = 'normal'; }
      else { const nl = ch === '\n' ? '\n' : ' '; masked += nl; maskedWithQuotedIdents += nl; i++; }
      continue;
    }
    if (mode === 'single') {
      if (ch === "'" && next === "'") { masked += '  '; maskedWithQuotedIdents += '  '; i += 2; }
      else if (ch === "'") { masked += ' '; maskedWithQuotedIdents += "'"; i++; mode = 'normal'; }
      else { masked += ' '; maskedWithQuotedIdents += ' '; i++; }
      continue;
    }
    if (mode === 'double') {
      if (ch === '"' && next === '"') { masked += '  '; maskedWithQuotedIdents += '""'; i += 2; }
      else if (ch === '"') { masked += ' '; maskedWithQuotedIdents += '"'; i++; mode = 'normal'; }
      else { masked += ' '; maskedWithQuotedIdents += ch; i++; }
      continue;
    }
    if (mode === 'dollar') {
      if (sql.startsWith(dollarTag, i)) { masked += ' '.repeat(dollarTag.length); maskedWithQuotedIdents += ' '.repeat(dollarTag.length); i += dollarTag.length; mode = 'normal'; }
      else { masked += ' '; maskedWithQuotedIdents += ' '; i++; }
      continue;
    }
    if (ch === '-' && next === '-') { masked += '  '; maskedWithQuotedIdents += '  '; i += 2; mode = 'line'; continue; }
    if (ch === '/' && next === '*') { masked += '  '; maskedWithQuotedIdents += '  '; i += 2; mode = 'block'; continue; }
    if (ch === "'") { masked += ' '; maskedWithQuotedIdents += "'"; i++; mode = 'single'; hasTokenInStmt = true; continue; }
    if (ch === '"') { masked += ' '; maskedWithQuotedIdents += '"'; i++; mode = 'double'; hasTokenInStmt = true; continue; }
    if (ch === '$') {
      const tag = sql.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/);
      if (tag) {
        dollarTag = tag[0];
        masked += ' '.repeat(dollarTag.length);
        maskedWithQuotedIdents += ' '.repeat(dollarTag.length);
        i += dollarTag.length;
        mode = 'dollar';
        hasTokenInStmt = true;
        continue;
      }
    }
    if (ch === ';') {
      if (hasTokenInStmt) statements++;
      hasTokenInStmt = false;
      masked += ';';
      maskedWithQuotedIdents += ';';
      i++;
      continue;
    }
    if (!/\s/.test(ch)) hasTokenInStmt = true;
    masked += ch;
    maskedWithQuotedIdents += ch;
    i++;
  }
  if (hasTokenInStmt) statements++;
  if (statements === 0) throw new Error('local-duckdb sqlCell requires a non-empty SQL query.');
  if (statements > 1) throw new Error('local-duckdb sqlCell allows only a single read-only SQL statement.');

  const trimmed = masked.replace(/;\s*$/, '').trim();
  const rootStripped = trimmed.replace(/^[( \t\r\n]+/, '');
  const rootKeyword = (rootStripped.match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1] || '').toLowerCase();
  if (rootKeyword === 'values' || /\bfrom\s*\(\s*values\b/i.test(trimmed)) {
    throw new Error('Hardcoded VALUES datasets are not permitted in local-duckdb sqlCell; stage a dataset in datasets/ or export from Pyodide note.export() and query it with SQL.');
  }
  if (!ALLOWED_DUCKDB_ROOTS.has(rootKeyword)) {
    throw new Error(`local-duckdb SQL root "${rootKeyword || 'unknown'}" is not permitted; use SELECT/WITH/PIVOT/UNPIVOT/SUMMARIZE/DESCRIBE/SHOW/FROM.`);
  }

  const wordRegex = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;
  let match;
  while ((match = wordRegex.exec(trimmed)) !== null) {
    const word = match[1].toLowerCase();
    if (DISALLOWED_DUCKDB_KEYWORDS.has(word)) {
      throw new Error(`Disallowed SQL keyword "${word.toUpperCase()}" in local-duckdb sqlCell.`);
    }
    if (DISALLOWED_DUCKDB_FUNCTIONS.has(word) && /^\s*\(/.test(trimmed.slice(match.index + match[0].length))) {
      throw new Error(`Disallowed DuckDB scan/network function "${word}()" in local-duckdb sqlCell.`);
    }
  }

  const tableRefs = extractSqlTableReferences(maskedWithQuotedIdents);
  if (tableRefs.length === 0 && /\bunion\b/i.test(trimmed)) {
    throw new Error('Hardcoded SELECT ... UNION inline rows are not permitted in local-duckdb sqlCell; query a real dataset or Pyodide note.export() table.');
  }

  return { rootKeyword, tableRefs };
}

function stripOutputsForSizeCheck(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripOutputsForSizeCheck);
  const copy = { ...node };
  if (copy.attrs && typeof copy.attrs === 'object' && !Array.isArray(copy.attrs)) {
    if (copy.type === 'pythonCell') {
      const { images: _i, tableOutput: _t, ...rest } = copy.attrs;
      copy.attrs = rest;
    } else if (copy.type === 'sqlCell') {
      const { rows: _r, ...rest } = copy.attrs;
      copy.attrs = rest;
    } else if (copy.type === 'datasetCard') {
      const { sampleRows: _s, ...rest } = copy.attrs;
      copy.attrs = rest;
    }
  }
  if (Array.isArray(copy.content)) copy.content = copy.content.map(stripOutputsForSizeCheck);
  return copy;
}

export function validateNoteDocument(doc) {
  if (!doc || typeof doc !== 'object' || doc.type !== 'doc' || !Array.isArray(doc.content)) {
    throw new Error('Document must be a TipTap { type: "doc", content: [...] } object.');
  }
  const encoder = new TextEncoder();
  const totalBytes = encoder.encode(JSON.stringify(doc)).length;
  if (totalBytes > LIMITS.MAX_NOTE_DOCUMENT_BYTES) {
    throw new Error(`Note document exceeds 2 MiB (${totalBytes} bytes).`);
  }
  const authoredBytes = encoder.encode(JSON.stringify(stripOutputsForSizeCheck(doc))).length;
  if (authoredBytes > LIMITS.MAX_NOTE_AUTHORED_BYTES) {
    throw new Error(`Note authored content exceeds 256 KiB (${authoredBytes} bytes).`);
  }

  let count = 0;
  const blockIds = new Set();
  const queryNames = new Set();
  const referencedQueryNames = [];
  const sqlTableRefs = [];
  const pythonExports = new Set();
  const warnings = [];

  function walk(node, parent, depth, inLayoutSlot = false) {
    if (++count > LIMITS.MAX_NODES) throw new Error(`Document exceeds ${LIMITS.MAX_NODES} TipTap nodes.`);
    if (depth > LIMITS.MAX_DEPTH) throw new Error(`Document exceeds max depth ${LIMITS.MAX_DEPTH}.`);
    if (!node || typeof node !== 'object' || !VALID_NODES.has(node.type)) {
      throw new Error(`Unsupported TipTap node type: "${node?.type}".`);
    }
    if (node.text !== undefined && typeof node.text !== 'string') throw new Error('Invalid text node.');
    if (node.attrs !== undefined && (!node.attrs || typeof node.attrs !== 'object' || Array.isArray(node.attrs))) {
      throw new Error(`Invalid attrs on node "${node.type}".`);
    }

    const attrs = node.attrs || {};
    if (typeof attrs.blockId === 'string') {
      if (!/^[\w-]{1,128}$/.test(attrs.blockId)) throw new Error(`Invalid blockId "${attrs.blockId}".`);
      if (blockIds.has(attrs.blockId)) throw new Error(`Duplicate blockId "${attrs.blockId}".`);
      blockIds.add(attrs.blockId);
    }

    if (node.type === 'heading') {
      const lvl = Number(attrs.level ?? 2);
      if (![1, 2, 3].includes(lvl)) throw new Error(`Heading level must be 1, 2, or 3 (got ${attrs.level}).`);
    }

    if (node.type === 'noteTabs') {
      if (parent !== doc) throw new Error('noteTabs must sit at the top level of doc.');
      if (!Array.isArray(node.content) || node.content.length === 0 || node.content.some((c) => c?.type !== 'noteTabPanel')) {
        throw new Error('noteTabs must contain one or more noteTabPanel children.');
      }
    }

    if (node.type === 'noteTabPanel') {
      if (parent?.type !== 'noteTabs') throw new Error('noteTabPanel must be inside noteTabs.');
      const title = typeof attrs.title === 'string' ? attrs.title.trim() : '';
      if (!title || title.length > LIMITS.MAX_TAB_TITLE) {
        throw new Error(`noteTabPanel title must be 1..${LIMITS.MAX_TAB_TITLE} characters.`);
      }
      if (!Array.isArray(node.content) || node.content.length === 0) {
        throw new Error(`noteTabPanel "${title}" must contain at least one block.`);
      }
      if (node.content.some((c) => ['text', 'doc', 'hardBreak', 'noteTabs', 'noteTabPanel', 'noteLayoutSlot'].includes(c?.type))) {
        throw new Error(`noteTabPanel "${title}" contains invalid child node types.`);
      }
    }

    if (node.type === 'noteLayout') {
      const validParent = parent === doc || parent?.type === 'noteTabPanel';
      const expectedSlots = VALID_LAYOUT_PRESETS[attrs.preset];
      if (!validParent) throw new Error('noteLayout must sit at the top level of doc or directly inside noteTabPanel.');
      if (!expectedSlots) throw new Error(`Invalid noteLayout preset "${attrs.preset}".`);
      if (!Array.isArray(node.content) || node.content.length !== expectedSlots || node.content.some((c) => c?.type !== 'noteLayoutSlot')) {
        throw new Error(`noteLayout "${attrs.preset}" requires exactly ${expectedSlots} noteLayoutSlot children.`);
      }
    }

    if (node.type === 'noteLayoutSlot') {
      if (parent?.type !== 'noteLayout') throw new Error('noteLayoutSlot must sit inside noteLayout.');
      if (!Array.isArray(node.content) || node.content.length === 0) {
        throw new Error('noteLayoutSlot must contain at least one block.');
      }
      if (node.content.some((c) => ['text', 'doc', 'hardBreak', 'noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot'].includes(c?.type))) {
        throw new Error('noteLayoutSlot may contain only ordinary memo blocks.');
      }
    }

    if (node.type === 'toggle') {
      if (!Array.isArray(node.content) || node.content.length < 1 || !['paragraph', 'heading'].includes(node.content[0]?.type)) {
        throw new Error('toggle expandable card must start with a paragraph or heading title block.');
      }
    }

    if (node.type === 'callout') {
      if (!Array.isArray(node.content) || node.content.length < 1) {
        throw new Error('callout must contain at least one block.');
      }
    }

    if (node.type === 'image') {
      if (!attrs.src || !SAFE_IMAGE_URL_RE.test(attrs.src)) {
        throw new Error(`Unsafe or invalid image src "${attrs.src}". Drop local images separately via images/.`);
      }
      for (const dim of ['width', 'height']) {
        if (attrs[dim] !== undefined && attrs[dim] !== null && (typeof attrs[dim] !== 'number' || !Number.isFinite(attrs[dim]) || attrs[dim] <= 0 || attrs[dim] > 4000)) {
          throw new Error(`Invalid image ${dim}: ${attrs[dim]}.`);
        }
      }
    }

    if (node.type === 'video') {
      if (!isSupportedVideoUrl(attrs.src)) {
        throw new Error(`Unsupported video src "${attrs.src}". Must be HTTPS YouTube, Vimeo, or .mp4/.webm.`);
      }
      if (attrs.poster && !isHttpsUrl(attrs.poster)) {
        throw new Error(`Unsafe video poster URL "${attrs.poster}".`);
      }
    }

    if (node.type === 'table' && inLayoutSlot) {
      throw new Error('Tables (table) must be standalone full-width blocks, never inside noteLayout columns or bento slots.');
    }

    if (node.type === 'sqlCell') {
      const sourceKind = attrs.sourceKind || 'local-duckdb';
      const effectiveViewMode = attrs.viewMode || 'table';
      if (!VALID_SQL_SOURCE_KINDS.has(sourceKind)) throw new Error(`Invalid sqlCell sourceKind "${sourceKind}".`);
      if (attrs.chartType !== undefined && attrs.chartType !== null && !VALID_SQL_CHART_TYPES.has(attrs.chartType)) {
        throw new Error(`Invalid sqlCell chartType "${attrs.chartType}".`);
      }
      if (attrs.viewMode !== undefined && attrs.viewMode !== null && !VALID_SQL_VIEW_MODES.has(attrs.viewMode)) {
        throw new Error(`Invalid sqlCell viewMode "${attrs.viewMode}".`);
      }
      if (attrs.layoutWidth !== undefined && attrs.layoutWidth !== null && !VALID_WIDTHS.has(attrs.layoutWidth)) {
        throw new Error(`Invalid sqlCell layoutWidth "${attrs.layoutWidth}".`);
      }
      if (effectiveViewMode === 'table') {
        if (inLayoutSlot) {
          throw new Error('SQL tables (sqlCell with viewMode: "table") must be standalone full-width blocks, never inside noteLayout columns or bento slots.');
        }
        if (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3') {
          throw new Error('SQL tables (sqlCell with viewMode: "table") must be standalone (layoutWidth: "full"), not 1/2 or 1/3 columns.');
        }
      } else if (inLayoutSlot && (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3')) {
        throw new Error('Inside a noteLayoutSlot, keep sqlCell layoutWidth as "full" so it fills its column.');
      }
      if (attrs.queryName) {
        if (!QUERY_NAME_RE.test(attrs.queryName)) throw new Error(`Invalid sqlCell queryName "${attrs.queryName}".`);
        if (queryNames.has(attrs.queryName)) throw new Error(`Duplicate sqlCell queryName "${attrs.queryName}".`);
        queryNames.add(attrs.queryName);
      }
      if (sourceKind === 'local-duckdb') {
        const parsedSql = validateLocalDuckDbSql(attrs.sql);
        for (const ref of parsedSql.tableRefs) {
          sqlTableRefs.push({ queryName: attrs.queryName || null, table: ref });
        }
      }
      if (sourceKind === 'note-query') {
        if (!attrs.sourceQueryName || typeof attrs.sourceQueryName !== 'string') {
          throw new Error('Linked sqlCell (sourceKind: "note-query") requires sourceQueryName.');
        }
        referencedQueryNames.push({ nodeType: 'sqlCell', target: attrs.sourceQueryName });
      }
    }

    if (node.type === 'noteFilter') {
      if (attrs.controlType !== undefined && !VALID_FILTER_TYPES.has(attrs.controlType)) {
        throw new Error(`Invalid noteFilter controlType "${attrs.controlType}".`);
      }
      if (attrs.layoutWidth !== undefined && attrs.layoutWidth !== null && !VALID_WIDTHS.has(attrs.layoutWidth)) {
        throw new Error(`Invalid noteFilter layoutWidth "${attrs.layoutWidth}".`);
      }
      if (inLayoutSlot && (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3')) {
        throw new Error('Inside a noteLayoutSlot, keep noteFilter layoutWidth as "full" so it fills its column.');
      }
      if (!attrs.sourceQueryName || !attrs.column) {
        throw new Error(`noteFilter "${attrs.filterName || ''}" requires sourceQueryName and column.`);
      }
      referencedQueryNames.push({ nodeType: 'noteFilter', target: attrs.sourceQueryName });
    }

    if (node.type === 'pythonCell') {
      if (typeof attrs.code !== 'string' || !attrs.code.trim()) {
        throw new Error('pythonCell requires non-empty code.');
      }
      if (attrs.packages !== undefined && (!Array.isArray(attrs.packages) || attrs.packages.some((p) => typeof p !== 'string'))) {
        throw new Error('pythonCell packages must be string[].');
      }
      if (PYTHON_WASM_BLOCKERS_RE.test(attrs.code)) {
        warnings.push(`pythonCell "${attrs.title || 'Python'}" imports server/OS modules unsupported by browser Pyodide WASM.`);
      }
      if (
        /\bnote\.a?sql\s*\(/.test(attrs.code)
        && (/\b(?:dropna|groupby|scipy|numpy)\b/.test(attrs.code) || /\b(?:stats|np)\./.test(attrs.code))
        && !/\b(?:JsNull|jsnull)\b/.test(attrs.code)
      ) {
        warnings.push(
          `pythonCell "${attrs.title || 'Python'}" reads DuckDB via note.sql()/asql() and runs pandas/NumPy/SciPy ops without a JsNull guard; normalize object-column JsNull values to None for compatibility with older Pyodide bridges.`,
        );
      }
      for (const exp of attrs.exportedTables || []) {
        const name = typeof exp === 'string' ? exp : exp?.name;
        if (name) pythonExports.add(sanitizeTableIdentifier(name));
      }
      const writeMatches = attrs.code.matchAll(/\bnote\.export\(\s*(['"])([a-zA-Z_][a-zA-Z0-9_-]{0,62})\1/g);
      for (const m of writeMatches) pythonExports.add(sanitizeTableIdentifier(m[2]));
    }

    if (node.type === 'codeBlock' && /^(?:python|py)$/i.test(attrs.language || '')) {
      const code = (node.content || []).map((c) => c?.text || '').join('');
      if (PYTHON_WASM_CANDIDATE_RE.test(code) && !PYTHON_WASM_BLOCKERS_RE.test(code)) {
        warnings.push('Found runnable Python code inside a static codeBlock; prefer an interactive Pyodide WASM pythonCell.');
      }
    }

    for (const mark of node.marks || []) {
      if (!VALID_MARKS.has(mark?.type)) throw new Error(`Unsupported mark "${mark?.type}".`);
      if (mark.type === 'link' && !SAFE_URL_RE.test(mark.attrs?.href || '')) {
        throw new Error(`Unsafe link href "${mark.attrs?.href}".`);
      }
      if (mark.type === 'textStyle' && mark.attrs) {
        if (mark.attrs.fontSize && !SAFE_FONT_SIZE_RE.test(mark.attrs.fontSize)) {
          throw new Error(`Invalid textStyle fontSize "${mark.attrs.fontSize}".`);
        }
        if (mark.attrs.color && !SAFE_COLOR_RE.test(mark.attrs.color)) {
          throw new Error(`Invalid textStyle color "${mark.attrs.color}".`);
        }
      }
    }

    if (Array.isArray(node.content)) {
      const nextInSlot = inLayoutSlot || node.type === 'noteLayoutSlot';
      for (const child of node.content) walk(child, node, depth + 1, nextInSlot);
    }
  }

  walk(doc, null, 0);

  for (const ref of referencedQueryNames) {
    if (!queryNames.has(ref.target)) {
      throw new Error(`${ref.nodeType} references sourceQueryName "${ref.target}", which has no matching producer queryName in the document.`);
    }
  }

  return {
    nodeCount: count,
    totalBytes,
    authoredBytes,
    queryNames: [...queryNames],
    sqlTableRefs,
    pythonExports: [...pythonExports],
    warnings,
  };
}

export function validatePortfolioDraftShape(draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error('Portfolio draft must be an object.');
  const serializedSize = new TextEncoder().encode(JSON.stringify(draft)).length;
  if (serializedSize > LIMITS.MAX_PORTFOLIO_DRAFT_BYTES) {
    throw new Error(`Portfolio draft exceeds 512 KB (${serializedSize} bytes).`);
  }
  if (draft.formatVersion !== 1) throw new Error('Portfolio draft formatVersion must be 1.');
  if (!isShortText(draft.title)) throw new Error('Portfolio draft title must be 1..500 chars.');
  if (!draft.portfolio || !SLUG_RE.test(draft.portfolio.slug || '')) {
    throw new Error(`Invalid portfolio slug "${draft.portfolio?.slug}".`);
  }
  if (!isShortText(draft.portfolio.summary)) throw new Error('Portfolio summary must be 1..500 chars.');
  if (draft.portfolio.coverUrl !== undefined && !isHttpsUrl(draft.portfolio.coverUrl)) {
    throw new Error('Portfolio coverUrl must be HTTPS.');
  }

  const meta = draft.portfolio.metadata || {};
  if (meta.category !== undefined && !VALID_PORTFOLIO_CATEGORIES.has(meta.category)) {
    throw new Error(`Invalid portfolio category "${meta.category}".`);
  }
  if (meta.readingFont !== undefined && !VALID_READING_FONTS.has(meta.readingFont)) {
    throw new Error(`Invalid portfolio readingFont "${meta.readingFont}".`);
  }
  if (meta.githubLink) {
    if (!isHttpsUrl(meta.githubLink) || new URL(meta.githubLink).hostname !== 'github.com') {
      throw new Error(`Portfolio githubLink must be an HTTPS github.com URL (got "${meta.githubLink}").`);
    }
  }
  if (meta.demoUrl && !isHttpsUrl(meta.demoUrl)) {
    throw new Error(`Portfolio demoUrl must be HTTPS (got "${meta.demoUrl}").`);
  }
  if (meta.resources !== undefined) {
    if (!Array.isArray(meta.resources) || meta.resources.length > 15) throw new Error('Invalid portfolio resources.');
    for (const r of meta.resources) {
      if (!r || !VALID_RESOURCE_TYPES.has(r.type) || !isHttpsUrl(r.url)) {
        throw new Error(`Invalid portfolio resource (${r?.type}: ${r?.url}).`);
      }
    }
  }
  if (meta.supporting !== undefined) {
    throw new Error('Portfolio draft metadata must not include "supporting".');
  }

  validateNoteDocument(draft.document);

  function checkPortable(node) {
    const checkAttrs = PORTABLE_NODE_ATTRS.get(node.type);
    if (!checkAttrs || !checkAttrs(node.attrs)) {
      throw new Error(`Non-portable node or attrs in portfolio draft: ${node.type}`);
    }
    if (node.type === 'text' ? !node.text || node.content !== undefined : node.text !== undefined || node.marks !== undefined) {
      throw new Error('Invalid text node in portfolio draft.');
    }
    for (const mark of node.marks || []) {
      if (mark.type === 'link') {
        if (!isStrictKeys(mark.attrs, ['href']) || !isHttpsUrl(mark.attrs?.href)) {
          throw new Error(`Invalid link mark in portfolio draft: ${mark.attrs?.href}`);
        }
      } else if (!['bold', 'italic', 'code'].includes(mark.type) || mark.attrs !== undefined) {
        throw new Error(`Non-portable mark in portfolio draft: ${mark.type}`);
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(checkPortable);
  }
  checkPortable(draft.document);
}

function scanLeaks(text, relPath, errors) {
  for (const { label, regex } of SECRET_AND_PATH_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match) {
      errors.push(`Security/leak check failed in ${relPath}: found ${label} (${match[0].slice(0, 40)}...)`);
    }
  }
}

export async function validateFolder(folderPath) {
  const root = resolve(folderPath);
  const errors = [];
  const warnings = [];
  const entries = await readdir(root);

  const requiredFiles = ['00-COPY-TO-MEMOLAB.html', '00-START-HERE.md', '01-memolab-document.json', '02-memo.md'];
  for (const name of requiredFiles) {
    if (!entries.includes(name)) errors.push(`Missing required file: ${name}`);
  }

  let docMeta = null;
  if (entries.includes('01-memolab-document.json')) {
    try {
      const rawDoc = await readFile(join(root, '01-memolab-document.json'), 'utf8');
      scanLeaks(rawDoc, '01-memolab-document.json', errors);
      docMeta = validateNoteDocument(JSON.parse(rawDoc));
      warnings.push(...docMeta.warnings);
    } catch (err) {
      errors.push(`01-memolab-document.json: ${err.message}`);
    }
  }

  if (entries.includes('02-memo.md')) {
    const mdStat = await stat(join(root, '02-memo.md'));
    if (mdStat.size > LIMITS.MAX_MARKDOWN_BYTES) {
      errors.push(`02-memo.md exceeds 512 KB (${mdStat.size} bytes).`);
    }
    const md = await readFile(join(root, '02-memo.md'), 'utf8');
    scanLeaks(md, '02-memo.md', errors);
    const openDetails = (md.match(/<details(?=[\s>])/gi) || []).length;
    const closeDetails = (md.match(/<\/details>/gi) || []).length;
    if (openDetails !== closeDetails) {
      errors.push(`02-memo.md has unbalanced <details> tags (${openDetails} open vs ${closeDetails} close).`);
    }
  }

  if (entries.includes('03-portfolio-draft.noteslab.json')) {
    try {
      const rawDraft = await readFile(join(root, '03-portfolio-draft.noteslab.json'), 'utf8');
      scanLeaks(rawDraft, '03-portfolio-draft.noteslab.json', errors);
      validatePortfolioDraftShape(JSON.parse(rawDraft));
    } catch (err) {
      errors.push(`03-portfolio-draft.noteslab.json: ${err.message}`);
    }
  }

  for (const textFile of ['00-COPY-TO-MEMOLAB.html', '00-START-HERE.md', '04-portfolio-settings.md']) {
    if (entries.includes(textFile)) {
      const text = await readFile(join(root, textFile), 'utf8');
      scanLeaks(text, textFile, errors);
    }
  }

  if (entries.includes('images')) {
    const imgs = await readdir(join(root, 'images'));
    for (const img of imgs) {
      const full = join(root, 'images', img);
      const st = await stat(full);
      if (st.size > LIMITS.MAX_IMAGE_BYTES) errors.push(`images/${img} exceeds 5 MiB (${st.size} bytes).`);
      if (!/\.(png|jpe?g|webp|gif)$/i.test(img)) warnings.push(`images/${img} uses non-inline extension.`);
    }
  }

  const datasetTables = new Set();
  if (entries.includes('datasets')) {
    const files = await readdir(join(root, 'datasets'));
    for (const file of files) {
      const ext = extname(file).toLowerCase();
      if (['.csv', '.tsv', '.parquet', '.pq', '.json', '.jsonl', '.ndjson', '.xlsx', '.xls'].includes(ext)) {
        datasetTables.add(sanitizeTableIdentifier(file));
      }
      const full = join(root, 'datasets', file);
      if (['.csv', '.tsv'].includes(ext)) {
        const text = await readFile(full, 'utf8');
        scanLeaks(text, `datasets/${file}`, errors);
        const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '';
        if (!firstLine.trim()) errors.push(`datasets/${file} is missing a header row.`);
      } else if (['.json', '.jsonl', '.ndjson'].includes(ext)) {
        const text = await readFile(full, 'utf8');
        scanLeaks(text, `datasets/${file}`, errors);
      }
    }
  }

  if (docMeta) {
    const knownTables = new Set([
      ...datasetTables,
      ...docMeta.queryNames.map((q) => sanitizeTableIdentifier(q)),
      ...docMeta.pythonExports,
    ]);
    for (const ref of docMeta.sqlTableRefs) {
      const norm = sanitizeTableIdentifier(ref.table);
      if (!knownTables.has(norm)) {
        errors.push(`local-duckdb sqlCell references table "${ref.table}" (normalized: "${norm}") which is not staged in datasets/, exported by pythonCell, or produced by another sqlCell queryName.`);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isCli) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: validate-memolab-folder.mjs <memolab-drop-folder>');
    process.exit(1);
  }
  const result = await validateFolder(target);
  for (const w of result.warnings) console.warn(`WARN: ${w}`);
  for (const e of result.errors) console.error(`ERROR: ${e}`);
  if (!result.ok) process.exit(1);
  console.log(`Validated MemoLab drop folder: ${resolve(target)}`);
}
