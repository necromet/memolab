import { NOTE_TAB_REVEAL, NoteTabBar, noteTabDomIds, revealNoteTarget } from './note-tabs.jsx';
import { NoteCopyButton, NotePopover, NoteSelect } from './note-controls.jsx';
import { defaultPublicOrigin, noteVideoSource } from '@memolab/config';
import React, { createContext, lazy, Suspense, useContext, useState, useEffect, useMemo, useId, useLayoutEffect, useRef } from 'react';
import { AlertCircle, BarChart3, Check, ChevronDown, ChevronRight, Database, Download, Maximize2, Pencil, Play, RotateCcw, RotateCw, Square, Table as TableIcon } from 'lucide-react';
import { requestDocumentFonts } from './fonts.js';
import { NoteIcon } from './note-icons.jsx';
import { DEFAULT_NOTE_CHART_ROW_LIMIT, NoteChart } from './note-chart.jsx';
import { aggregateChartDataset, downloadResultAsCsv, downloadResultAsJson, NoteBigValue, NoteDataTable, NoteFilterControl } from './note-bi.jsx';
import { buildNoteSqlFilterParams, NoteBiProvider, useNoteBiContext } from './note-bi-context.jsx';
import { getNoteDocument, normalizeNoteLinks, normalizeProseSpaces, NOTE_TOGGLE_FALLBACK, noteCellResultStatus, noteHeadingFragment, noteToggleParts, noteWasmCellKey } from './note-document-data.js';
import { getPublishedDataset, NotePublishedSandboxProvider, publishedDatasetCellKey, useNotePublishedSandbox } from './note-sandbox.jsx';
import { HighlightedCodeInput, NoteCodeBlock } from './note-code.jsx';
import { TechnologyIcon, LinkDestinationIcon } from './identity-icons.jsx';

const NoteArtifactsContext = createContext(null);
const ReaderArtifact = lazy(() => import('./artifacts/note-reader.jsx'));
const DatasetSourceDialog = lazy(() => import('./artifacts/dataset-source-dialog.jsx'));

function SavedArtifact({ type, attrs }) {
  const adapter = useContext(NoteArtifactsContext);
  const render = type === 'dashboardEmbed' ? adapter?.dashboard : adapter?.artifact;
  if (render) return render(attrs);
  return <Suspense fallback={<p role="status">Loading saved material…</p>}><ReaderArtifact type={type} attrs={attrs} /></Suspense>;
}

export function safeNoteUrl(value, image = false) {
  if (typeof value !== 'string' || /[\u0000-\u0020]/.test(value)) return undefined;
  if (/^(https?:\/\/|\/[^/]|#)/i.test(value)) return value;
  if (!image && /^(mailto:|tel:)/i.test(value)) return value;
  if (image && /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(value)) return value;
  return undefined;
}

export function NoteImage({ src, alt = '', ...props }) {
  const url = safeNoteUrl(src, true);
  const [failed, setFailed] = useState(null);
  if (!url) return null;
  return failed === url ? <span className="note-media-error" role="status">Image could not be loaded. <button type="button" onClick={() => setFailed(null)}>Retry image</button></span>
    : <img {...props} src={url} alt={alt} loading="lazy" onError={event => { setFailed(url); props.onError?.(event); }} />;
}

export function NoteVideo({ src, poster, caption }) {
  const source = noteVideoSource(src);
  const [failed, setFailed] = useState(false);
  if (!source) return <p role="status">Add a YouTube, Vimeo, or HTTPS MP4/WebM video URL.</p>;
  return <figure className="note-media">
    {source.kind === 'embed'
      ? <iframe className="note-video" src={source.src} title={caption || `${source.provider} video`} loading="lazy" allow="fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      : <video className="note-video" src={source.src} poster={safeNoteUrl(poster, true)} controls playsInline preload="metadata" onError={() => setFailed(true)} />}
    {failed && <p role="status">This video could not be loaded. <a href={source.src} target="_blank" rel="noopener noreferrer">Open video</a></p>}
    {caption && <figcaption>{caption}</figcaption>}
  </figure>;
}

function textStyle(attrs = {}, ignoreInlineFontFamily) {
  const style = {};
  for (const key of ignoreInlineFontFamily ? ['color', 'fontSize'] : ['color', 'fontFamily', 'fontSize']) {
    if (typeof attrs[key] === 'string') style[key] = attrs[key];
  }
  return style;
}

function isPublicArticleLink(href) {
  if (!href.startsWith('/') && !/^https?:\/\//i.test(href)) return false;
  try {
    const currentOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : defaultPublicOrigin();
    const url = new URL(href, currentOrigin);
    return url.origin === currentOrigin
      && /^\/(?:p\/[^/]+(?:\/linked\/[^/]+)?|projects\/[^/]+(?:\/linked\/[^/]+)?|pages\/[^/]+)\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

function inline(node, key, ignoreInlineFontFamily, interactive = true) {
  if (node.type === 'hardBreak') return <br key={key} />;
  if (node.type !== 'text') return null;
  const marks = node.marks || [];
  const hasCodeMark = marks.some(mark => mark.type === 'code');
  let content = hasCodeMark ? (node.text || '') : normalizeProseSpaces(node.text || '');
  for (const mark of marks) {
    const tags = { bold: 'strong', italic: 'em', strike: 's', code: 'code', underline: 'u', highlight: 'mark' };
    if (tags[mark.type]) content = React.createElement(tags[mark.type], null, content);
    else if (mark.type === 'textStyle') content = <span style={textStyle(mark.attrs, ignoreInlineFontFamily)}>{content}</span>;
    else if (!interactive && (mark.type === 'link' || mark.type === 'noteLink')) {
      content = <span className="note-card-title-link">{content}</span>;
    }
    else if (mark.type === 'noteLink' && mark.attrs?.noteId) {
      content = <a className="note-link" data-note-link="" href={`/p/${encodeURIComponent(mark.attrs.noteId)}`}>{content}</a>;
    } else if (mark.type === 'link') {
      const href = safeNoteUrl(mark.attrs?.href);
      if (href && isPublicArticleLink(href)) {
        content = <a className="note-link" data-note-link="" href={href}>{content}</a>;
      } else if (href) {
        const external = !href.startsWith('#') && !href.startsWith('/');
        content = <a href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>{external && <LinkDestinationIcon href={href} size={14} />}{content}</a>;
      }
    }
  }
  return <React.Fragment key={key}>{content}</React.Fragment>;
}

export function NoteInlineContent({ content, ignoreInlineFontFamily = false, interactive = true }) {
  return content?.map((node, index) => inline(node, index, ignoreInlineFontFamily, interactive));
}

function CodeBlock({ node }) {
  const code = node.content?.map(part => part.text || '').join('') || '';
  const language = node.attrs?.language;
  return <NoteCodeBlock code={code} language={language} />;
}

function formatDatasetBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function DatasetHistogram({ bins }) {
  if (!Array.isArray(bins) || bins.length === 0) return null;
  const max = Math.max(1, ...bins);
  const gap = 2;
  const totalWidth = 120;
  const height = 20;
  const barWidth = Math.max(2, (totalWidth - gap * (bins.length - 1)) / bins.length);
  return (
    <svg className="note-dataset-histogram" viewBox={`0 0 ${totalWidth} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {bins.map((count, index) => {
        const barHeight = Math.max(2, Math.round((count / max) * height));
        const x = index * (barWidth + gap);
        return (
          <rect
            key={index}
            x={x}
            y={height - barHeight}
            width={barWidth}
            height={barHeight}
            rx={1.5}
            fill={count > 0 ? 'color-mix(in srgb, var(--neon-color, #745cec) 72%, transparent)' : 'var(--border-200)'}
          />
        );
      })}
    </svg>
  );
}

function DatasetCard({ attrs, theme, queryKey }) {
  const tableName = String(attrs.tableName || attrs.fileName || 'dataset');
  const fileName = attrs.fileName ? String(attrs.fileName) : '';
  const source = useContext(NoteArtifactsContext)?.datasetSource;
  const hasSource = source?.filename === fileName;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [queryOpen, setQueryOpen] = useState(false);
  const sandbox = useNotePublishedSandbox();
  const sharedDataset = getPublishedDataset(attrs);
  const previewButton = useRef(null);
  const format = attrs.format ? String(attrs.format) : '';
  const byteSize = Number(attrs.byteSize || 0);
  const rows = Number(attrs.rowCount || 0);
  const profile = Array.isArray(attrs.profile) ? attrs.profile : [];
  const cols = Number(attrs.columnCount || profile.length || 0);
  const sampleColumns = profile.map((c) => c?.name).filter(Boolean);
  const sampleRows = Array.isArray(attrs.sampleRows) ? attrs.sampleRows : [];
  const hasProfile = profile.length > 0;
  const hasSample = sampleColumns.length > 0 && sampleRows.length > 0;
  const [view, setView] = useState(hasProfile ? 'profile' : 'sample');
  const activeView = view === 'sample' && hasSample ? 'sample' : hasProfile ? 'profile' : 'sample';
  const sizeLabel = formatDatasetBytes(byteSize);
  const metaParts = [
    `${rows.toLocaleString()} rows`,
    `${cols} cols`,
    ...(sizeLabel ? [sizeLabel] : []),
    ...(format ? [format.toUpperCase()] : []),
  ];

  return <><section className="note-dataset-card" data-type="dataset-card" aria-label={`Dataset ${tableName}`}>
    <div className="note-cell-toolbar note-dataset-header">
      <div className="note-dataset-identity">
        <div className="note-dataset-name">
          <NoteIcon icon="FileSpreadsheet" size={16} />
          <h3 className="note-card-title">{fileName || tableName}</h3>
        </div>
        <div className="note-dataset-details">
          {tableName !== fileName && <code className="note-dataset-table-badge">{tableName}</code>}
          <span className="note-dataset-stats note-bi-tabular">{metaParts.join(' · ')}</span>
        </div>
      </div>
      <div className="note-cell-toolbar-actions">
        {sharedDataset && <a
          href={sharedDataset.url}
          download={fileName || undefined}
          target={sharedDataset.external ? '_blank' : undefined}
          rel={sharedDataset.external ? 'noopener noreferrer' : undefined}
          className="note-control"
        >
          <Download size={13} aria-hidden="true" />Download
        </a>}
        {sharedDataset && <button type="button" className="note-control" aria-expanded={queryOpen} onClick={() => setQueryOpen(open => !open)}>
          <Database size={13} aria-hidden="true" />Query in SQL
        </button>}
        {hasProfile && hasSample && (
          <div className="note-dataset-segments" role="group" aria-label="Dataset preview">
            <button type="button" aria-pressed={activeView === 'profile'} onClick={() => setView('profile')}>
              <BarChart3 size={13} aria-hidden="true" />
              <span>Profile</span>
            </button>
            <button type="button" aria-pressed={activeView === 'sample'} onClick={() => setView('sample')}>
              <TableIcon size={13} aria-hidden="true" />
              <span>Sample</span>
            </button>
          </div>
        )}
        {hasSource && <button type="button" ref={previewButton} className="note-control" aria-haspopup="dialog" onClick={() => setPreviewOpen(true)}>
          <Maximize2 size={13} aria-hidden="true" />Preview CSV
        </button>}
      </div>
    </div>
    {(hasProfile || hasSample) && (
      <div className="note-view-stack">
        {hasProfile && (
          <div
            className="note-view-stack-pane note-dataset-profile-grid note-compute-scroll"
            data-inactive={activeView !== 'profile' || undefined}
            aria-hidden={activeView !== 'profile' || undefined}
            inert={activeView !== 'profile' || undefined}
          >
            {profile.map((col, idx) => (
              <div key={col.name || idx} className="note-dataset-profile-card">
                <div>
                  <div className="note-dataset-col-head">
                    <span className="note-dataset-col-name" title={col.name}>{col.name}</span>
                    <span className="note-dataset-col-type">{col.type || col.duckType || 'text'}</span>
                  </div>
                  {(typeof col.distinctCount === 'number' || typeof col.nullPct === 'number') && (
                    <div className="note-dataset-col-meta note-bi-tabular">
                      {typeof col.distinctCount === 'number' && <span>{col.distinctCount.toLocaleString()} unique</span>}
                      {typeof col.nullPct === 'number' && <span>{col.nullPct > 0 ? `${col.nullPct}% null` : '0% null'}</span>}
                    </div>
                  )}
                </div>
                <div>
                  <DatasetHistogram bins={col.histogram} />
                  {col.min !== null && col.min !== undefined && (
                    <div className="note-dataset-col-range">
                      <span title={String(col.min)}>{String(col.min)}</span>
                      {col.max !== null && col.max !== undefined && col.max !== col.min && (
                        <>
                          <span aria-hidden="true">→</span>
                          <span title={String(col.max)}>{String(col.max)}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {hasSample && (
          <div
            className="note-view-stack-pane note-dataset-sample-body"
            data-inactive={activeView !== 'sample' || undefined}
            aria-hidden={activeView !== 'sample' || undefined}
            inert={activeView !== 'sample' || undefined}
          >
            <NoteDataTable caption={`${tableName} sample`} columns={sampleColumns} rows={sampleRows} showSearch={false} pageSize={10} />
          </div>
        )}
      </div>
    )}
    {previewOpen && hasSource && <Suspense fallback={<p role="status">Loading CSV preview…</p>}>
      <DatasetSourceDialog source={source} columns={sampleColumns} rows={sampleRows} onClose={() => {
        setPreviewOpen(false);
        previewButton.current?.focus();
      }} />
    </Suspense>}
  </section>
    {sharedDataset && queryOpen && <SqlCell attrs={{ sourceKind: 'local-duckdb', ...sandbox?.getSqlOverride(queryKey) }} theme={theme} cellKey={queryKey} />}
  </>;
}

const dataFrameViews = [{ value: 'table', label: 'Table' }, { value: 'chart', label: 'Chart' }];

function PythonDataFrame({ table, theme }) {
  const [view, setView] = useState('table');
  const { columns, rows } = table;
  const chart = useMemo(() => aggregateChartDataset(columns, rows, {
    chartType: 'bar', rowLimit: DEFAULT_NOTE_CHART_ROW_LIMIT,
  }), [columns, rows]);

  return <div className="note-python-table">
    <div className="note-cell-toolbar">
      <span className="note-bi-tabular">DataFrame · {(table.rowCount ?? rows.length).toLocaleString()} rows</span>
      <div className="note-result-actions">
        <NoteSelect label="DataFrame view" value={view} options={dataFrameViews} onValueChange={setView} />
        <button type="button" className="note-control" onClick={() => downloadResultAsCsv('python_dataframe', columns, rows)}>Export CSV</button>
      </div>
    </div>
    <div className="note-view-stack">
      <div
        className="note-view-stack-pane"
        data-inactive={view !== 'table' || undefined}
        aria-hidden={view !== 'table' || undefined}
        inert={view !== 'table' || undefined}
      >
        <NoteDataTable caption="Python DataFrame" columns={columns} rows={rows} showSearch={rows.length > 10} pageSize={10} />
      </div>
      <div
        className="note-view-stack-pane"
        data-inactive={view !== 'chart' || undefined}
        aria-hidden={view !== 'chart' || undefined}
        inert={view !== 'chart' || undefined}
      >
        {chart.selectedMetrics.length > 0 ? (
          <div className="note-chart" data-chart-type="bar"><NoteChart chartType="bar" chartData={chart.chartData} xAxisCol={chart.xAxisCol} selectedMetrics={chart.selectedMetrics} theme={theme} /></div>
        ) : <p className="note-cell-empty">No numeric metrics to visualize.</p>}
      </div>
    </div>
  </div>;
}

function SqlResultExports({ fileName, columns, rows }) {
  return <NotePopover
    label="Export results"
    trigger={
      <button
        type="button"
        className="note-control note-cell-export-btn"
        aria-label="Export results"
        title="Export results"
      >
        <Download size={13} aria-hidden="true" />
      </button>
    }
  >
    <button type="button" className="note-control" onClick={() => downloadResultAsCsv(fileName, columns, rows)}>Export CSV</button>
    <button type="button" className="note-control" onClick={() => downloadResultAsJson(fileName, columns, rows)}>Export JSON</button>
  </NotePopover>;
}

function PythonCell({ attrs, cellKey, theme }) {
  const sandbox = useNotePublishedSandbox();
  const canonicalCell = sandbox?.getCanonicalCell?.(cellKey);
  const canonicalCode = canonicalCell?.kind === 'python' ? canonicalCell.code : (typeof attrs.code === 'string' ? attrs.code : '');
  const [editing, setEditing] = useState(false);
  const [codeDraft, setCodeDraft] = useState(canonicalCode);
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [running, setRunning] = useState(false);
  const [execError, setExecError] = useState('');
  const editorRef = useRef(null);
  const prevCanonicalRef = useRef(canonicalCode);

  useEffect(() => {
    if (prevCanonicalRef.current !== canonicalCode) {
      prevCanonicalRef.current = canonicalCode;
      setCodeDraft(canonicalCode);
      setEditing(false);
    }
  }, [canonicalCode]);

  const canRun = Boolean(canonicalCode.trim()) && Boolean(sandbox);
  const sandboxStatus = sandbox?.status || 'booting';
  const isDirty = codeDraft !== canonicalCode;
  const activeCode = isDirty ? codeDraft : canonicalCode;
  const packages = Array.isArray(attrs.packages) ? attrs.packages : [];
  const exportedTables = Array.isArray(attrs.exportedTables)
    ? attrs.exportedTables.map((tbl) => (typeof tbl === 'string' ? { name: tbl, rowCount: null } : tbl)).filter((tbl) => tbl?.name)
    : [];

  const handleToggleEdit = () => {
    if (editing) {
      setEditing(false);
      return;
    }
    setEditing(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  const handleReset = () => {
    setCodeDraft(canonicalCode);
    setExecError('');
    setEditing(false);
    sandbox?.resetPublishedCell?.(cellKey);
  };

  const handleRun = async () => {
    if (!sandbox || running) return;
    if (sandbox.status === 'error') {
      setExecError('');
      sandbox.retrySandbox();
      return;
    }
    if (sandbox.status !== 'ready' || !activeCode.trim()) return;
    setRunning(true);
    setExecError('');
    setOutputCollapsed(false);
    try {
      await sandbox.runPublishedPython(cellKey, activeCode);
    } catch (err) {
      setExecError(err?.message || 'Python execution failed');
    } finally {
      setRunning(false);
    }
  };

  const handleStop = () => {
    void sandbox?.interruptPublishedPython?.();
  };

  const hasTable = Array.isArray(attrs.tableOutput?.columns) && attrs.tableOutput.columns.length > 0 && Array.isArray(attrs.tableOutput.rows);
  const hasOutput = Boolean(
    attrs.run || attrs.stdout || attrs.stderr || hasTable || exportedTables.length > 0
    || attrs.images?.length > 0 || attrs.savedArtifacts?.length > 0 || attrs.artifactWarning,
  );
  const copyOutputText = [attrs.stdout, attrs.stderr].filter(Boolean).join('\n');

  return <section className="note-python-cell" data-type="python-cell" aria-label="Python code cell">
    <div className="note-cell-toolbar">
      <div className="note-cell-toolbar-main">
        <span className="note-cell-badge"><TechnologyIcon name="python" size={13} /> Python</span>
        {attrs.title && <h3 className="note-card-title">{attrs.title}</h3>}
        {attrs.executionCount != null && <span className="note-cell-exec-count note-bi-tabular">[{attrs.executionCount}]</span>}
        {attrs.executionTime != null && (
          <span className="note-cell-status-pill note-bi-tabular" data-ok={attrs.exitCode === 0 || attrs.exitCode == null ? 'true' : 'false'}>
            {attrs.exitCode === 0 || attrs.exitCode == null ? <Check size={10} aria-hidden="true" /> : <AlertCircle size={10} aria-hidden="true" />}
            {attrs.executionTime}ms
          </span>
        )}
        {isDirty && <span className="note-cell-edited-pill">Edited</span>}
        {packages.slice(0, 4).map((pkg) => (
          <span key={pkg} className="note-cell-pkg-pill">{pkg}</span>
        ))}
      </div>
      {canRun && (
        <div className="note-cell-toolbar-actions">
          {isDirty && (
            <button
              type="button"
              className="note-cell-action-btn"
              onClick={handleReset}
              disabled={running}
              title="Restore saved Memolab Python code and output"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            className="note-cell-action-btn"
            aria-pressed={editing}
            onClick={handleToggleEdit}
            title={editing ? 'Return to read-only view' : 'Edit and experiment in your browser'}
          >
            {editing ? <Check size={11} aria-hidden="true" /> : <Pencil size={11} aria-hidden="true" />}
            <span>{editing ? 'Done' : 'Edit'}</span>
          </button>
          {running ? (
            <button
              type="button"
              className="note-cell-run-btn"
              data-state="stop"
              onClick={handleStop}
              title="Stop Python execution and reset browser worker"
            >
              <Square size={10} fill="currentColor" aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="note-cell-run-btn"
              data-state={sandboxStatus === 'error' ? 'error' : sandboxStatus}
              onClick={() => void handleRun()}
              disabled={sandboxStatus === 'booting' || (sandboxStatus === 'ready' && !activeCode.trim())}
              title={sandboxStatus === 'error' ? (sandbox.errorMessage || 'Retry WASM sandbox') : sandboxStatus === 'booting' ? 'Starting WASM sandbox…' : 'Run Python cell locally in browser'}
            >
              {sandboxStatus === 'error' ? <RotateCw size={11} aria-hidden="true" /> : <Play size={11} fill="currentColor" aria-hidden="true" />}
              <span>{sandboxStatus === 'error' ? 'Retry' : 'Run'}</span>
            </button>
          )}
        </div>
      )}
    </div>
    {execError && <p role="alert" className="note-cell-error">{execError}</p>}
    {editing ? (
      <div className="note-cell-editor">
        <HighlightedCodeInput
          ref={editorRef}
          aria-label="Edit Python code"
          language="python"
          value={codeDraft}
          onChange={(e) => setCodeDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleRun();
            }
          }}
          minHeight={84}
        />
        <div className="note-cell-editor-bar">
          <span>Runs locally in your browser (Pyodide WASM). Refresh or click Reset to restore saved code.</span>
          <span className="note-cell-editor-hint">⌘/Ctrl+↵ to run</span>
        </div>
      </div>
    ) : !attrs.isCodeCollapsed && <NoteCodeBlock code={activeCode} language="python" />}
    {hasOutput && (
      <div className="note-python-output">
        <div className="note-python-output-header">
          <button
            type="button"
            className="note-python-output-toggle"
            aria-expanded={!outputCollapsed}
            onClick={() => setOutputCollapsed((v) => !v)}
          >
            {outputCollapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
            <span>Output</span>
          </button>
          <span className="note-python-output-status">{noteCellResultStatus('pythonCell', attrs)}</span>
          {copyOutputText && (
            <div className="note-python-output-actions">
              <NoteCopyButton text={copyOutputText} label="Copy Python output" />
            </div>
          )}
        </div>
        {!outputCollapsed && (
          <div className="note-python-output-body">
            {exportedTables.length > 0 && (
              <div className="note-python-exports">
                {exportedTables.map((tbl) => (
                  <span key={tbl.name} className="note-python-export-badge note-bi-tabular">
                    <Database size={11} aria-hidden="true" />
                    <span>{tbl.name}{tbl.rowCount != null ? ` (${Number(tbl.rowCount).toLocaleString()} rows)` : ''}</span>
                  </span>
                ))}
              </div>
            )}
            {attrs.stdout && <pre>{attrs.stdout}</pre>}
            {attrs.stderr && <pre className="note-python-stderr">{attrs.stderr}</pre>}
            {hasTable && <PythonDataFrame table={attrs.tableOutput} theme={theme} />}
            {Array.isArray(attrs.images) && attrs.images.length > 0 && (
              <div className="note-python-images">
                {attrs.images.map((src, index) => <NoteImage key={index} src={src} alt={`Plot output ${index + 1}`} />)}
              </div>
            )}
            {Array.isArray(attrs.savedArtifacts) && attrs.savedArtifacts.map((artifact, index) => <SavedArtifact key={index} type="artifact" attrs={{ ...artifact, layout: 'inline' }} />)}
            {attrs.artifactWarning && <p role="status">{attrs.artifactWarning}</p>}
          </div>
        )}
      </div>
    )}
  </section>;
}

function SqlCell({ attrs, theme, cellKey }) {
  const { namedQueries, filters, applyFiltersToRows } = useNoteBiContext();
  const sandbox = useNotePublishedSandbox();
  const canonicalCell = sandbox?.getCanonicalCell?.(cellKey);
  const canonicalSql = canonicalCell?.kind === 'sql' ? canonicalCell.sql : (typeof attrs.sql === 'string' ? attrs.sql : '');
  const [rowOverride, setRowOverride] = useState(null);
  const savedLimit = attrs.chartConfig?.rowLimit ?? attrs.chartConfig?.topN ?? DEFAULT_NOTE_CHART_ROW_LIMIT;
  const rowLimit = rowOverride ?? savedLimit;
  const [editing, setEditing] = useState(false);
  const [sqlDraft, setSqlDraft] = useState(canonicalSql);
  const [sqlOpen, setSqlOpen] = useState(!attrs.isSqlCollapsed);
  const [running, setRunning] = useState(false);
  const [execError, setExecError] = useState('');
  const editorRef = useRef(null);
  const prevCanonicalRef = useRef(canonicalSql);

  useEffect(() => {
    if (prevCanonicalRef.current !== canonicalSql) {
      prevCanonicalRef.current = canonicalSql;
      setSqlDraft(canonicalSql);
      setEditing(false);
    }
  }, [canonicalSql]);

  const sourceKind = attrs.sourceKind || 'connection';
  const isLocalDuckDb = sourceKind === 'local-duckdb';
  const isManagedView = sourceKind === 'data-project-view';
  const isDataProject = sourceKind === 'data-project';
  const isNoteQuery = sourceKind === 'note-query';
  const canRun = isLocalDuckDb && Boolean(canonicalSql.trim()) && Boolean(sandbox);
  const sandboxStatus = sandbox?.status || 'booting';
  const isDirty = sqlDraft !== canonicalSql;
  const activeSql = isDirty ? sqlDraft : canonicalSql;
  const linkedSource = isNoteQuery && attrs.sourceQueryName ? namedQueries.get(attrs.sourceQueryName) : null;

  const handleToggleEdit = () => {
    if (editing) {
      setEditing(false);
      return;
    }
    setSqlOpen(true);
    setEditing(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  const handleReset = () => {
    setSqlDraft(canonicalSql);
    setExecError('');
    setEditing(false);
    setSqlOpen(!attrs.isSqlCollapsed);
    sandbox?.resetPublishedCell?.(cellKey);
  };

  const handleRunSql = async () => {
    if (!sandbox || running) return;
    if (sandbox.status === 'error') {
      setExecError('');
      sandbox.retrySandbox();
      return;
    }
    if (sandbox.status !== 'ready' || !activeSql.trim()) return;
    setRunning(true);
    setExecError('');
    try {
      const params = buildNoteSqlFilterParams(filters);
      await sandbox.runPublishedSql(cellKey, params, activeSql);
    } catch (err) {
      setExecError(err?.message || 'SQL execution failed');
    } finally {
      setRunning(false);
    }
  };

  const columns = isNoteQuery
    ? (linkedSource?.columns || (Array.isArray(attrs.columns) ? attrs.columns : []))
    : (Array.isArray(attrs.columns) ? attrs.columns : []);
  const rawRows = isNoteQuery
    ? (linkedSource?.rows || (Array.isArray(attrs.rows) ? attrs.rows : []))
    : (Array.isArray(attrs.rows) ? attrs.rows : []);
  const effectiveQueryName = isNoteQuery ? (attrs.sourceQueryName || '') : (attrs.queryName || '');
  const chartType = attrs.chartType && attrs.chartType !== 'table' ? attrs.chartType : 'bar';
  const { rows, activeFilterCount, totalRows } = applyFiltersToRows(columns, rawRows, {
    queryName: effectiveQueryName,
    filterColumns: attrs.filterColumns,
  });

  const {
    chartData,
    pieData,
    xAxisCol,
    selectedMetrics,
    limitedRows,
    aggregated,
  } = aggregateChartDataset(columns, rows, {
    chartType,
    xAxis: attrs.xAxis,
    yAxes: attrs.yAxes,
    chartConfig: rowOverride === null ? attrs.chartConfig : { ...attrs.chartConfig, rowLimit: rowOverride },
    rowLimit,
  });

  const effectiveExecTime = isNoteQuery ? (linkedSource?.executionTime ?? attrs.executionTime) : attrs.executionTime;
  const effectiveRefreshedAt = isNoteQuery ? (linkedSource?.refreshedAt || attrs.refreshedAt) : attrs.refreshedAt;
  const resultStatus = isNoteQuery
    ? (linkedSource ? `Linked to ${attrs.sourceQueryName}` : 'Source query unavailable')
    : noteCellResultStatus('sqlCell', attrs);
  const isKpi = attrs.viewMode === 'kpi';
  const table = attrs.viewMode ? attrs.viewMode === 'table' : !attrs.chartType || attrs.chartType === 'table';
  const sourceLabel = isNoteQuery
    ? attrs.sourceQueryName || 'Named query'
    : isManagedView
      ? [attrs.projectName, attrs.viewName].filter(Boolean).join(' · ') || 'Data project view'
      : isDataProject
        ? attrs.projectName || 'Data project'
        : isLocalDuckDb
          ? (attrs.queryName || 'DuckDB (Local WASM)')
          : attrs.connectionName;
  const badgeText = isNoteQuery ? 'Linked' : isManagedView ? 'Saved View' : isDataProject ? 'Data Project' : isLocalDuckDb ? 'DuckDB' : 'SQL';
  const viewModeAttr = isKpi ? 'kpi' : table ? 'table' : 'chart';
  const canExport = rows.length > 0 && columns.length > 0;
  const rowCountSummary = columns.length > 0
    ? (activeFilterCount > 0 ? `${rows.length} of ${totalRows} rows (filtered)` : `${attrs.rowCount || totalRows} rows`)
    : '';
  const showExplicitStatus = resultStatus === 'Run failed'
    || resultStatus === 'Previous run'
    || resultStatus === 'Source query unavailable'
    || !rowCountSummary;
  const compactMetaLabel = showExplicitStatus
    ? (rowCountSummary ? `${resultStatus} · ${rowCountSummary}` : resultStatus)
    : rowCountSummary;
  const updatedDate = (isManagedView || isDataProject || isNoteQuery) && effectiveRefreshedAt
    ? String(effectiveRefreshedAt).slice(0, 10)
    : '';

  const isChart = viewModeAttr === 'chart';
  const showLinkedChartFooter = isChart && isNoteQuery;
  const chartTitle = String(attrs.chartTitle || '').trim() || attrs.viewName || effectiveQueryName || 'Chart';
  const resultMeta = (
    <div className="note-cell-meta">
      <span className="note-cell-meta-status note-bi-tabular" title={resultStatus}>
        {compactMetaLabel}
      </span>
      {(effectiveExecTime != null || updatedDate) && (
        <div className="note-result-actions note-bi-tabular">
          {effectiveExecTime != null && <span>{effectiveExecTime} ms</span>}
          {updatedDate && (
            <span className="note-cell-meta-updated" title={`Updated ${updatedDate}`}>
              {effectiveExecTime != null ? '· ' : ''}{updatedDate}
            </span>
          )}
        </div>
      )}
    </div>
  );
  const toolbar = (
    <div className="note-cell-toolbar">
      <div className="note-cell-toolbar-main">
        <span className="note-cell-badge"><NoteIcon icon="Database" size={12} /> {badgeText}</span>
        {sourceLabel && <span className="note-cell-source" title={sourceLabel}>{sourceLabel}</span>}
        {isDirty && <span className="note-cell-edited-pill">Edited</span>}
      </div>
      {(canRun || canExport) && (
        <div className="note-cell-toolbar-actions">
          {canRun && (
            <>
              {isDirty && (
                <button
                  type="button"
                  className="note-cell-action-btn"
                  onClick={handleReset}
                  disabled={running}
                  title="Restore saved Memolab SQL query and results"
                >
                  <RotateCcw size={11} aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                className="note-cell-action-btn"
                aria-pressed={editing}
                onClick={handleToggleEdit}
                title={editing ? 'Return to read-only view' : 'Edit and run custom SQL locally in your browser'}
              >
                {editing ? <Check size={11} aria-hidden="true" /> : <Pencil size={11} aria-hidden="true" />}
                <span>{editing ? 'Done' : 'Edit'}</span>
              </button>
              <button
                type="button"
                className="note-cell-run-btn"
                data-state={sandboxStatus === 'error' ? 'error' : running ? 'running' : sandboxStatus}
                onClick={() => void handleRunSql()}
                disabled={running || sandboxStatus === 'booting' || (sandboxStatus === 'ready' && !activeSql.trim())}
                title={sandboxStatus === 'error' ? (sandbox.errorMessage || 'Retry WASM sandbox') : sandboxStatus === 'booting' ? 'Starting WASM sandbox…' : 'Run DuckDB SQL query locally in browser'}
              >
                {sandboxStatus === 'error' ? <RotateCw size={11} aria-hidden="true" /> : <Play size={11} fill="currentColor" aria-hidden="true" />}
                <span>{running ? 'Running…' : sandboxStatus === 'error' ? 'Retry' : 'Run'}</span>
              </button>
            </>
          )}
          {canExport && <SqlResultExports fileName={effectiveQueryName || 'sql_results'} columns={columns} rows={rows} />}
        </div>
      )}
    </div>
  );

  return <section className="note-sql-cell" data-type="sql-cell" data-source-kind={sourceKind} data-view-mode={viewModeAttr} aria-label={isNoteQuery ? 'Linked query visualization' : isManagedView ? 'Saved database view cell' : isDataProject ? 'Data project query cell' : 'SQL result cell'}>
    {!showLinkedChartFooter && toolbar}
    {execError && <p role="alert" className="note-cell-error">{execError}</p>}
    {!isManagedView && !isDataProject && !isNoteQuery && (canonicalSql || editing) && (
      <details
        open={sqlOpen}
        onToggle={(event) => setSqlOpen(event.currentTarget.open)}
        className="note-sql-query"
      >
        <summary><TechnologyIcon name={isLocalDuckDb ? 'sql' : 'postgresql'} size={12} /> {isLocalDuckDb ? 'DuckDB SQL' : 'PostgreSQL'}</summary>
        {editing ? (
          <div className="note-cell-editor">
            <HighlightedCodeInput
              ref={editorRef}
              aria-label="Edit SQL query"
              language="sql"
              value={sqlDraft}
              onChange={(e) => setSqlDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleRunSql();
                }
              }}
              minHeight={84}
            />
            <div className="note-cell-editor-bar">
              <span>Runs locally in your browser (DuckDB-WASM). Refresh or click Reset to restore saved query.</span>
              <span className="note-cell-editor-hint">⌘/Ctrl+↵ to run</span>
            </div>
          </div>
        ) : (
          <NoteCodeBlock code={activeSql} language="sql" />
        )}
      </details>
    )}
    <div className="note-sql-results">
      {!isChart && resultMeta}
      {resultStatus === 'Run failed' && <p>{attrs.run.diagnostic}</p>}
      {columns.length > 0 && (rows.length > 0 || isKpi) ? isKpi ? (
        <NoteBigValue
          caption={attrs.queryName || 'SQL results'}
          columns={columns}
          rows={rows}
          config={attrs.kpiConfig}
          fallbackTitle={attrs.chartTitle || attrs.viewName || attrs.sourceQueryName || attrs.queryName || ''}
        />
      ) : table ? (
        <NoteDataTable
          caption={attrs.queryName || 'SQL results'}
          columns={columns}
          rows={rows}
          columnFormats={attrs.columnFormats}
          showSearch={attrs.showSearch !== false}
          pageSize={15}
        />
      ) : <>
        <div className="note-chart-caption">
          <h3 className="note-card-title">{chartTitle}</h3>
          <label>{aggregated ? 'Groups' : 'Rows'} <NoteSelect label="Chart rows" value={String(rowLimit)}
            onValueChange={value => setRowOverride(Number(value))}
            options={[
              ...[...new Set([20, 50, 100, 250, 500, savedLimit])].filter(limit => limit > 0).sort((a, b) => a - b)
                .map(limit => ({ value: String(limit), label: `Top ${limit}` })),
              { value: '0', label: 'All rows' },
            ]} /></label>
        </div>
        {selectedMetrics.length ? <div className="note-chart" data-chart-type={chartType}><NoteChart chartType={chartType} chartData={chartData} pieData={pieData} xAxisCol={xAxisCol} selectedMetrics={selectedMetrics} theme={theme} rawColumns={columns} rawRows={limitedRows} chartConfig={attrs.chartConfig} compactLegend /></div> : <p>No numeric metrics to visualize.</p>}
      </> : <>
        {isChart && <div className="note-chart-caption"><h3 className="note-card-title">{chartTitle}</h3></div>}
        <p className="note-cell-empty">{columns.length ? (activeFilterCount > 0 ? 'No rows match the active filters.' : 'No rows returned') : 'No saved query results.'}</p>
      </>}
      {isChart && resultMeta}
    </div>
    {showLinkedChartFooter && toolbar}
  </section>;
}

const NOTE_LAYOUT_PRESETS = new Set(['columns-2', 'columns-3', 'bento']);

function blockLayoutWidth(node) {
  if (!node || typeof node !== 'object') return 'full';
  if (node.type === 'sqlCell' || node.type === 'evidenceCell') {
    if (node.attrs?.hideOnPublish) return 'hidden';
    const w = node.attrs?.layoutWidth;
    return w === '1/2' || w === '1/3' ? w : 'full';
  }
  if (node.type === 'noteFilter') {
    const w = node.attrs?.layoutWidth;
    return w === '1/2' || w === '1/3' ? w : 'full';
  }
  return 'full';
}

function renderBlockList(nodes, theme, pathPrefix, ignoreInlineFontFamily, panelId, inLayout = false, startIndex = 0) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const output = [];
  let gridBucket = [];

  const flushGrid = (flushKey) => {
    if (!gridBucket.length) return;
    output.push(
      <div key={`bi-grid-${flushKey}`} className="note-bi-grid">
        {gridBucket.map(({ node, width, index }) => (
          <div
            key={index}
            className="note-bi-grid-item"
            data-bi-width={width === '1/2' ? 'half' : 'third'}
          >
            {block(node, index, theme, `${pathPrefix}-${index}`, ignoreInlineFontFamily, panelId, inLayout)}
          </div>
        ))}
      </div>,
    );
    gridBucket = [];
  };

  for (let offset = 0; offset < nodes.length; offset++) {
    const index = startIndex + offset;
    const child = nodes[offset];
    const width = blockLayoutWidth(child);
    if (width === 'hidden') continue;
    if (width === '1/2' || width === '1/3') {
      gridBucket.push({ node: child, width, index });
      continue;
    }
    flushGrid(index);
    output.push(block(child, child.attrs?.blockId || index, theme, `${pathPrefix}-${index}`, ignoreInlineFontFamily, panelId, inLayout));
  }
  flushGrid('end');
  return output;
}

function PublishedTabs({ node, theme, path, ignoreInlineFontFamily }) {
  const prefix = `published-${useId()}`;
  const group = useRef(null);
  const tabs = node.content.map((panel, index) => ({ id: panel.attrs?.blockId ?? String(index), title: panel.attrs?.title || 'Tab' }));
  const [selected, setSelected] = useState(tabs[0]?.id);
  const activeId = tabs.some(tab => tab.id === selected) ? selected : tabs[0]?.id;

  useLayoutEffect(() => {
    const target = group.current;
    const reveal = event => setSelected(event.detail);
    target.addEventListener(NOTE_TAB_REVEAL, reveal);
    return () => target.removeEventListener(NOTE_TAB_REVEAL, reveal);
  }, []);

  return <div ref={group} className="note-tabs" data-note-tabs="">
    <NoteTabBar tabs={tabs} activeId={activeId} prefix={prefix} onActivate={setSelected} />
    <div className="note-tabs-panels">
      {node.content.map((panel, index) => {
        const { id } = tabs[index];
        const ids = noteTabDomIds(prefix, id);
        const hidden = id !== activeId;
        return <div key={id} className="note-tab-panel" data-note-tab-panel="" data-block-id={id}
          role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} hidden={hidden} inert={hidden} tabIndex={0}>
          {renderBlockList(panel.content, theme, `${path}-${index}`, ignoreInlineFontFamily, id)}
        </div>;
      })}
    </div>
  </div>;
}

function PublishedLayout({ node, theme, path, ignoreInlineFontFamily, panelId }) {
  if (!Array.isArray(node.content) || !node.content.length) return null;
  const preset = NOTE_LAYOUT_PRESETS.has(node.attrs?.preset) ? node.attrs.preset : 'columns-2';
  return (
    <div
      className="note-layout"
      data-note-layout=""
      data-layout-preset={preset}
      data-block-id={node.attrs?.blockId || undefined}
    >
      <div className="note-layout-grid" data-layout-preset={preset}>
        {node.content.map((slot, index) => (
          <div
            key={slot.attrs?.blockId || index}
            className="note-layout-slot"
            data-note-layout-slot=""
            data-block-id={slot.attrs?.blockId || undefined}
          >
            <div className="note-layout-slot-content">
              {renderBlockList(slot.content, theme, `${path}-${index}`, ignoreInlineFontFamily, panelId, true)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NoteExpandableCard({ title, children, defaultOpen, blockId }) {
  // Native disclosure owns expansion after mount, including when a heading link reveals the card.
  const initialOpen = useRef(defaultOpen);
  const body = useRef(null);
  const summary = useRef(null);
  const bodyHadFocus = useRef(false);
  return <details className="note-card note-toggle" data-type="toggle" data-block-id={blockId} open={initialOpen.current}
    onToggle={event => {
      if (event.target !== event.currentTarget || event.currentTarget.open) return;
      if (bodyHadFocus.current || body.current?.contains(document.activeElement)) summary.current?.focus({ preventScroll: true });
      bodyHadFocus.current = false;
    }}>
    <summary ref={summary} className="note-card-disclosure">
      {title ?? <span className="note-card-label">{NOTE_TOGGLE_FALLBACK}</span>}
      <ChevronRight className="note-card-chevron" aria-hidden="true" />
    </summary>
    {children && <div ref={body} className="note-card-body"
      onFocusCapture={() => { bodyHadFocus.current = true; }}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget) && (event.relatedTarget || event.currentTarget.parentElement.open)) {
          bodyHadFocus.current = false;
        }
      }}>
      {children}
    </div>}
  </details>;
}

function block(node, key, theme, path, ignoreInlineFontFamily, panelId, inLayout = false) {
  if (!node) return null;
  const attrs = node.attrs || {};
  const renderChild = (child, index) => block(child, index, theme, `${path}-${index}`, ignoreInlineFontFamily, panelId, inLayout);
  const children = () => node.content?.map(renderChild);
  const inlineChildren = () => node.content?.length ? node.content.map((child, index) => inline(child, index, ignoreInlineFontFamily)) : <br />;
  const align = ['left', 'center', 'right', 'justify'].includes(attrs.textAlign) ? { textAlign: attrs.textAlign } : undefined;
  switch (node.type) {
    case 'doc': return <React.Fragment key={key}>{renderBlockList(node.content, theme, path, ignoreInlineFontFamily)}</React.Fragment>;
    case 'noteTabs': return node.content?.length ? <PublishedTabs key={key} {...{node, theme, path, ignoreInlineFontFamily}} /> : null;
    case 'noteLayout': return <PublishedLayout key={key} {...{node, theme, path, ignoreInlineFontFamily, panelId}} />;
    case 'text': case 'hardBreak': return inline(node, key, ignoreInlineFontFamily);
    case 'paragraph': return <p key={key} style={align}>{inlineChildren()}</p>;
    case 'heading': return React.createElement(`h${Math.max(1, Math.min(3, Number(attrs.level) || 2))}`, { key, id: noteHeadingFragment(path, (panelId || inLayout) && attrs.blockId), style: align }, inlineChildren());
    case 'codeBlock': return <CodeBlock key={key} node={node} />;
    case 'bulletList': return <ul key={key}>{children()}</ul>;
    case 'orderedList': return <ol key={key} start={Number(attrs.start) || 1}>{children()}</ol>;
    case 'listItem': return <li key={key}>{children()}</li>;
    case 'taskList': return <ul key={key} data-type="taskList">{children()}</ul>;
    case 'taskItem': return <li key={key} data-type="taskItem" data-checked={Boolean(attrs.checked)}><label><input type="checkbox" checked={Boolean(attrs.checked)} disabled aria-label="Checklist item" /><span /></label><div>{children()}</div></li>;
    case 'blockquote': return <blockquote key={key}>{children()}</blockquote>;
    case 'horizontalRule': return <hr key={key} />;
    case 'image': return <figure key={key} className="note-media"><NoteImage src={attrs.src} alt={attrs.alt || ''} title={attrs.title} width={attrs.width || undefined} height={attrs.height || undefined} />{attrs.caption && <figcaption>{attrs.caption}</figcaption>}</figure>;
    case 'video': return <NoteVideo key={`${key}-${attrs.src}`} src={attrs.src} poster={attrs.poster} caption={attrs.caption} />;
    case 'table': {
      const widths = node.content?.[0]?.content?.flatMap(cell => Array.from({ length: Number(cell.attrs?.colspan) || 1 }, (_, index) => Number(cell.attrs?.colwidth?.[index]) || 0)) || [];
      const width = widths.length && widths.every(Boolean) ? widths.reduce((sum, value) => sum + value, 0) : undefined;
      return <div key={key} className="note-table-scroll"><table style={width ? { width, minWidth: width } : undefined}><colgroup>{widths.map((value, index) => <col key={index} style={value ? { width: value } : undefined} />)}</colgroup><tbody>{children()}</tbody></table></div>;
    }
    case 'tableRow': return <tr key={key}>{children()}</tr>;
    case 'tableCell': case 'tableHeader': return React.createElement(node.type === 'tableHeader' ? 'th' : 'td', { key, colSpan: Number(attrs.colspan) || 1, rowSpan: Number(attrs.rowspan) || 1 }, children());
    case 'callout': return <div key={key} className="note-callout" data-type="callout"><span className="note-callout-icon"><NoteIcon icon={attrs.icon || attrs.emoji || 'Lightbulb'} size={18} /></span><div>{children()}</div></div>;
    case 'toggle': {
      const { title, label, body, bodyStart } = noteToggleParts(node);
      const titleContent = label ? <NoteInlineContent content={title.content} ignoreInlineFontFamily={ignoreInlineFontFamily} /> : NOTE_TOGGLE_FALLBACK;
      const summary = title?.type === 'heading'
        ? React.createElement(`h${Math.max(1, Math.min(3, Number(title.attrs?.level) || 2))}`, {
          id: noteHeadingFragment(`${path}-0`, (panelId || inLayout) && title.attrs?.blockId), className: 'note-card-label',
        }, titleContent)
        : <span className="note-card-label">{titleContent}</span>;
      const bodyBlocks = renderBlockList(body, theme, path, ignoreInlineFontFamily, panelId, inLayout, bodyStart);
      return <NoteExpandableCard key={key} blockId={attrs.blockId} title={summary} defaultOpen={attrs.open !== false}>
        {bodyBlocks?.length ? bodyBlocks : null}
      </NoteExpandableCard>;
    }
    case 'details': return <details key={key} className="note-toggle" open={attrs.open !== false}>{children()}</details>;
    case 'detailsSummary': return <summary key={key}>{children()}</summary>;
    case 'detailsContent': return <div key={key}>{children()}</div>;
    case 'artifact': case 'importedResult': case 'dashboardEmbed': return <SavedArtifact key={key} type={node.type} attrs={attrs} />;
    case 'datasetCard': return <DatasetCard key={key} attrs={attrs} theme={theme} queryKey={publishedDatasetCellKey(node, path)} />;
    case 'pythonCell': return <PythonCell key={key} attrs={attrs} theme={theme} cellKey={noteWasmCellKey(node, path)} />;
    case 'sqlCell': case 'evidenceCell': return attrs.hideOnPublish ? null : <SqlCell key={key} attrs={attrs} theme={theme} cellKey={noteWasmCellKey(node, path)} />;
    case 'noteFilter': return <NoteFilterControl key={key} attrs={attrs} />;
    default: return <React.Fragment key={key}>{children()}</React.Fragment>;
  }
}

export function NoteDocument({ blocks, theme = 'light', className = '', style, artifactAdapter, ignoreInlineFontFamily = false }) {
  useEffect(() => {
    if (!ignoreInlineFontFamily) requestDocumentFonts(blocks);
  }, [blocks, ignoreInlineFontFamily]);
  const document = useMemo(() => normalizeNoteLinks(getNoteDocument(blocks)), [blocks]);
  return (
    <div className={`note-document ${className}`} style={style} data-note-document="" role="document" onClick={event => {
      const href = event.target.closest?.('a[href^="#note-section-"]')?.getAttribute('href');
      if (!href || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const heading = Array.from(event.currentTarget.querySelectorAll('[id]')).find(element => `#${element.id}` === href);
      if (heading) revealNoteTarget(heading, target => target.scrollIntoView({ block: 'start' }));
    }}>
      <NotePublishedSandboxProvider document={document} theme={theme}>
        {(effectiveDocument) => (
          <NoteBiProvider document={effectiveDocument} urlSync={true}>
            <NoteArtifactsContext.Provider value={artifactAdapter}>
              {block(effectiveDocument, 0, theme, '0', ignoreInlineFontFamily)}
            </NoteArtifactsContext.Provider>
          </NoteBiProvider>
        )}
      </NotePublishedSandboxProvider>
    </div>
  );
}
