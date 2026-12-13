/**
 * Serializes a canonical MemoLab TipTap JSON document into:
 * 1) Exact MemoLab parseHTML()-compatible clipboard HTML (lossless paste via Cmd+V).
 * 2) Readable offline preview HTML for 00-COPY-TO-MEMOLAB.html.
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, '&#39;');
}

function attrsToString(entries) {
  const parts = [];
  for (const [key, value] of entries) {
    if (value === undefined || value === null) continue;
    parts.push(`${key}="${escapeAttr(value)}"`);
  }
  return parts.length ? ' ' + parts.join(' ') : '';
}

function wrapWithMarks(innerHtml, marks, rawText = '') {
  if (!Array.isArray(marks) || marks.length === 0) return innerHtml;
  const codeMark = marks.find((m) => m?.type === 'code');
  const linkMark = marks.find((m) => m?.type === 'link');
  const noteLinkMark = marks.find((m) => m?.type === 'noteLink');
  const textStyleMark = marks.find((m) => m?.type === 'textStyle');
  const formatting = marks.filter(
    (m) => m && !['code', 'link', 'noteLink', 'textStyle'].includes(m.type),
  );

  let out = innerHtml;
  if (codeMark) {
    out = `<code>${out}</code>`;
  }
  for (const mark of formatting) {
    switch (mark.type) {
      case 'bold':
        out = `<strong>${out}</strong>`;
        break;
      case 'italic':
        out = `<em>${out}</em>`;
        break;
      case 'underline':
        out = `<u>${out}</u>`;
        break;
      case 'strike':
        out = `<s>${out}</s>`;
        break;
      case 'highlight':
        out = `<mark>${out}</mark>`;
        break;
      default:
        break;
    }
  }
  if (textStyleMark?.attrs) {
    const styles = [];
    if (textStyleMark.attrs.color) styles.push(`color: ${textStyleMark.attrs.color}`);
    if (textStyleMark.attrs.fontFamily) styles.push(`font-family: ${textStyleMark.attrs.fontFamily}`);
    if (textStyleMark.attrs.fontSize) styles.push(`font-size: ${textStyleMark.attrs.fontSize}`);
    if (styles.length) {
      out = `<span style="${escapeAttr(styles.join('; '))}">${out}</span>`;
    }
  }
  if (noteLinkMark?.attrs?.noteId) {
    const noteId = String(noteLinkMark.attrs.noteId);
    const noteTitle = String(noteLinkMark.attrs.noteTitle || rawText);
    const noteIcon = String(noteLinkMark.attrs.noteIcon || 'FileText');
    // Omit href in clipboard HTML so TipTap Link's a[href] rule (priority 1000)
    // does not shadow NoteLink's a[data-note-link] parser on paste.
    out = `<a${attrsToString([
      ['data-note-link', ''],
      ['data-note-id', noteId],
      ['data-note-title', noteTitle],
      ['data-note-icon', noteIcon],
    ])}>${out}</a>`;
  } else if (linkMark?.attrs?.href) {
    out = `<a${attrsToString([
      ['href', linkMark.attrs.href],
      ['target', '_blank'],
      ['rel', 'noopener noreferrer'],
    ])}>${out}</a>`;
  }
  return out;
}

function serializeInlineNodes(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (!node || typeof node !== 'object') return '';
      if (node.type === 'text') {
        return wrapWithMarks(escapeHtml(node.text || ''), node.marks, node.text || '');
      }
      if (node.type === 'hardBreak') {
        return '<br>';
      }
      return '';
    })
    .join('');
}

function sqlCellAttrEntries(attrs = {}) {
  const entries = [
    ['data-type', 'sql-cell'],
    ['data-source-kind', attrs.sourceKind || 'local-duckdb'],
    ['data-sql', attrs.sql ?? ''],
    ['data-connection-id', attrs.connectionId || 'local-duckdb'],
    ['data-connection-name', attrs.connectionName || 'DuckDB (Local WASM)'],
    ['data-view-mode', attrs.viewMode || 'table'],
    ['data-chart-type', attrs.chartType || 'bar'],
    ['data-x-axis', attrs.xAxis ?? ''],
    ['data-y-axes', JSON.stringify(attrs.yAxes || [])],
    ['data-chart-title', attrs.chartTitle ?? ''],
    ['data-show-search', attrs.showSearch === false ? 'false' : 'true'],
    ['data-columns', JSON.stringify(attrs.columns || [])],
    ['data-rows', JSON.stringify(attrs.rows || [])],
    ['data-row-count', String(attrs.rowCount ?? 0)],
    ['data-sql-collapsed', attrs.isSqlCollapsed ? 'true' : 'false'],
  ];
  if (attrs.autoRun) entries.push(['data-auto-run', 'true']);
  if (attrs.queryName) entries.push(['data-query-name', attrs.queryName]);
  if (attrs.sourceQueryName) entries.push(['data-source-query-name', attrs.sourceQueryName]);
  if (attrs.projectId) entries.push(['data-project-id', attrs.projectId]);
  if (attrs.projectName) entries.push(['data-project-name', attrs.projectName]);
  if (attrs.viewId) entries.push(['data-view-id', attrs.viewId]);
  if (attrs.viewName) entries.push(['data-view-name', attrs.viewName]);
  if (attrs.viewRevision != null) entries.push(['data-view-revision', String(attrs.viewRevision)]);
  if (attrs.resultSchema) entries.push(['data-result-schema', JSON.stringify(attrs.resultSchema)]);
  if (attrs.chartConfig) entries.push(['data-chart-config', JSON.stringify(attrs.chartConfig)]);
  if (attrs.kpiConfig) entries.push(['data-kpi-config', JSON.stringify(attrs.kpiConfig)]);
  if (attrs.columnFormats) entries.push(['data-column-formats', JSON.stringify(attrs.columnFormats)]);
  if (Array.isArray(attrs.filterColumns) && attrs.filterColumns.length) {
    entries.push(['data-filter-columns', JSON.stringify(attrs.filterColumns)]);
  }
  if (attrs.executionTime != null) entries.push(['data-execution-time', String(attrs.executionTime)]);
  if (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3') {
    entries.push(['data-layout-width', attrs.layoutWidth]);
  }
  if (attrs.hideOnPublish) entries.push(['data-hide-on-publish', 'true']);
  return entries;
}

function noteFilterAttrEntries(attrs = {}) {
  const entries = [
    ['data-type', 'note-filter'],
    ['data-filter-name', attrs.filterName || 'filter_1'],
    ['data-filter-label', attrs.label || 'Filter'],
    ['data-control-type', 'dropdown'],
    ['data-url-sync', attrs.urlSync === false ? 'false' : 'true'],
  ];
  if (attrs.sourceQueryName) entries.push(['data-source-query-name', attrs.sourceQueryName]);
  if (attrs.column) entries.push(['data-filter-column', attrs.column]);
  if (attrs.multiSelect) entries.push(['data-multi-select', 'true']);
  if (attrs.defaultValue != null) entries.push(['data-default-value', JSON.stringify(attrs.defaultValue)]);
  if (Array.isArray(attrs.cachedOptions) && attrs.cachedOptions.length) {
    entries.push(['data-cached-options', JSON.stringify(attrs.cachedOptions)]);
  }
  if (attrs.layoutWidth === '1/2' || attrs.layoutWidth === '1/3') {
    entries.push(['data-layout-width', attrs.layoutWidth]);
  }
  return entries;
}

function pythonCellAttrEntries(attrs = {}) {
  const entries = [
    ['data-type', 'python-cell'],
    ['data-code', attrs.code ?? ''],
    ['data-stdout', attrs.stdout ?? ''],
    ['data-stderr', attrs.stderr ?? ''],
    ['data-images', JSON.stringify(attrs.images || [])],
  ];
  if (attrs.title) entries.push(['data-cell-title', attrs.title]);
  if (attrs.exitCode != null) entries.push(['data-exit-code', String(attrs.exitCode)]);
  if (attrs.executionTime != null) entries.push(['data-execution-time', String(attrs.executionTime)]);
  if (attrs.executionCount != null) entries.push(['data-execution-count', String(attrs.executionCount)]);
  if (Array.isArray(attrs.packages) && attrs.packages.length) {
    entries.push(['data-packages', JSON.stringify(attrs.packages)]);
  }
  if (attrs.tableOutput) entries.push(['data-table-output', JSON.stringify(attrs.tableOutput)]);
  if (Array.isArray(attrs.exportedTables) && attrs.exportedTables.length) {
    entries.push(['data-exported-tables', JSON.stringify(attrs.exportedTables)]);
  }
  if (attrs.isCodeCollapsed) entries.push(['data-code-collapsed', 'true']);
  return entries;
}

function serializeClipboardNode(node) {
  if (!node || typeof node !== 'object') return '';
  const attrs = node.attrs || {};
  const children = () => (Array.isArray(node.content) ? node.content.map(serializeClipboardNode).join('') : '');

  switch (node.type) {
    case 'doc':
      return children();

    case 'paragraph': {
      const style = attrs.textAlign && attrs.textAlign !== 'left' ? ` style="text-align: ${escapeAttr(attrs.textAlign)}"` : '';
      return `<p${style}>${serializeInlineNodes(node.content)}</p>`;
    }

    case 'heading': {
      const level = Math.max(1, Math.min(3, Number(attrs.level) || 2));
      const style = attrs.textAlign && attrs.textAlign !== 'left' ? ` style="text-align: ${escapeAttr(attrs.textAlign)}"` : '';
      return `<h${level}${style}>${serializeInlineNodes(node.content)}</h${level}>`;
    }

    case 'horizontalRule':
      return '<hr>';

    case 'blockquote':
      return `<blockquote>${children()}</blockquote>`;

    case 'codeBlock': {
      const code = (node.content || []).map((child) => child?.text || '').join('');
      const cls = attrs.language ? ` class="language-${escapeAttr(attrs.language)}"` : '';
      return `<pre><code${cls}>${escapeHtml(code)}</code></pre>`;
    }

    case 'bulletList':
      return `<ul>${children()}</ul>`;

    case 'orderedList': {
      const start = attrs.start && attrs.start !== 1 ? ` start="${Number(attrs.start)}"` : '';
      return `<ol${start}>${children()}</ol>`;
    }

    case 'listItem':
      return `<li>${children()}</li>`;

    case 'taskList':
      return `<ul data-type="taskList">${children()}</ul>`;

    case 'taskItem':
      return `<li data-type="taskItem" data-checked="${attrs.checked ? 'true' : 'false'}"><div>${children()}</div></li>`;

    case 'table':
      return `<table><tbody>${children()}</tbody></table>`;

    case 'tableRow':
      return `<tr>${children()}</tr>`;

    case 'tableHeader':
    case 'tableCell': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td';
      const cellAttrs = [];
      if (attrs.colspan && attrs.colspan > 1) cellAttrs.push(['colspan', String(attrs.colspan)]);
      if (attrs.rowspan && attrs.rowspan > 1) cellAttrs.push(['rowspan', String(attrs.rowspan)]);
      if (Array.isArray(attrs.colwidth) && attrs.colwidth.length) {
        cellAttrs.push(['colwidth', attrs.colwidth.join(',')]);
      }
      return `<${tag}${attrsToString(cellAttrs)}>${children()}</${tag}>`;
    }

    case 'callout': {
      const icon = attrs.icon || attrs.emoji || 'Lightbulb';
      return `<div${attrsToString([
        ['data-type', 'callout'],
        ['data-icon', icon],
        ['data-emoji', attrs.emoji || icon],
      ])}>${children()}</div>`;
    }

    case 'toggle': {
      // ToggleNode treats omitted data-open as true, so always emit explicit boolean string.
      const open = attrs.open === false ? 'false' : 'true';
      return `<div${attrsToString([
        ['data-type', 'toggle'],
        ['data-open', open],
      ])}>${children()}</div>`;
    }

    case 'noteLayout':
      return `<div${attrsToString([
        ['data-note-layout', ''],
        ['data-layout-preset', attrs.preset || 'columns-2'],
      ])}>${children()}</div>`;

    case 'noteLayoutSlot':
      return `<div data-note-layout-slot="">${children()}</div>`;

    case 'noteTabs':
      return `<div data-note-tabs="">${children()}</div>`;

    case 'noteTabPanel':
      return `<div${attrsToString([
        ['data-note-tab-panel', ''],
        ['data-tab-title', attrs.title || 'Tab'],
      ])}>${children()}</div>`;

    case 'image':
      return `<img${attrsToString([
        ['src', attrs.src || ''],
        ['alt', attrs.alt ?? ''],
        ['title', attrs.title || null],
        ['caption', attrs.caption || null],
        ['width', attrs.width ?? null],
        ['height', attrs.height ?? null],
      ])}>`;

    case 'video':
      return `<div${attrsToString([
        ['data-type', 'note-video'],
        ['src', attrs.src || ''],
        ['poster', attrs.poster || null],
        ['caption', attrs.caption || null],
      ])}></div>`;

    case 'sqlCell':
      return `<div${attrsToString(sqlCellAttrEntries(attrs))}></div>`;

    case 'noteFilter':
      return `<div${attrsToString(noteFilterAttrEntries(attrs))}></div>`;

    case 'pythonCell':
      return `<div${attrsToString(pythonCellAttrEntries(attrs))}></div>`;

    default:
      return '';
  }
}

export function tiptapDocToClipboardHtml(doc) {
  return serializeClipboardNode(doc);
}

export function tiptapNodesToClipboardHtml(nodes) {
  return (nodes || []).map(serializeClipboardNode).join('');
}

function previewTextOnly(nodes) {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((n) => {
      if (!n) return '';
      if (n.type === 'text') return n.text || '';
      if (n.type === 'hardBreak') return ' ';
      return previewTextOnly(n.content);
    })
    .join('');
}

function renderPreviewNode(node) {
  if (!node || typeof node !== 'object') return '';
  const attrs = node.attrs || {};
  const children = () => (Array.isArray(node.content) ? node.content.map(renderPreviewNode).join('') : '');

  switch (node.type) {
    case 'doc':
      return children();

    case 'paragraph': {
      const style = attrs.textAlign && attrs.textAlign !== 'left' ? ` style="text-align:${escapeAttr(attrs.textAlign)}"` : '';
      return `<p${style}>${serializeInlineNodes(node.content) || '&nbsp;'}</p>`;
    }

    case 'heading': {
      const level = Math.max(1, Math.min(3, Number(attrs.level) || 2));
      const style = attrs.textAlign && attrs.textAlign !== 'left' ? ` style="text-align:${escapeAttr(attrs.textAlign)}"` : '';
      return `<h${level}${style}>${serializeInlineNodes(node.content)}</h${level}>`;
    }

    case 'horizontalRule':
      return '<hr>';

    case 'blockquote':
      return `<blockquote>${children()}</blockquote>`;

    case 'codeBlock': {
      const code = (node.content || []).map((child) => child?.text || '').join('');
      const lang = attrs.language || 'text';
      return `<div class="pv-code"><div class="pv-badge-row"><span>${escapeHtml(lang)}</span></div><pre><code>${escapeHtml(code)}</code></pre></div>`;
    }

    case 'bulletList':
      return `<ul>${children()}</ul>`;

    case 'orderedList':
      return `<ol${attrs.start && attrs.start !== 1 ? ` start="${Number(attrs.start)}"` : ''}>${children()}</ol>`;

    case 'listItem':
      return `<li>${children()}</li>`;

    case 'taskList':
      return `<ul class="pv-task-list">${children()}</ul>`;

    case 'taskItem':
      return `<li class="pv-task-item"><input type="checkbox" disabled ${attrs.checked ? 'checked' : ''}><div>${children()}</div></li>`;

    case 'table':
      return `<div class="pv-table-wrap"><table><tbody>${children()}</tbody></table></div>`;

    case 'tableRow':
      return `<tr>${children()}</tr>`;

    case 'tableHeader':
    case 'tableCell': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td';
      return `<${tag}${attrs.colspan > 1 ? ` colspan="${attrs.colspan}"` : ''}${attrs.rowspan > 1 ? ` rowspan="${attrs.rowspan}"` : ''}>${children()}</${tag}>`;
    }

    case 'callout': {
      const icon = attrs.icon || attrs.emoji || 'Lightbulb';
      return `<div class="pv-callout"><span class="pv-callout-icon">${escapeHtml(icon)}</span><div class="pv-callout-body">${children()}</div></div>`;
    }

    case 'toggle': {
      const items = Array.isArray(node.content) ? node.content : [];
      const [first, ...rest] = items;
      const summary = first ? previewTextOnly(first.content) || 'Expandable Card' : 'Expandable Card';
      const body = rest.map(renderPreviewNode).join('');
      return `<details class="pv-toggle"${attrs.open ? ' open' : ''}><summary>${escapeHtml(summary)}</summary><div class="pv-toggle-body">${body}</div></details>`;
    }

    case 'noteLayout':
      return `<div class="pv-layout pv-layout-${escapeAttr(attrs.preset || 'columns-2')}">${children()}</div>`;

    case 'noteLayoutSlot':
      return `<div class="pv-layout-slot">${children()}</div>`;

    case 'noteTabs': {
      const panels = Array.isArray(node.content) ? node.content : [];
      const tabButtons = panels
        .map(
          (panel, index) =>
            `<button type="button" class="pv-tab-btn${index === 0 ? ' active' : ''}" data-tab-idx="${index}">${escapeHtml(panel?.attrs?.title || `Tab ${index + 1}`)}</button>`,
        )
        .join('');
      const tabPanels = panels
        .map(
          (panel, index) =>
            `<div class="pv-tab-panel${index === 0 ? ' active' : ''}" data-tab-idx="${index}">${(panel?.content || []).map(renderPreviewNode).join('')}</div>`,
        )
        .join('');
      return `<div class="pv-tabs"><div class="pv-tab-bar">${tabButtons}</div>${tabPanels}</div>`;
    }

    case 'image':
      return `<figure class="pv-figure"><img src="${escapeAttr(attrs.src || '')}" alt="${escapeAttr(attrs.alt || '')}">${attrs.caption ? `<figcaption>${escapeHtml(attrs.caption)}</figcaption>` : ''}</figure>`;

    case 'video':
      return `<div class="pv-cell pv-cell-video"><div class="pv-cell-head"><span>VIDEO EMBED</span><span>${escapeHtml(attrs.caption || 'Video')}</span></div><div class="pv-cell-meta">${escapeHtml(attrs.src || '')}</div></div>`;

    case 'sqlCell': {
      const mode = attrs.viewMode || 'table';
      const width = attrs.layoutWidth && attrs.layoutWidth !== 'full' ? ` (${attrs.layoutWidth})` : '';
      const heading =
        mode === 'kpi'
          ? `KPI CARD${width}: ${attrs.kpiConfig?.title || attrs.kpiConfig?.valueColumn || 'Metric'}`
          : mode === 'chart'
            ? `CHART (${attrs.chartType || 'bar'})${width}: ${attrs.chartTitle || attrs.xAxis || 'Visualization'}`
            : `SQL ${attrs.sourceKind === 'note-query' ? 'LINKED TABLE' : 'CELL'}${width}: ${attrs.chartTitle || attrs.queryName || 'Query'}`;
      const metaParts = [
        attrs.sourceKind || 'local-duckdb',
        attrs.queryName ? `queryName=${attrs.queryName}` : null,
        attrs.sourceQueryName ? `from=${attrs.sourceQueryName}` : null,
        attrs.hideOnPublish ? 'hideOnPublish' : null,
        attrs.autoRun ? 'autoRun' : null,
      ].filter(Boolean);
      return `<div class="pv-cell pv-width-${escapeAttr((attrs.layoutWidth || 'full').replace('/', '-'))}"><div class="pv-cell-head"><span>${escapeHtml(heading)}</span><span>${escapeHtml(metaParts.join(' · '))}</span></div>${attrs.sql ? `<pre><code>${escapeHtml(attrs.sql)}</code></pre>` : ''}${attrs.kpiConfig ? `<pre><code>${escapeHtml(JSON.stringify(attrs.kpiConfig, null, 2))}</code></pre>` : ''}${attrs.chartConfig ? `<pre><code>${escapeHtml(JSON.stringify(attrs.chartConfig, null, 2))}</code></pre>` : ''}${attrs.columnFormats ? `<pre><code>${escapeHtml(JSON.stringify(attrs.columnFormats, null, 2))}</code></pre>` : ''}</div>`;
    }

    case 'noteFilter':
      return `<div class="pv-cell pv-filter pv-width-${escapeAttr((attrs.layoutWidth || 'full').replace('/', '-'))}"><div class="pv-cell-head"><span>PAGE FILTER (dropdown)</span><span>${escapeHtml(attrs.label || attrs.filterName || 'Filter')}</span></div><div class="pv-cell-meta">source=${escapeHtml(attrs.sourceQueryName || '')} · column=${escapeHtml(attrs.column || '')} · filterName=${escapeHtml(attrs.filterName || '')}</div></div>`;

    case 'pythonCell':
      return `<div class="pv-cell pv-python"><div class="pv-cell-head"><span>PYTHON (PYODIDE WASM)</span><span>${escapeHtml(attrs.title || 'Python Cell')}</span></div>${Array.isArray(attrs.packages) && attrs.packages.length ? `<div class="pv-cell-meta">packages: ${escapeHtml(attrs.packages.join(', '))}</div>` : ''}<pre><code>${escapeHtml(attrs.code || '')}</code></pre></div>`;

    default:
      return '';
  }
}

export function tiptapDocToPreviewHtml(doc) {
  return renderPreviewNode(doc);
}
