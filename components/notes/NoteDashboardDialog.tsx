import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { DashboardPreview, type DashboardData } from '@memolab/ui/artifacts/dashboard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { dashboardDefaults } from '../../lib/native-agent/noteArtifactNodes';
import { NoteArtifactReader } from './NoteArtifactReader';
import './note-dashboard-dialog.css';

const apiRoot = (noteId: string) => `/api/notes/${encodeURIComponent(noteId)}`;

async function dashboardRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || 'The dashboard request failed. Try again.');
  return data;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export function DashboardBlock({ noteId, attrs }: { noteId: string; attrs: any }) {
  const { blockId, provider, url, dashboardId } = attrs;
  const source = JSON.stringify([noteId, blockId, provider, url, dashboardId]);
  const [resolution, setResolution] = useState<{ source: string; data: DashboardData | null }>();

  useEffect(() => {
    if (!blockId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;

    async function load() {
      try {
        const data = await dashboardRequest<DashboardData>(`${apiRoot(noteId)}/dashboards/${encodeURIComponent(blockId)}/descriptor`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (data.provider === provider && data.url === url && (provider !== 'superset' || data.dashboardId === dashboardId)) {
          setResolution({ source, data });
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      // A new or edited block may still be waiting for the note's autosave.
      if (++attempts < 4) timer = setTimeout(load, 2000);
      else setResolution({ source, data: null });
    }

    timer = setTimeout(load, 700);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [noteId, blockId, provider, url, dashboardId, source]);

  const descriptor = resolution?.source === source ? resolution.data : null;
  return <DashboardPreview
    data={{ ...attrs, domain: descriptor?.domain, tokenUrl: descriptor?.tokenUrl, live: descriptor?.live }}
    checking={Boolean(blockId && resolution?.source !== source)}
    fallback={attrs.fallback ? <NoteArtifactReader noteId={noteId} attrs={{ ...attrs.fallback, layout: 'inline' }} /> : undefined}
  />;
}

type DashboardConfig = { enabled: boolean; supersetIds: string[] };
type FallbackImage = { artifactId: string; versionId: string; name: string };

export function NoteDashboardDialog({ noteId, initial, onClose, onApply }: { noteId: string; initial?: any; onClose: () => void; onApply: (attrs: any) => void }) {
  const [attrs, setAttrs] = useState({ ...dashboardDefaults, ...initial });
  const [height, setHeight] = useState(() => String(attrs.height));
  const [config, setConfig] = useState<DashboardConfig | 'loading' | 'error'>('loading');
  const [images, setImages] = useState<FallbackImage[] | 'loading' | 'error'>('loading');
  const [fallback, setFallback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const fieldId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const root = apiRoot(noteId);
  const settings = typeof config === 'object' ? config : null;
  const unavailable = config === 'error' || images === 'error';
  const noSupersetDashboard = attrs.provider === 'superset' && settings?.supersetIds.length === 0;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void dashboardRequest<DashboardConfig>(`${root}/dashboard-config`, { signal }).then(data => {
      if (!signal.aborted) setConfig(data);
    }).catch(() => { if (!signal.aborted) setConfig('error'); });
    void dashboardRequest<FallbackImage[]>(`${root}/artifacts/fallback-images`, { signal }).then(data => {
      if (!signal.aborted) setImages(data);
    }).catch(() => { if (!signal.aborted) setImages('error'); });
    return () => controller.abort();
  }, [root, reload]);

  function retryOptions() {
    heading.current?.focus();
    setConfig(current => current === 'error' ? 'loading' : current);
    setImages(current => current === 'error' ? 'loading' : current);
    setReload(current => current + 1);
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings?.enabled || noSupersetDashboard || busy) return;
    const next = { ...attrs, title: attrs.title.trim(), height: Number(height) };
    submit.current?.focus();
    setBusy(true);
    setError('');
    try {
      const { url } = await dashboardRequest<{ url: string }>(`${root}/dashboards/validate`, post(next));
      let picture = fallback === 'remove' ? null : next.fallback;
      const image = Array.isArray(images) ? images.find(item => item.versionId === fallback) : undefined;
      if (image) {
        const { id } = await dashboardRequest<{ id: string }>(`${root}/artifacts/${image.artifactId}/presentations`, post({
          versionId: image.versionId,
          options: { title: `${next.title} fallback`.slice(0, 200), alt: `Saved preview of ${next.title}`.slice(0, 500) },
        }));
        picture = { artifactId: image.artifactId, versionId: image.versionId, presentationId: id };
      }
      onApply({ ...next, url, fallback: picture });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The dashboard settings could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent
        className="note-dashboard-dialog"
        hideCloseButton
        onOpenAutoFocus={event => { event.preventDefault(); heading.current?.focus(); }}
        onCloseAutoFocus={event => event.preventDefault()}
        onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
        onPointerDownOutside={event => { if (busy) event.preventDefault(); }}
      >
        <header className="note-dashboard-dialog-header">
          <DialogTitle ref={heading} tabIndex={-1}>{initial ? 'Edit dashboard' : 'Insert dashboard'}</DialogTitle>
          <DialogDescription>Embed a Tableau or Superset view in this memo.</DialogDescription>
        </header>
        <form onSubmit={apply}>
          <div className="note-dashboard-dialog-body">
            {config === 'loading' && <p className="note-dashboard-message" role="status">Loading dashboard settings…</p>}
            {settings && !settings.enabled && <p className="note-dashboard-message" role="status">Dashboard authoring is disabled.</p>}
            {unavailable && (
              <div className="note-dashboard-message">
                <p role="alert">{config === 'error' ? 'Dashboard settings couldn’t load.' : 'Saved screenshots couldn’t load.'}</p>
                <Button type="button" variant="outline" onClick={retryOptions} disabled={busy}>Retry</Button>
              </div>
            )}
            <fieldset disabled={busy || !settings?.enabled} className="note-dashboard-fields">
              <label className="note-dashboard-wide">
                Title
                <Input required pattern=".*\S.*" maxLength={200} value={attrs.title} onChange={event => setAttrs({ ...attrs, title: event.target.value })} />
              </label>
              <label>
                Provider
                <select value={attrs.provider} onChange={event => setAttrs({ ...attrs, provider: event.target.value })}>
                  <option value="tableau">Tableau</option>
                  <option value="superset">Superset</option>
                </select>
              </label>
              <div>
                <label>
                  Height (px)
                  <Input type="number" required min={240} max={1000} step={1} value={height} aria-describedby={`${fieldId}-height`} onChange={event => setHeight(event.target.value)} />
                </label>
                <p className="note-dashboard-help" id={`${fieldId}-height`}>240–1,000 px</p>
              </div>
              <label className="note-dashboard-wide">
                Dashboard URL
                <Input type="url" required maxLength={2000} placeholder="https://" value={attrs.url} onChange={event => setAttrs({ ...attrs, url: event.target.value })} />
              </label>
              {attrs.provider === 'superset' && (
                <div className="note-dashboard-wide">
                  <label>
                    Embedded dashboard ID
                    <select required value={attrs.dashboardId} aria-describedby={noSupersetDashboard ? `${fieldId}-dashboard` : undefined} onChange={event => setAttrs({ ...attrs, dashboardId: event.target.value })}>
                      <option value="">Choose a configured dashboard</option>
                      {settings?.supersetIds.map(id => <option key={id}>{id}</option>)}
                    </select>
                  </label>
                  {noSupersetDashboard && <p className="note-dashboard-help" id={`${fieldId}-dashboard`}>No Superset dashboards are configured.</p>}
                </div>
              )}
              <label className="note-dashboard-wide">
                Caption <span className="note-dashboard-optional">(optional)</span>
                <Textarea rows={2} maxLength={500} value={attrs.caption} onChange={event => setAttrs({ ...attrs, caption: event.target.value })} />
              </label>
              <div className="note-dashboard-wide">
                <label>
                  Fallback screenshot <span className="note-dashboard-optional">(optional)</span>
                  <select value={fallback} aria-describedby={`${fieldId}-screenshot`} onChange={event => setFallback(event.target.value)}>
                    <option value="">{attrs.fallback ? 'Keep current screenshot' : 'None'}</option>
                    {attrs.fallback && <option value="remove">Remove screenshot</option>}
                    {Array.isArray(images) && images.map(item => <option key={item.versionId} value={item.versionId}>{item.name}</option>)}
                  </select>
                </label>
                <p className="note-dashboard-help" id={`${fieldId}-screenshot`}>{images === 'loading' ? 'Loading saved screenshots…' : 'Shown when the live view is closed or unavailable.'}</p>
              </div>
            </fieldset>
          </div>
          <footer className="note-dashboard-dialog-footer">
            {error && <p role="alert">{error}</p>}
            <div>
              <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
              <Button type="submit" ref={submit} disabled={!settings?.enabled || noSupersetDashboard} aria-disabled={busy || undefined}>
                {busy ? 'Saving…' : initial ? 'Apply settings' : 'Insert dashboard'}
              </Button>
            </div>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
