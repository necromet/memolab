import React, { Component, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Maximize2 } from 'lucide-react';
import Markdown from 'react-markdown';
import { HighlightedCode } from '../note-code.jsx';
import ArtifactDialog from './dialog.jsx';
import './artifacts.css';

const PdfPreview = lazy(() => import('./pdf.jsx'));

export function createArtifactSource(url, { credentials = 'omit' } = {}) {
  if (!url) return null;
  return {
    credentials,
    async load(signal, summary = false) {
      const base = new URL(url, window.location.href);
      if (summary) base.searchParams.set('summary', '1');
      const response = await fetch(base, { credentials, signal, cache: 'no-store' });
      if (!response.ok) throw new Error('The artifact could not be loaded.');
      const data = await response.json();
      const asset = value => value?.startsWith('/') ? new URL(value, base.origin).href : value;
      const resolve = item => {
        if (!item || typeof item !== 'object') return;
        if (Array.isArray(item)) { item.forEach(resolve); return; }
        if (item.src) item.src = asset(item.src);
        if (item.downloadUrl) item.downloadUrl = asset(item.downloadUrl);
        if (item.originalDownloadUrl) item.originalDownloadUrl = asset(item.originalDownloadUrl);
        Object.values(item).forEach(resolve);
      };
      resolve(data);
      return data;
    },
  };
}

export function ArtifactStatus({ children, error = false }) {
  return <p className="artifact-status" role={error ? 'alert' : 'status'}>{children}</p>;
}

export function ArtifactToolbar({ children }) {
  return <div className="artifact-toolbar">{children}</div>;
}

export function ArtifactFrame({ children, compact = false }) {
  return <div className={`artifact-frame${compact ? ' artifact-frame-compact' : ''}`}>{children}</div>;
}

export function CodePreview({ text, language = 'text' }) {
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState('');
  return <div className="artifact-code">
    <ArtifactToolbar>
      <button type="button" onClick={() => setWrap(value => !value)} aria-pressed={wrap}>Wrap lines</button>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(text || ''); setCopied('Copied'); } catch { setCopied('Copy unavailable'); }
      }}>Copy</button>
      <span role="status">{copied}</span>
    </ArtifactToolbar>
    <pre className={wrap ? 'artifact-code-wrap' : undefined}>{text?.length <= 90000 ? <HighlightedCode code={text || ''} language={language} /> : <code>{text}</code>}</pre>
  </div>;
}

const https = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
};

function SafeMarkdown({ text, attachments = [] }) {
  const images = new Map(attachments.map(item => [item.name, item.src]));
  return <Markdown skipHtml urlTransform={value => {
    if (value.startsWith('attachment:')) {
      try { return images.get(decodeURIComponent(value.slice(11))) || ''; } catch { return ''; }
    }
    return https(value) || '';
  }} components={{
    img: ({ src, alt }) => [...images.values()].includes(src) ? <img src={src} alt={alt || ''} loading="lazy" /> : <span>{alt}</span>,
    a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>,
  }}>{text || ''}</Markdown>;
}

export function DataTablePreview({ data, interactive = true }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(null);
  const [showFormulas, setShowFormulas] = useState(false);
  const rows = data.rows || [];
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const headings = Array.from({ length: columns }, (_, index) => data.header && rows[0]?.[index] || `Column ${index + 1}`);
  const display = useMemo(() => {
    const filtered = (data.header ? rows.slice(1) : rows).filter(row => !query || row.some(cell => String(cell).toLowerCase().includes(query.toLowerCase())));
    if (sort) filtered.sort((left, right) => sort.direction * String(left[sort.column] ?? '').localeCompare(String(right[sort.column] ?? ''), undefined, { numeric: true }));
    return filtered;
  }, [data.header, rows, query, sort]);
  const missing = data.missingValues || 0;
  return <div className="artifact-data">
    {interactive && <ArtifactToolbar>
      <label>Search preview <input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {data.formulas?.length > 0 && <button type="button" aria-pressed={showFormulas} onClick={() => setShowFormulas(value => !value)}>Inspect formulas</button>}
    </ArtifactToolbar>}
    <ArtifactStatus>{display.length} preview rows · {columns} columns{data.rowCount > rows.length ? ` · ${data.rowCount} source rows` : ''}{data.truncated ? ' · Preview truncated' : ''}{missing ? ` · ${missing} formulas lack saved values` : ''}</ArtifactStatus>
    {display.length ? <div className="artifact-table-scroll" tabIndex={0} role="region" aria-label={data.name || 'Saved table'}>
      <table><thead><tr>{headings.map((heading, index) => <th key={index} scope="col" aria-sort={sort?.column === index ? sort.direction > 0 ? 'ascending' : 'descending' : undefined}>{interactive ?
        <button type="button" onClick={() => setSort(previous => ({ column: index, direction: previous?.column === index ? -previous.direction : 1 }))}>{heading}</button> : heading}</th>)}</tr></thead>
        <tbody>{display.map((row, index) => <tr key={index}>{headings.map((_, col) => <td key={col}>{row[col] ?? ''}</td>)}</tr>)}</tbody></table>
    </div> : <ArtifactStatus>{query ? 'No matching preview rows.' : 'No data rows.'}</ArtifactStatus>}
    {showFormulas && <ul>{data.formulas.map(formula => <li key={`${formula.row}.${formula.column}`}>Row {formula.row}, column {formula.column} · <code>={formula.text}</code>{formula.missing && ' · No saved value'}</li>)}</ul>}
  </div>;
}

export function SpreadsheetPreview({ sheets }) {
  const [active, select] = useState(0);
  const sheet = sheets[active] || sheets[0];
  if (!sheet) return <ArtifactStatus>No published sheets.</ArtifactStatus>;
  return <>
    {sheets.length > 1 && <ArtifactToolbar><label>Worksheet <select value={active} onChange={event => select(Number(event.target.value))}>{sheets.map((item, index) => <option value={index} key={index}>{item.name}</option>)}</select></label></ArtifactToolbar>}
    {sheet.delimiter && <ArtifactStatus>Delimiter {sheet.delimiter === '\t' ? 'Tab' : sheet.delimiter}{sheet.encoding && ` · ${sheet.encoding}`}</ArtifactStatus>}
    <DataTablePreview key={active} data={sheet} />
  </>;
}

function ChartPreview({ output }) {
  const values = output.points.map(([, value]) => value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const scale = value => 154 - 144 * (value - min) / (max - min || 1);
  const step = 380 / output.points.length;
  const points = output.points.map(([, y], index) => [10 + step * (index + 0.5), scale(y)]);
  return <figure className="artifact-chart">
    <svg viewBox="0 0 400 164" role="img" aria-label={`Saved ${output.chart} chart, ${points.length} values`}>
      <line x1="10" x2="390" y1={scale(0)} y2={scale(0)} stroke="currentColor" opacity=".4" />
      {output.chart === 'line' && <polyline points={points.map(point => point.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" />}
      {points.map(([x, y], index) => output.chart === 'line'
        ? <circle key={index} cx={x} cy={y} r="2" fill="currentColor"><title>{String(output.points[index][0])}: {values[index]}</title></circle>
        : <rect key={index} x={x - step * 0.35} y={Math.min(y, scale(0))} width={step * 0.7} height={Math.abs(y - scale(0))} fill="currentColor"><title>{String(output.points[index][0])}: {values[index]}</title></rect>)}
    </svg>
    <details><summary>Chart data</summary><DataTablePreview data={{ name: 'Chart data', header: true, rows: [['Label', 'Value'], ...output.points] }} /></details>
  </figure>;
}

function ArtifactImage({ src, alt }) {
  const [failure, setFailure] = useState(null);
  if (failure === src) return <ArtifactStatus error>Image unavailable. <button type="button" onClick={() => setFailure(null)}>Retry image</button></ArtifactStatus>;
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailure(src)} />;
}

export function SavedOutputView({ output }) {
  switch (output.kind) {
    case 'image': return <ArtifactImage src={output.src} alt={output.alt || 'Saved plot'} />;
    case 'table': return <DataTablePreview data={output} interactive={false} />;
    case 'chartSpec': return <ChartPreview output={output} />;
    case 'metric': return <p>{output.label} <strong>{output.value} {output.unit}</strong></p>;
    case 'error':
    case 'text': return <div><pre className={output.kind === 'error' ? 'artifact-output-error' : undefined}>{output.text}</pre>{output.omittedCharacters > 0 && <ArtifactStatus>{output.omittedCharacters} characters omitted.</ArtifactStatus>}</div>;
    default: return <ArtifactStatus>{output.reason || 'Preview is unavailable.'}</ArtifactStatus>;
  }
}

export function NotebookPreview({ data }) {
  const [active, select] = useState(0);
  const cell = data.cells?.[active];
  if (!cell) return <ArtifactStatus>This notebook contains no selected cells.</ArtifactStatus>;
  return <>
    <ArtifactToolbar>
      <button type="button" onClick={() => select(active - 1)} disabled={!active}>Previous cell</button>
      <label>Cell <select value={active} onChange={event => select(Number(event.target.value))}>{data.cells.map((item, index) => <option value={index} key={index}>{index + 1} of {data.cells.length} · {item.type}</option>)}</select></label>
      <button type="button" onClick={() => select(active + 1)} disabled={active + 1 >= data.cells.length}>Next cell</button>
    </ArtifactToolbar>
    {(data.warnings || []).map(warning => <ArtifactStatus key={warning}>{warning}</ArtifactStatus>)}
    <div key={active}>
      {cell.caption && <p>{cell.caption}</p>}
      {cell.type === 'markdown' && <SafeMarkdown text={cell.source} attachments={cell.attachments} />}
      {cell.type === 'raw' && <><ArtifactStatus>Raw notebook cell</ArtifactStatus><pre>{cell.source}</pre></>}
      {cell.type === 'code' && cell.source !== undefined && <details open={!data.codeCollapsed}><summary>Code</summary><CodePreview text={cell.source} language="python" /></details>}
      {cell.sourceOmitted > 0 && <ArtifactStatus>{cell.sourceOmitted} source characters omitted.</ArtifactStatus>}
      {cell.outputs?.map((output, index) => <SavedOutputView key={index} output={output} />)}
      {cell.outputs?.length === 0 && <ArtifactStatus>{cell.noSavedResults ? 'This cell has no saved results. Run it externally and save the notebook with outputs.' : 'No results selected.'}</ArtifactStatus>}
      {cell.omittedOutputs > 0 && <ArtifactStatus>{cell.omittedOutputs} outputs omitted at the preview limit.</ArtifactStatus>}
    </div>
  </>;
}

export function MediaPreview({ data, credentials }) {
  const { mime, src } = data;
  if (mime === 'application/pdf') return <Suspense fallback={<ArtifactStatus>Loading PDF reader…</ArtifactStatus>}><PdfPreview url={src} credentials={credentials} fallback={data.downloadUrl} /></Suspense>;
  if (mime?.startsWith('image/')) return <ArtifactImage src={src} alt={data.alt || data.title || 'Artifact image'} />;
  if (mime?.startsWith('audio/')) return <audio controls preload="none" src={src} />;
  return <video controls preload="metadata" src={src} />;
}

export function ArtifactPreview({ data, credentials }) {
  switch (data.kind) {
    case 'notebook': return <NotebookPreview data={data} />;
    case 'spreadsheet': return <SpreadsheetPreview sheets={data.sheets || []} />;
    case 'media': return <MediaPreview data={data} credentials={credentials} />;
    case 'text': return <CodePreview text={data.text} language={data.language} />;
    case 'markdown': return <SafeMarkdown text={data.text} />;
    case 'document': return <div>{data.parts?.map((part, index) => part.kind === 'heading' ? <p key={index}><strong>{part.text}</strong></p> : part.kind === 'image' ? <SavedOutputView output={part} key={index} /> : <p key={index}>{part.text}</p>)}</div>;
    case 'saved-output': return <SavedOutputView output={data.output} />;
    case 'entries': return <ul>{data.entries.map(({ name, size }, index) => <li key={index}>{name} · {size.toLocaleString()} bytes</li>)}</ul>;
    default: return <ArtifactStatus>{data.reason || 'Preview is unavailable for this file.'}</ArtifactStatus>;
  }
}

class ArtifactBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <ArtifactStatus error>Preview is unavailable. <button type="button" onClick={() => this.setState({ failed: false })}>Retry</button></ArtifactStatus> : this.props.children;
  }
}

export function ArtifactCard({ source, layout = 'card', renderSettings, showOriginalDownload = false }) {
  const [state, setState] = useState({ loading: true });
  const [attempt, retry] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [full, setFull] = useState(null);
  const [fullError, setFullError] = useState('');
  const expand = useRef(null);
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    setState({ loading: true });
    setFull(null);
    const load = async () => {
      try { return await source.load(controller.signal, layout === 'card'); }
      catch (error) {
        if (!showOriginalDownload || layout === 'card' || controller.signal.aborted) throw error;
        const summary = await source.load(controller.signal, true);
        return { ...summary, kind: 'unsupported', reason: summary.reason || 'Preview is unavailable.' };
      }
    };
    load().then(data => { if (!controller.signal.aborted) setState({ data }); }, error => {
      if (!controller.signal.aborted) setState({ error: error.message });
    });
    return () => controller.abort();
  }, [source, attempt, layout, showOriginalDownload]);
  useEffect(() => {
    if (!expanded || !source || layout !== 'card') return;
    const controller = new AbortController();
    setFullError('');
    source.load(controller.signal).then(data => {
      if (!controller.signal.aborted) setFull(data);
    }, error => {
      if (!controller.signal.aborted) setFullError(error.message);
    });
    return () => controller.abort();
  }, [expanded, layout, source]);
  if (!source) return <ArtifactStatus>Artifact unavailable.</ArtifactStatus>;
  if (state.loading) return <ArtifactStatus>Loading saved artifact…</ArtifactStatus>;
  if (state.error) return <ArtifactStatus error>{state.error} <button type="button" onClick={() => retry(value => value + 1)}>Retry</button></ArtifactStatus>;
  const { data } = state;
  const datasetFormat = data.mime === 'text/csv' ? 'CSV' : data.mime === 'text/tab-separated-values' ? 'TSV' : '';
  const original = showOriginalDownload && data.originalDownloadUrl;
  const downloadLinks = <>
    {original && <a href={original} download data-artifact-download aria-label={`Download original ${data.filename}`}>Download original</a>}
    {data.downloadUrl && (!original || data.downloadKind === 'selected') && <a href={data.downloadUrl} data-artifact-download>{data.downloadKind === 'selected' ? 'Download selection' : datasetFormat ? `Download original ${datasetFormat}` : 'Download original'}</a>}
  </>;
  const preview = () => {
    if (layout === 'card' && !full) return fullError ? <ArtifactStatus error>{fullError} Close the preview and reopen it to retry.</ArtifactStatus> : <ArtifactStatus>Loading preview…</ArtifactStatus>;
    const previewData = full || data;
    const inlineOriginal = original && !expanded && previewData.downloadKind === 'original';
    return <ArtifactBoundary><ArtifactPreview data={inlineOriginal ? { ...previewData, downloadUrl: undefined } : previewData} credentials={source.credentials} /></ArtifactBoundary>;
  };
  return <section className="artifact-card" aria-label={data.title}>
    <header className="artifact-header">
      <FileText size={19} aria-hidden="true" />
      <div><strong>{data.title}</strong><small>{original
        ? [data.filename !== data.title && data.filename, datasetFormat || data.mime].filter(Boolean).join(' · ')
        : datasetFormat
        ? [data.filename !== data.title && data.filename, datasetFormat].filter(Boolean).join(' · ')
        : `Saved results${data.mime ? ` · ${data.mime.split('/').at(-1).replace('vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'XLSX').replace('vnd.openxmlformats-officedocument.wordprocessingml.document', 'DOCX')}` : ''}`}
        {data.size ? ` · ${(data.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KiB` : ''}</small></div>
      <ArtifactToolbar>
        {data.kind !== 'unsupported' && <button type="button" ref={expand} onClick={() => setExpanded(true)}><Maximize2 size={14} /> {layout === 'inline' ? 'Expand' : 'Preview'}</button>}
        {downloadLinks}
      </ArtifactToolbar>
    </header>
    {renderSettings?.(data)}
    {data.caption && <p>{data.caption}</p>}
    {data.reproducibility && <details><summary>Reproduce these results</summary><SafeMarkdown text={data.reproducibility} /></details>}
    {https(data.sourceUrl) && <a href={https(data.sourceUrl)} target="_blank" rel="noreferrer">{new URL(data.sourceUrl).hostname === 'colab.research.google.com' ? 'Open in Colab' : 'Open source'}</a>}
    {data.kind === 'unsupported' && <ArtifactStatus>{data.reason}</ArtifactStatus>}
    {layout === 'inline' && data.kind !== 'unsupported' && <ArtifactFrame compact>{!expanded && preview()}</ArtifactFrame>}
    {expanded && <ArtifactDialog title={data.title} actions={downloadLinks} onClose={() => { setExpanded(false); expand.current?.focus(); }}>
      <ArtifactFrame>{preview()}</ArtifactFrame>
    </ArtifactDialog>}
  </section>;
}
