import { useEffect, useRef, useState } from 'react';
import { Database, Download, FileCode2, FileSpreadsheet, HardDrive, Paperclip, RefreshCw, X } from 'lucide-react';
import { ArtifactPreview, SavedOutputView } from '@memolab/ui/artifacts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  DatasetAlertBanner,
  DatasetDropzone,
  DatasetFieldSelect,
  DatasetTransferProgress,
  formatCompactFileSize,
  getFileFormatBadge,
} from '../shared/DatasetModalPrimitives';
import type { InsertKind } from './tiptap-extensions/ArtifactNodes';
import type { NotesDataProjectGroup } from '../../types';
import StorageFilePicker from '../storage/StorageFilePicker';
import { isDelimitedDataset as delimited, isDelimitedStorageMime, noteArtifactVersionPath, type DatasetStorageSource } from '../../lib/notes/datasetStorage';
import { artifactImportFinished, artifactImportsPath, artifactPost as json, initializeArtifactImport, manageArtifactImport,
  noteArtifactRequest as api, pollArtifactImport, transferArtifactFile, type ArtifactImport as Operation } from '../../services/noteArtifactImports';

export type ArtifactRequest = { kind: InsertKind; file?: File; source?: DatasetStorageSource; sourceFileId?: string; attrs?: any; position?: number; edit?: boolean };
type DataProjectSource = { projectId: string; datasetId: string };
type FileChoice = { file?: File; sourceFileId?: string; dataProjectSource?: DataProjectSource };
type Selection = { key: string; outputs: number[]; caption?: string; alt?: string };
type Settings = {
  title: string; caption: string; alt: string; sourceUrl: string; reproducibility: string;
  display: 'code-and-results' | 'results-only' | 'code-only'; codeCollapsed: boolean; download: 'none' | 'selected' | 'original'; preview: boolean; header: boolean; formulas: boolean;
};
const defaults: Settings = { title: '', caption: '', alt: '', sourceUrl: '', reproducibility: '', display: 'code-and-results', codeCollapsed: true, download: 'none', preview: true, header: true, formulas: false };
function matchCells(previous: any, next: any, prior: Selection[]) {
  const matches: Selection[] = [];
  const unresolved: { cell: any; selection: Selection }[] = [];
  const used = new Set<string>();
  for (const selection of prior) {
    const cell = previous?.cells?.find((value: any) => value.key === selection.key);
    if (!cell) continue;
    const byId = cell.notebookId && next.cells.find((candidate: any) => candidate.notebookId === cell.notebookId);
    const sameSource = next.cells.filter((candidate: any) => candidate.sourceHash === cell.sourceHash && candidate.type === cell.type);
    const sameNeighbor = sameSource.filter((candidate: any) => {
      const left = Number(cell.key), right = Number(candidate.key);
      return previous.cells[left - 1]?.sourceHash === next.cells[right - 1]?.sourceHash &&
        previous.cells[left + 1]?.sourceHash === next.cells[right + 1]?.sourceHash;
    });
    const match = byId || (sameSource.length === 1 ? sameSource[0] : sameNeighbor.length === 1 ? sameNeighbor[0] : null);
    if (!match || match.sourceHash !== cell.sourceHash || used.has(match.key) || selection.outputs.some(index => index >= match.outputs.length)) {
      unresolved.push({ cell, selection });
    } else {
      used.add(match.key);
      matches.push({ ...selection, key: match.key });
    }
  }
  return { matches, unresolved };
}

export function ArtifactInsertDialog({ noteId, request, onClose, onInsert }: {
  noteId: string; request: ArtifactRequest; onClose: () => void; onInsert: (nodes: any[]) => void;
}) {
  const root = `/api/notes/${encodeURIComponent(noteId)}`;
  const imports = artifactImportsPath(noteId);
  const [asFile, setAsFile] = useState(false);
  const dataset = request.kind === 'dataset' && !asFile;
  const [previewRejected, setPreviewRejected] = useState<FileChoice | null>(null);
  const [needsFileFallback, setNeedsFileFallback] = useState(false);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [history, setHistory] = useState<Operation[]>([]);
  const [resumable, setResumable] = useState<Operation[]>([]);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [manifest, setManifest] = useState<any>(null);
  const [previous, setPrevious] = useState<any>(null);
  const [settings, setSettings] = useState<Settings>(() => ({ ...defaults, download: dataset ? 'original' : 'none' }));
  const [cells, setCells] = useState<Selection[]>([]);
  const [sheets, setSheets] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [layout, setLayout] = useState<'card' | 'inline'>(request.attrs?.layout ?? (request.kind === 'artifact' ? 'card' : 'inline'));
  const [comparison, setComparison] = useState<ReturnType<typeof matchCells> | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [storagePickerOpen, setStoragePickerOpen] = useState(false);
  const [dataProjects, setDataProjects] = useState<NotesDataProjectGroup[] | null>(null);
  const [queued, setQueued] = useState<any[]>([]);
  const [csvDelimiter, setCsvDelimiter] = useState('');
  const [csvEncoding, setCsvEncoding] = useState('');
  const [code, setCode] = useState('');
  const transferring = useRef<AbortController | null>(null);
  const importAttempt = useRef<{ body: string; file?: File; key: string } | null>(null);
  const recoverDataProjectSource = useRef(false);
  const auto = useRef(false);
  const loadManifest = (id: { artifactId: string; versionId: string }, signal?: AbortSignal) =>
    api(noteArtifactVersionPath(noteId, id), { signal });
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings(current => ({ ...current, [key]: value }));

  useEffect(() => {
    const abort = new AbortController();
    void api(imports, { signal: abort.signal }).then(data => {
      setAvailable(true);
      setResumable(data.imports.filter((item: Operation) =>
        (!request.attrs || item.artifactId === request.attrs.artifactId) && (!dataset || delimited(item.filename))));
    }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    if (request.attrs) {
      if (!request.edit) void api(`${root}/artifacts/${request.attrs.artifactId}/versions`, { signal: abort.signal })
        .then(data => setHistory(data.versions.filter((item: Operation) => item.versionId !== request.attrs.versionId))).catch(() => {});
      void Promise.all([
        loadManifest(request.attrs, abort.signal),
        api(`${root}/artifacts/presentations/${request.attrs.presentationId}/settings`, { signal: abort.signal }),
      ]).then(([data, options]) => {
        setPrevious({ data, options });
        const { cells: savedCells, sheets: savedSheets, ...savedSettings } = options;
        setSettings({ ...defaults, ...savedSettings });
        if (request.edit) {
          setManifest(data);
          setCells(savedCells ?? []);
          setSheets(savedSheets ?? []);
        }
      }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    }
    return () => { abort.abort(); transferring.current?.abort(); };
  // The editor remounts the dialog for each insert or replacement.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  async function start(file?: File, sourceFileId?: string, dataProjectSource?: DataProjectSource, attachAsFile = asFile) {
    if (!available || busy) return;
    const tablePreview = request.kind === 'dataset' && !attachAsFile;
    if (file && request.kind === 'notebook' && !attachAsFile && !/\.ipynb$/i.test(file.name)) { setMessage('Choose a saved .ipynb notebook.'); return; }
    if (file && tablePreview && !delimited(file.name)) { setMessage('Choose a CSV or TSV file.'); return; }
    setBusy(true);
    setMessage('');
    setManifest(null);
    setNeedsFileFallback(false);
    setPreviewRejected(null);
    setComparison(null);
    setMapping({});
    setActive(0);
    if (dataProjectSource) recoverDataProjectSource.current = true;
    if (!request.attrs) setSettings({ ...defaults, download: tablePreview && !recoverDataProjectSource.current ? 'original' : 'none' });
    const controller = new AbortController();
    transferring.current = controller;
    try {
      const body = {
        ...(file ? { name: file.name, size: file.size } : dataProjectSource ? { dataProjectSource } : { sourceFileId }),
        ...(request.attrs && { replaceArtifactId: request.attrs.artifactId }),
        ...(tablePreview ? { dataset: true } : dataProjectSource && { dataset: false }),
        ...((csvDelimiter || csvEncoding) && { csv: { delimiter: csvDelimiter || undefined, encoding: csvEncoding || undefined } }),
      };
      const signature = JSON.stringify(body);
      const sameAttempt = importAttempt.current?.body === signature && importAttempt.current?.file === file;
      const resume = !attachAsFile && operation && file && operation.state === 'uploading' &&
        operation.stage !== 'Copying from Storage' && operation.filename === file.name && operation.size === file.size &&
        (!importAttempt.current || sameAttempt);
      if (!resume) setOperation(null);
      if (!sameAttempt || !importAttempt.current ||
          operation?.state === 'failed' || operation?.state === 'cancelled') {
        importAttempt.current = { body: signature, file, key: crypto.randomUUID() };
      }
      const next = resume ? operation : await initializeArtifactImport(imports, body, importAttempt.current.key, controller.signal);
      controller.signal.throwIfAborted();
      setOperation(next);
      if (file && next.state === 'uploading') {
        setProgress(0);
        setOperation(await transferArtifactFile(imports, next.id, file, controller.signal, setProgress));
      }
    } catch (error: any) {
      if (error.name !== 'AbortError') setMessage(error.message);
      if (error.code === 'dataset_preview_size') setPreviewRejected({ file, sourceFileId, dataProjectSource });
    } finally {
      transferring.current = null;
      setProgress(null);
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!available || (!request.file && !request.sourceFileId) || auto.current) return;
    auto.current = true;
    void start(request.file, request.sourceFileId);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available]);

  useEffect(() => {
    if (!operation || busy || artifactImportFinished(operation)) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await pollArtifactImport(imports, operation.id, abort.signal);
        setOperation(next);
      } catch (error: any) {
        if (!abort.signal.aborted) {
          setMessage(error.message);
          timer = setTimeout(poll, 3500);
        }
      }
    };
    timer = setTimeout(poll, 1100);
    return () => { abort.abort(); clearTimeout(timer); };
  }, [imports, operation, busy]);

  const readyVersion = operation?.state === 'ready' ? operation : !operation && !queued.length ? request.source : undefined;
  useEffect(() => {
    if (!readyVersion || request.attrs && !request.edit && !previous) return;
    const abort = new AbortController();
    void loadManifest(readyVersion, abort.signal).then(data => {
      if (abort.signal.aborted) return;
      const emptyNotebook = data.kind === 'notebook' && !data.cells?.length;
      const badNotebook = request.kind === 'notebook' && (data.kind !== 'notebook' || emptyNotebook);
      const badTable = (dataset || (previous && delimited(previous.data.filename || ''))) && delimited(data.filename) &&
          (data.kind !== 'spreadsheet' || !data.sheets?.[0]?.rows?.length);
      const fallback = !asFile && (badNotebook || badTable);
      setNeedsFileFallback(Boolean(fallback));
      if (fallback) setMessage(data.reason || (badNotebook ? 'This file did not produce a notebook preview.' : 'This file did not produce a table preview.'));
      setManifest(data);
      if (!request.attrs || queued.length) set('title', data.filename);
      if (data.kind === 'notebook') {
        if (previous?.data.kind === 'notebook') {
          const comparison = matchCells(previous.data, data, previous.options.cells || []);
          setComparison(comparison);
          setCells(comparison.matches);
        } else setCells(data.cells.map((cell: any) => ({ key: cell.key, outputs: cell.outputs.map((_: any, index: number) => index) })));
      } else setCells([]);
      if (data.kind === 'spreadsheet') {
        const oldNames = previous?.data.sheets?.filter((sheet: any) => previous.options.sheets?.includes(sheet.key)).map((sheet: any) => sheet.name);
        setSheets(data.sheets.filter((sheet: any) => oldNames ? oldNames.includes(sheet.name) : !sheet.hidden).map((sheet: any) => sheet.key));
        if (!previous) set('header', !!data.sheets[0]?.header);
      } else setSheets([]);
      if (data.kind !== 'notebook' || emptyNotebook) setSettings(current => ({ ...current,
        download: current.download === 'selected' ? 'none' : current.download,
        preview: data.kind === 'unsupported' || emptyNotebook ? false : current.preview,
      }));
    }).catch(error => { if (!abort.signal.aborted) setMessage(error.message); });
    return () => abort.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyVersion?.artifactId, readyVersion?.versionId, previous]);

  function attachAsFile() {
    setAsFile(true);
    setLayout('card');
    if (previewRejected) {
      void start(previewRejected.file, previewRejected.sourceFileId, previewRejected.dataProjectSource, true);
    } else {
      setNeedsFileFallback(false);
      setMessage('');
      setSettings(current => ({ ...current, preview: false, download: request.attrs ? current.download : 'none' }));
    }
  }

  async function chooseDataProject() {
    setMessage('');
    try {
      const data = await api(`${root}/data-projects`);
      setDataProjects(data.projects.filter((project: NotesDataProjectGroup) => project.datasets.length));
    } catch (error: any) { setMessage(`${error.message} You can choose the original file from your device.`); }
  }

  async function apply(addAnother = false) {
    setBusy(true);
    setMessage('');
    try {
      const ids = readyVersion || request.attrs;
      const mapped = comparison?.unresolved.flatMap(({ cell, selection }) => {
        const target = manifest.cells.find((candidate: any) => candidate.key === mapping[cell.key]);
        return target ? [{ ...selection, key: target.key, outputs: selection.outputs.filter(index => index < target.outputs.length) }] : [];
      }) ?? [];
      const selections = [...cells.filter(cell => !mapped.some(item => item.key === cell.key)), ...mapped];
      const { id } = await api(`${root}/artifacts/${ids.artifactId}/presentations`, json({
        versionId: ids.versionId,
        options: {
          ...settings, sourceUrl: settings.sourceUrl || undefined,
          ...(manifest.kind === 'notebook' && selections.length > 0 && { cells: selections }), ...(manifest.kind === 'spreadsheet' && sheets.length > 0 && { sheets }),
        },
      }));
      const node = {
        type: request.kind === 'artifact' || request.kind === 'dataset' || (asFile && !request.attrs) ? 'artifact' : 'importedResult',
        attrs: { ...request.attrs, schemaVersion: 1, artifactId: ids.artifactId, versionId: ids.versionId, presentationId: id, layout, display: settings.display, codeCollapsed: settings.codeCollapsed },
      };
      if (addAnother) {
        setQueued([...queued, node]);
        setOperation(null);
        setManifest(null);
        setAsFile(false);
        setSettings({ ...defaults, download: request.kind === 'dataset' ? 'original' : 'none' });
      } else onInsert([
        ...(code.trim() ? [{ type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: code }] }] : []),
        ...queued, node,
      ]);
    } catch (error: any) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  const cell = manifest?.cells?.[active];
  const selection = cell && cells.find(item => item.key === cell.key);
  const updateSelection = (patch: Partial<Selection>) => setCells(items => items.map(item => item.key === cell.key ? { ...item, ...patch } : item));
  const compared = !comparison || comparison.unresolved.every(({ cell }) => mapping[cell.key] !== undefined);
  const selectionRequired = manifest?.kind === 'notebook' && (settings.preview || settings.download === 'selected');
  const workable = manifest && !needsFileFallback && !!settings.title.trim() && compared && (!selectionRequired || cells.length || Object.values(mapping).some(value => value !== 'discard')) && (manifest.kind !== 'spreadsheet' || !settings.preview || sheets.length);

  const HeaderIcon = dataset ? FileSpreadsheet : request.kind === 'notebook' ? FileCode2 : Paperclip;
  const dialogTitleText = dataset
    ? 'Attach dataset for readers'
    : request.edit
      ? 'Presentation settings'
      : request.attrs
        ? 'Replace saved results'
        : asFile
          ? 'Attach file'
          : request.kind === 'notebook'
            ? 'Import notebook results'
            : request.kind === 'result'
              ? 'Insert saved results'
              : 'Attach file';

  const manifestBadge = manifest?.filename ? getFileFormatBadge(manifest.filename) : null;

  return <>
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[92dvh] flex flex-col gap-0 p-0 overflow-hidden bg-base-100 text-base-content" onCloseAutoFocus={event => event.preventDefault()}>
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-base-300 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <HeaderIcon size={18} className="shrink-0 text-primary" aria-hidden="true" />
            <span>{dialogTitleText}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-base-content/70 leading-relaxed">
            {request.attrs && !request.edit
              ? 'Review the new version before applying it to this block. Publish updates to change the portfolio.'
              : 'Choose what the article shows and what readers can download.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
          {message && (
            <DatasetAlertBanner
              tone={needsFileFallback || previewRejected ? 'warning' : 'danger'}
              actions={(needsFileFallback || previewRejected) ? (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={attachAsFile}>
                  {needsFileFallback ? 'Attach as file' : 'Attach file'}
                </Button>
              ) : undefined}
            >
              {message}
            </DatasetAlertBanner>
          )}

          {manifest && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-box border border-base-300 bg-base-200 px-3.5 py-2.5 text-sm">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-medium text-base-content [overflow-wrap:anywhere]">
                  {manifest.filename}
                </p>
                <div className="flex items-center gap-1.5 text-[11px] text-base-content/70">
                  {manifestBadge && (
                    <span className="badge badge-outline badge-xs border-base-300 bg-base-100 font-mono text-[10px] text-base-content/75">
                      {manifestBadge}
                    </span>
                  )}
                  <span className="font-mono tabular-nums" title={`${Number(manifest.size).toLocaleString()} bytes`}>
                    {formatCompactFileSize(Number(manifest.size))}
                  </span>
                </div>
              </div>
              {manifest.originalDownloadUrl && (
                <Button asChild variant="outline" size="sm" className="h-auto min-h-8 gap-1.5 whitespace-normal shrink-0">
                  <a href={manifest.originalDownloadUrl} aria-label={`Download original ${manifest.filename}`}>
                    <Download size={13} aria-hidden="true" />
                    Download original
                  </a>
                </Button>
              )}
            </div>
          )}

          {(!manifest || needsFileFallback) && (!readyVersion || needsFileFallback) && available && (
            <div className="space-y-3">
              <DatasetDropzone
                inputLabel="Local file"
                accept={dataset ? '.csv,.tsv' : request.kind === 'notebook' ? '.ipynb' : undefined}
                title={dataset ? 'Click to choose or drop a CSV or TSV file' : request.kind === 'notebook' ? 'Click to choose or drop an .ipynb notebook' : 'Click to choose or drop a file'}
                subtitle={dataset ? 'Saves a private copy for reader table previews and optional downloads' : 'Uploads to private Storage for this memo'}
                formats={dataset ? ['CSV', 'TSV'] : request.kind === 'notebook' ? ['IPYNB'] : undefined}
                disabled={busy}
                compact
                onFile={(file) => void start(file)}
              />

              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setStoragePickerOpen(true)} className="gap-1.5">
                  <HardDrive size={14} aria-hidden="true" /> Choose from Storage
                </Button>
                {dataset && (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void chooseDataProject()} className="gap-1.5">
                    <Database size={14} aria-hidden="true" /> Attach source CSV to page
                  </Button>
                )}
                {(request.file || request.sourceFileId) && message && (!operation || operation.state === 'uploading' || artifactImportFinished(operation)) && (
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void start(request.file, request.sourceFileId)} className="gap-1.5">
                    <RefreshCw size={14} aria-hidden="true" /> Retry import
                  </Button>
                )}
              </div>

              {dataProjects && (
                <div className="rounded-box border border-base-300 bg-base-200 p-3 space-y-2">
                  <p className="text-xs text-base-content/75">
                    Choose a dataset to copy its retained source CSV. Edits to the analysis table are separate.
                  </p>
                  {dataProjects.length ? (
                    <ul className="max-h-48 overflow-y-auto divide-y divide-base-300 rounded-field border border-base-300 bg-base-100">
                      {dataProjects.flatMap(project => project.datasets.map(item => (
                        <li key={item.id}>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void start(undefined, undefined, { projectId: project.id, datasetId: item.id })}
                            className="h-auto w-full justify-start py-2 text-left text-xs font-normal"
                          >
                            {item.displayName} · <span className="text-base-content/70">{project.displayName}</span>
                          </Button>
                        </li>
                      )))}
                    </ul>
                  ) : (
                    <p className="text-xs text-base-content/70">No imported datasets are available.</p>
                  )}
                </div>
              )}

              {request.kind !== 'notebook' && (
                <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/60 overflow-hidden">
                  <summary className="collapse-title cursor-pointer px-3.5 py-2.5 min-h-0 text-xs font-medium text-base-content/85 select-none">
                    CSV and TSV parsing options
                  </summary>
                  <div className="collapse-content grid gap-3 px-3.5 pb-3.5 pt-2 sm:grid-cols-2 border-t border-base-300">
                    <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                      <span>Delimiter</span>
                      <DatasetFieldSelect density="compact" value={csvDelimiter} onChange={event => setCsvDelimiter(event.target.value)}>
                        <option value="">From file type</option>
                        <option value=",">Comma</option>
                        <option value=";">Semicolon</option>
                        <option value={'\t'}>Tab</option>
                        <option value="|">Pipe</option>
                      </DatasetFieldSelect>
                    </label>
                    <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                      <span>Encoding</span>
                      <DatasetFieldSelect density="compact" value={csvEncoding} onChange={event => setCsvEncoding(event.target.value)}>
                        <option value="">Detect BOM or UTF-8</option>
                        <option value="utf-8">UTF-8</option>
                        <option value="windows-1252">Windows-1252</option>
                      </DatasetFieldSelect>
                    </label>
                  </div>
                </details>
              )}

              {!operation && history.length > 0 && (
                <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/60 overflow-hidden">
                  <summary className="collapse-title cursor-pointer px-3.5 py-2.5 min-h-0 text-xs font-medium text-base-content/85 select-none">
                    Version history
                  </summary>
                  <div className="collapse-content flex flex-col gap-1 px-2 py-2 border-t border-base-300">
                    {history.map(item => (
                      <Button type="button" variant="ghost" size="xs" key={item.id} onClick={() => setOperation(item)} className="justify-start text-xs font-normal">
                        {item.filename} · {new Date(item.createdAt).toLocaleString()}
                      </Button>
                    ))}
                  </div>
                </details>
              )}

              {!operation && resumable.length > 0 && (
                <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/60 overflow-hidden">
                  <summary className="collapse-title cursor-pointer px-3.5 py-2.5 min-h-0 text-xs font-medium text-base-content/85 select-none">
                    Recent imports
                  </summary>
                  <div className="collapse-content flex flex-col gap-1 px-2 py-2 border-t border-base-300">
                    {resumable.map(item => (
                      <Button type="button" variant="ghost" size="sm" key={item.id} onClick={() => { importAttempt.current = null; setOperation(item); }} className="justify-start text-xs font-normal">
                        {item.filename} · {item.state}
                      </Button>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}

          {operation && operation.state !== 'ready' && (
            <DatasetTransferProgress
              filename={operation.filename}
              progress={progress}
              stageLabel={
                operation.state === 'uploading'
                  ? 'Choose the original file to upload'
                  : operation.error || (operation.state === 'cancelled' ? 'Cancelled' : operation.stage)
              }
              actions={(
                <>
                  {!artifactImportFinished(operation) && (
                    <Button type="button" size="sm" variant="outline" onClick={async () => {
                      transferring.current?.abort();
                      try { setOperation(await manageArtifactImport(imports, operation.id, 'cancel')); importAttempt.current = null; } catch (error: any) { setMessage(error.message); }
                    }} className="gap-1.5">
                      <X size={13} aria-hidden="true" /> Cancel import
                    </Button>
                  )}
                  {operation.state === 'failed' && (
                    <Button type="button" size="sm" variant="outline" onClick={async () => {
                      try { setOperation(await manageArtifactImport(imports, operation.id, 'retry')); } catch (error: any) { setMessage(error.message); }
                    }} className="gap-1.5">
                      <RefreshCw size={13} aria-hidden="true" /> Retry import
                    </Button>
                  )}
                </>
              )}
            />
          )}

          {manifest && !needsFileFallback && (
            <div className="space-y-4">
              {comparison && (
                <section className="rounded-xl border border-[var(--border-200)] bg-[var(--bg-200)] p-3.5 space-y-2.5" aria-label="Replacement comparison">
                  <p className="text-xs font-medium text-[var(--text-100)]">
                    {comparison.matches.length} selected cells matched. {comparison.unresolved.length} need a decision.
                  </p>
                  {comparison.unresolved.map(({ cell: prior }) => (
                    <label key={prior.key} className="grid gap-1.5 text-xs">
                      <span className="text-[var(--text-300)]">Previous cell {Number(prior.key) + 1} · {prior.source?.slice(0, 140) || prior.type}</span>
                      <DatasetFieldSelect density="compact" value={mapping[prior.key] || ''} onChange={event => setMapping(current => ({ ...current, [prior.key]: event.target.value }))}>
                        <option value="" disabled>Choose a replacement</option>
                        <option value="discard">Remove this cell from the result group</option>
                        {manifest.cells.map((candidate: any) => (
                          <option key={candidate.key} value={candidate.key} disabled={Object.entries(mapping).some(([key, value]) => key !== prior.key && value === candidate.key)}>
                            Cell {Number(candidate.key) + 1} · {candidate.source?.slice(0, 90) || candidate.type}
                          </option>
                        ))}
                      </DatasetFieldSelect>
                    </label>
                  ))}
                </section>
              )}

              <section className="space-y-3" aria-label="Presentation settings">
                <div className="space-y-1.5">
                  <Label htmlFor="artifact-title" className="text-xs font-medium text-base-content/85">Title</Label>
                  <Input
                    id="artifact-title"
                    value={settings.title}
                    maxLength={200}
                    onChange={event => set('title', event.target.value)}
                    className="input-sm text-sm"
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Layout</span>
                    <DatasetFieldSelect density="compact" value={layout} onChange={event => setLayout(event.target.value as typeof layout)}>
                      <option value="card">File card</option>
                      <option value="inline">Inline preview</option>
                    </DatasetFieldSelect>
                  </label>
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Reader downloads</span>
                    <DatasetFieldSelect density="compact" value={settings.download} onChange={event => set('download', event.target.value as Settings['download'])}>
                      <option value="none">{dataset ? 'Preview only' : 'None'}</option>
                      {manifest.kind === 'notebook' && manifest.cells.length > 0 && <option value="selected">Generated notebook with selection</option>}
                      <option value="original">{dataset ? 'Preview and original download' : 'Complete original file'}</option>
                    </DatasetFieldSelect>
                  </label>
                </div>

                {!dataset && manifest.kind !== 'unsupported' && (
                  <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                    <input type="checkbox" checked={settings.preview} onChange={event => set('preview', event.target.checked)} className="checkbox checkbox-primary checkbox-xs" />
                    <span>Allow readers to preview this file</span>
                  </label>
                )}

                {manifest.mime === 'application/pdf' && settings.preview && (
                  <DatasetAlertBanner tone="info">
                    The PDF preview delivers the original file, including every page. Upload a PDF with the intended pages if you want to publish a subset.
                  </DatasetAlertBanner>
                )}
                {manifest.kind === 'media' && manifest.mime !== 'application/pdf' && settings.preview && (
                  <DatasetAlertBanner tone="info">
                    The inline preview delivers the original file to readers.
                  </DatasetAlertBanner>
                )}
                {dataset ? (
                  <DatasetAlertBanner tone="info">
                    {settings.download === 'original'
                      ? 'Readers can download every row and column of the original file.'
                      : 'Readers can browse the sample table. The original download is disabled.'}
                  </DatasetAlertBanner>
                ) : settings.download === 'original' && (
                  <DatasetAlertBanner tone="info">
                    The complete original includes all source content and metadata, including items excluded from the preview.
                  </DatasetAlertBanner>
                )}
              </section>

              {manifest.kind === 'notebook' && (
                <section className="rounded-box border border-base-300 bg-base-200/50 p-3.5 space-y-3" aria-label="Notebook options">
                  {(manifest.warnings || []).map((warning: string) => (
                    <DatasetAlertBanner key={warning} tone="warning">{warning}</DatasetAlertBanner>
                  ))}
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Notebook display</span>
                    <DatasetFieldSelect density="compact" value={settings.display} onChange={event => set('display', event.target.value as Settings['display'])}>
                      <option value="code-and-results">Code and results</option>
                      <option value="results-only">Results only</option>
                      <option value="code-only">Code only</option>
                    </DatasetFieldSelect>
                  </label>
                  {settings.display !== 'results-only' && (
                    <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                      <input type="checkbox" checked={settings.codeCollapsed} onChange={event => set('codeCollapsed', event.target.checked)} className="checkbox checkbox-primary checkbox-xs" />
                      <span>Start code collapsed. Readers can still access it.</span>
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2 items-center">
                    <Button type="button" size="xs" variant="outline" onClick={() => setCells(manifest.cells.map((item: any) => ({ key: item.key, outputs: item.outputs.map((_: any, index: number) => index) })))}>Select all</Button>
                    <Button type="button" size="xs" variant="outline" onClick={() => setCells([])}>Clear selection</Button>
                    <span aria-live="polite" className="text-xs text-base-content/70 font-mono tabular-nums">{cells.length} cells selected</span>
                  </div>
                  {cell ? (
                    <section className="space-y-2.5 pt-2 border-t border-base-300" aria-label="Notebook cell selection">
                      <div className="flex flex-wrap gap-2 items-center">
                        <Button type="button" size="xs" variant="outline" disabled={active <= 0} onClick={() => setActive(active - 1)}>Previous</Button>
                        <label className="flex items-center gap-2 text-xs text-base-content/85">
                          <span>Cell</span>
                          <DatasetFieldSelect density="compact" value={active} onChange={event => setActive(Number(event.target.value))}>
                            {manifest.cells.map((item: any, index: number) => <option key={item.key} value={index}>{index + 1} · {item.type}</option>)}
                          </DatasetFieldSelect>
                        </label>
                        <Button type="button" size="xs" variant="outline" disabled={active >= manifest.cells.length - 1} onClick={() => setActive(active + 1)}>Next</Button>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                        <input type="checkbox" checked={!!selection} onChange={event => setCells(event.target.checked ? [...cells, { key: cell.key, outputs: cell.outputs.map((_: any, index: number) => index) }] : cells.filter(item => item.key !== cell.key))} className="checkbox checkbox-primary checkbox-xs" />
                        <span>Include this cell</span>
                      </label>
                      <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-100 overflow-hidden">
                        <summary className="collapse-title cursor-pointer px-3 py-2 min-h-0 text-xs font-medium text-base-content/85">Source preview</summary>
                        <div className="collapse-content p-2 border-t border-base-300"><ArtifactPreview data={{ ...manifest, cells: [cell] }} /></div>
                      </details>
                      {selection && (
                        <div className="space-y-2">
                          <Input aria-label="Cell caption" placeholder="Cell caption" value={selection.caption || ''} onChange={event => updateSelection({ caption: event.target.value })} className="input-sm text-xs" />
                          {cell.outputs.some((output: any) => output.kind === 'image') && (
                            <Input aria-label="Plot alt text" placeholder="Plot alt text" value={selection.alt || ''} onChange={event => updateSelection({ alt: event.target.value })} className="input-sm text-xs" />
                          )}
                        </div>
                      )}
                      {cell.outputs.map((output: any, index: number) => (
                        <div key={index} className="rounded-box border border-base-300 bg-base-100 p-2.5 space-y-2 overflow-auto">
                          <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                            <input type="checkbox" disabled={!selection} checked={!!selection?.outputs.includes(index)} onChange={event => updateSelection({ outputs: event.target.checked ? [...selection.outputs, index] : selection.outputs.filter(value => value !== index) })} className="checkbox checkbox-primary checkbox-xs" />
                            <span>Include output {index + 1}</span>
                          </label>
                          <details>
                            <summary className="cursor-pointer text-xs text-base-content/70">Preview output</summary>
                            <div className="pt-2"><SavedOutputView output={output} /></div>
                          </details>
                          {output.kind === 'unsupported' && <p className="text-xs text-base-content/70">{output.reason}</p>}
                        </div>
                      ))}
                      {cell.type === 'code' && !cell.outputs.length && (
                        <p className="text-xs text-base-content/70">This cell has no saved results. Run it externally and save the notebook with outputs.</p>
                      )}
                    </section>
                  ) : (
                    <p className="text-xs text-base-content/70">No cells are available to select.</p>
                  )}
                </section>
              )}

              {manifest.kind === 'spreadsheet' && (
                <fieldset className="rounded-box border border-base-300 bg-base-200/50 p-3.5 space-y-2">
                  <legend className="px-1 text-xs font-medium text-base-content/85">Preview sheets</legend>
                  <div className="space-y-1.5">
                    {manifest.sheets.map((sheet: any) => (
                      <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none" key={sheet.key}>
                        <input type="checkbox" checked={sheets.includes(sheet.key)} onChange={event => setSheets(event.target.checked ? [...sheets, sheet.key] : sheets.filter(key => key !== sheet.key))} className="checkbox checkbox-primary checkbox-xs" />
                        <span>{sheet.name}{sheet.hidden ? ' (hidden in workbook)' : ''}</span>
                      </label>
                    ))}
                  </div>
                  <div className="pt-2 border-t border-base-300 space-y-1.5">
                    <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                      <input type="checkbox" checked={settings.header} onChange={event => set('header', event.target.checked)} className="checkbox checkbox-primary checkbox-xs" />
                      <span>Use the first row as column headings</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-base-content/85 cursor-pointer select-none">
                      <input type="checkbox" checked={settings.formulas} onChange={event => set('formulas', event.target.checked)} className="checkbox checkbox-primary checkbox-xs" />
                      <span>Include saved formulas</span>
                    </label>
                  </div>
                </fieldset>
              )}

              {manifest.kind === 'unsupported' && (
                <DatasetAlertBanner tone="info">{manifest.reason || 'Preview is unavailable.'}</DatasetAlertBanner>
              )}

              {manifest.kind !== 'notebook' && manifest.kind !== 'unsupported' && (
                <details open={dataset || undefined} className="collapse collapse-arrow rounded-box border border-base-300 bg-base-200/40 overflow-hidden">
                  <summary className="collapse-title cursor-pointer px-3.5 py-2.5 min-h-0 text-xs font-medium text-base-content/85 select-none">
                    {dataset ? 'Sample table' : 'File preview'}
                  </summary>
                  <div className="collapse-content p-3 border-t border-base-300 overflow-x-auto bg-base-100">
                    <ArtifactPreview data={manifest} credentials="same-origin" />
                  </div>
                </details>
              )}

              <section className="space-y-3 pt-3 border-t border-base-300" aria-label="Attribution and notes">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Caption</span>
                    <Input maxLength={500} value={settings.caption} onChange={event => set('caption', event.target.value)} className="input-sm text-xs" />
                  </label>
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Source or Colab URL</span>
                    <Input type="url" value={settings.sourceUrl} onChange={event => set('sourceUrl', event.target.value)} className="input-sm text-xs" />
                  </label>
                </div>
                {manifest.mime?.startsWith('image/') && (
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Image alt text</span>
                    <Input maxLength={500} value={settings.alt} onChange={event => set('alt', event.target.value)} className="input-sm text-xs" />
                  </label>
                )}
                <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                  <span>Reproducibility notes</span>
                  <Textarea maxLength={4000} value={settings.reproducibility} onChange={event => set('reproducibility', event.target.value)} className="min-h-[68px] text-xs" />
                </label>
                {request.kind === 'result' && !request.attrs && (
                  <label className="grid gap-1.5 text-xs font-medium text-base-content/85">
                    <span>Optional Python excerpt</span>
                    <Textarea value={code} maxLength={12000} onChange={event => setCode(event.target.value)} className="min-h-[68px] font-mono text-xs" />
                  </label>
                )}
              </section>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 px-6 py-3.5 border-t border-base-300 bg-base-100">
          <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
          {queued.length > 0 && !manifest && (
            <Button type="button" onClick={() => onInsert([...(code.trim() ? [{ type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: code }] }] : []), ...queued])}>
              Insert {queued.length} saved files
            </Button>
          )}
          {manifest && request.kind === 'result' && !request.attrs && (
            <Button type="button" variant="outline" disabled={!workable || busy} onClick={() => void apply(true)}>
              Add another file
            </Button>
          )}
          {manifest && !needsFileFallback && (
            <Button type="button" disabled={!workable || busy || !available} onClick={() => void apply()}>
              {request.edit ? 'Apply settings' : request.attrs ? 'Apply replacement' : 'Insert'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <StorageFilePicker open={storagePickerOpen} onClose={() => setStoragePickerOpen(false)}
      filter={file => (file.ownerDomain ?? 'storage') === 'storage' && (dataset ? isDelimitedStorageMime(file.mime) : request.kind !== 'notebook' || /\.ipynb$/i.test(file.name))}
      onSelect={file => { void start(undefined, file.id); }} />
  </>;
}
