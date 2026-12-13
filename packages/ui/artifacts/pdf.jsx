import React, { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ArtifactStatus, ArtifactToolbar } from './index.jsx';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfPreview({ url, credentials, fallback }) {
  const [pdf, setPdf] = useState(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [error, setError] = useState('');
  const canvas = useRef(null);
  const layer = useRef(null);
  const container = useRef(null);
  useEffect(() => {
    setPdf(null);
    setError('');
    setPage(1);
    const task = getDocument({ url, withCredentials: credentials === 'include', isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true, maxImageSize: 8000000 });
    let active = true;
    task.promise.then(data => { if (active) setPdf(data); }, err => {
      if (active) setError(err.name === 'PasswordException' ? 'This PDF is password protected.' : 'PDF preview could not be loaded.');
    });
    return () => { active = false; void task.destroy(); };
  }, [url, credentials]);

  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let stopped = false;
    let render;
    let text;
    let documentPage;
    const surface = canvas.current;
    const overlay = layer.current;
    setError('');
    void pdf.getPage(page).then(async item => {
      if (stopped) return;
      documentPage = item;
      const unit = item.getViewport({ scale: 1 });
      if (!unit.width || !unit.height) throw new Error('Empty page');
      const fit = Math.min(1, (container.current.clientWidth || 600) / unit.width);
      const viewport = item.getViewport({ scale: Math.min(fit * scale, Math.sqrt(4000000 / (unit.width * unit.height))) });
      surface.width = Math.ceil(viewport.width);
      surface.height = Math.ceil(viewport.height);
      overlay.replaceChildren();
      overlay.style.setProperty('--scale-factor', viewport.scale);
      overlay.style.setProperty('--total-scale-factor', viewport.scale);
      overlay.style.width = `${viewport.width}px`;
      overlay.style.height = `${viewport.height}px`;
      render = item.render({ canvas: surface, viewport });
      text = new TextLayer({ textContentSource: item.streamTextContent(), container: overlay, viewport });
      await Promise.all([render.promise, text.render()]);
    }).catch(() => { if (!stopped) setError('This PDF page could not be rendered.'); });
    return () => {
      stopped = true;
      render?.cancel();
      text?.cancel();
      documentPage?.cleanup();
    };
  }, [pdf, page, scale]);
  return <div ref={container} className="artifact-pdf">
    {pdf && <ArtifactToolbar>
      <button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous page</button>
      <span aria-live="polite">Page {page} of {pdf.numPages}</span>
      <button type="button" disabled={page >= pdf.numPages} onClick={() => setPage(value => value + 1)}>Next page</button>
      <button type="button" onClick={() => setScale(1)}>Fit</button>
      <button type="button" disabled={scale <= 0.5} onClick={() => setScale(value => value - 0.25)}>Zoom out</button>
      <button type="button" disabled={scale >= 3} onClick={() => setScale(value => value + 0.25)}>Zoom in</button>
    </ArtifactToolbar>}
    {error && <ArtifactStatus error>{error} {fallback && <a href={fallback}>Download PDF</a>}</ArtifactStatus>}
    {!error && !pdf && <ArtifactStatus>Loading PDF…</ArtifactStatus>}
    <div className="artifact-pdf-scroll" hidden={!pdf}><div className="artifact-pdf-page"><canvas ref={canvas} aria-label={`PDF page ${page}`} /><div ref={layer} className="textLayer" /></div></div>
  </div>;
}
