import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { ArtifactStatus, ArtifactToolbar } from './index.jsx';
import './dashboard.css';

async function mountTableau(mount, data, signal, ready, fail) {
  const { TableauViz, TableauEventType } = await import('@tableau/embedding-api');
  signal.throwIfAborted();
  const viz = new TableauViz();
  const resize = () => {
    viz.width = String(mount.clientWidth);
    viz.height = String(mount.clientHeight);
  };
  viz.src = data.url;
  viz.iframeAttributeLoading = 'eager';
  viz.iframeAttributeStyle = 'display: block';
  viz.addEventListener(TableauEventType.FirstInteractive, ready);
  viz.addEventListener(TableauEventType.VizLoadError, fail);
  resize();
  mount.append(viz);
  const observer = new ResizeObserver(resize);
  observer.observe(mount);
  return () => { observer.disconnect(); viz.remove(); };
}

async function mountSuperset(mount, data, signal, ready) {
  const { embedDashboard } = await import('@superset-ui/embedded-sdk');
  signal.throwIfAborted();
  const dashboard = await embedDashboard({
    id: data.dashboardId,
    supersetDomain: data.domain,
    mountPoint: mount,
    iframeTitle: data.title,
    dashboardUiConfig: { hideTitle: true },
    fetchGuestToken: async () => {
      const response = await fetch(data.tokenUrl, { cache: 'no-store', signal });
      if (!response.ok) throw new Error('Guest access unavailable');
      return (await response.json()).token;
    },
  });
  ready();
  return () => dashboard.unmount();
}

export function DashboardPreview({ data, fallback, checking = false }) {
  const source = JSON.stringify([data.provider, data.url, data.dashboardId, data.domain, data.tokenUrl, Boolean(data.live)]);
  const [view, setView] = useState(null);
  if (view && view.source !== source) setView(null);
  const session = view?.data;
  const status = view?.source === source ? view.status : 'idle';
  const mount = useRef(null);
  const viewerId = useId();
  const provider = data.provider === 'tableau' ? 'Tableau' : 'Superset';
  const loading = status === 'loading';
  const open = loading || status === 'ready';
  const failed = status === 'failed';
  const height = Number.isFinite(data.height) ? Math.max(240, Math.min(data.height, 1000)) : 540;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    const target = document.createElement('div');
    // Each attempt owns its mount so a late SDK callback cannot clear a newer frame.
    mount.current.append(target);
    let dispose;
    const stop = () => {
      if (signal.aborted) return;
      clearTimeout(timeout);
      controller.abort();
      dispose?.();
      target.remove();
    };
    const ready = () => {
      if (signal.aborted) return;
      clearTimeout(timeout);
      setView(current => current?.data === session ? { ...current, status: 'ready' } : current);
    };
    const fail = () => {
      if (signal.aborted) return;
      stop();
      setView(current => current?.data === session ? { ...current, status: 'failed' } : current);
    };
    const timeout = setTimeout(fail, 18000);
    const load = session.provider === 'tableau' ? mountTableau : mountSuperset;
    void load(target, session, signal, ready, fail).then(cleanup => {
      if (signal.aborted) cleanup();
      else dispose = cleanup;
    }, fail);
    return stop;
  }, [open, session]);

  function toggle() {
    setView(open ? null : { source, data: { ...data }, status: 'loading' });
  }

  return (
    <section className="artifact-card dashboard-preview" aria-label={data.title}>
      <header className="dashboard-preview-header">
        <div className="dashboard-preview-copy">
          <h3>{data.title}</h3>
          {data.caption && <p>{data.caption}</p>}
        </div>
        <ArtifactToolbar>
          {data.live && <button type="button" className="dashboard-preview-toggle" aria-expanded={open} aria-controls={viewerId} onClick={toggle}>
            {loading ? 'Cancel loading' : open ? 'Hide live dashboard' : failed ? 'Retry live dashboard' : 'Load live dashboard'}
          </button>}
          {data.url && <a href={data.url} target="_blank" rel="noreferrer">
            Open in {provider}<ArrowUpRight size={15} aria-hidden="true" />
          </a>}
        </ArtifactToolbar>
      </header>
      {failed && <ArtifactStatus error>The live dashboard couldn’t load. Retry or open it in {provider}.</ArtifactStatus>}
      {!data.live && <ArtifactStatus>{checking ? 'Checking live availability…' : 'Live viewing is unavailable.'}</ArtifactStatus>}
      <div id={viewerId} className="dashboard-preview-stage" style={{ '--dashboard-height': `${height}px` }} hidden={!open}>
        <div className="dashboard-preview-mount" ref={mount} inert={loading} />
        {loading && <div className="dashboard-preview-loading">Connecting to {provider}…</div>}
      </div>
      <span className="dashboard-preview-announcement" role="status">
        {loading ? `Connecting to ${provider}…` : open ? 'Live dashboard loaded.' : ''}
      </span>
      {fallback && <div className="dashboard-preview-fallback" hidden={open}>{fallback}</div>}
    </section>
  );
}
