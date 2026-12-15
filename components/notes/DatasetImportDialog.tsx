import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, Globe, HardDrive, RefreshCw, Table2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DatasetAlertBanner,
  DatasetDropzone,
  DatasetTransferProgress,
} from '../shared/DatasetModalPrimitives';
import StorageFilePicker from '../storage/StorageFilePicker';
import {
  DEFAULT_EXTERNAL_DATASET_MAX_BYTES,
  fetchExternalDatasetFile,
  inferExternalDatasetFormat,
  isDelimitedStorageMime,
  isParquetDataset,
  isStorageAnalysisDataset,
  PARQUET_STORAGE_MIME,
  validateExternalDatasetUrl,
  type DatasetStorageSource,
  type ExternalDatasetFormat,
  type ExternalDatasetSource,
} from '../../lib/notes/datasetStorage';
import { sanitizeTableIdentifier } from '../../lib/notes/wasm/noteDag';
import type { StorageFile } from '../../lib/storage/contracts';
import { useAuth } from '../../hooks/useAuth';
import {
  artifactImportFinished, artifactImportsPath, assertStorageAnalysisSize, fetchDatasetOriginal, initializeArtifactImport,
  manageArtifactImport, noteArtifactRequest, pollArtifactImport, transferArtifactFile, waitForArtifactPoll, type ArtifactImport,
} from '../../services/noteArtifactImports';

type Choice = File | StorageFile;
type Attempt = { choice: Choice; key: string; operation?: ArtifactImport };

interface DatasetImportDialogProps {
  noteId: string;
  localOnly?: boolean;
  title?: string;
  initialFile?: File;
  preferredTableName?: string;
  onClose: () => void;
  onImport: (
    file: File,
    source: DatasetStorageSource | undefined,
    signal: AbortSignal,
    tableName?: string,
    externalSource?: ExternalDatasetSource,
  ) => Promise<void>;
  onAttach: (choice: { file: File } | { sourceFileId: string }) => void;
}

export type DatasetReplacementRequest = Omit<DatasetImportDialogProps, 'noteId' | 'onClose'>;

const SUPPORTED_FORMATS = ['CSV', 'TSV', 'Parquet', 'JSON', 'XLSX'];

interface ImportCapabilities {
  storageEnabled: boolean;
  canBrowseGlobalStorage: boolean;
  canUploadToServer: boolean;
  externalEnabled: boolean;
  externalAllowedHosts: string[] | null;
  externalMaxBytes: number;
}

export function DatasetImportDialog({ noteId, localOnly = false, title = 'Import dataset', initialFile, preferredTableName, onClose, onImport, onAttach }: DatasetImportDialogProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const path = artifactImportsPath(noteId);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const [tab, setTab] = useState<'file' | 'url'>('file');
  const [tableNameDraft, setTableNameDraft] = useState(() =>
    preferredTableName ? sanitizeTableIdentifier(preferredTableName, '') : '',
  );
  const tableNameRef = useRef(tableNameDraft);
  tableNameRef.current = tableNameDraft;
  const [externalUrl, setExternalUrl] = useState('');
  const [externalFormat, setExternalFormat] = useState<'auto' | ExternalDatasetFormat>('auto');
  const [caps, setCaps] = useState<ImportCapabilities>(() => ({
    storageEnabled: !localOnly,
    canBrowseGlobalStorage: !localOnly && isAdmin,
    canUploadToServer: !localOnly,
    externalEnabled: true,
    externalAllowedHosts: null,
    externalMaxBytes: DEFAULT_EXTERNAL_DATASET_MAX_BYTES,
  }));
  const [choice, setChoice] = useState<Choice | null>(null);
  const [activeFileLabel, setActiveFileLabel] = useState<string | undefined>();
  const [operation, setOperation] = useState<ArtifactImport>();
  const [progress, setProgress] = useState<number>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [canAttach, setCanAttach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    if (localOnly) return;
    let mounted = true;
    fetch('/api/settings/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!mounted || !data) return;
        const storageEnabled = Boolean(data.storage?.enabled);
        const memberCanUpload = isAdmin || (Number(data.storage?.userQuotaBytes ?? 1) > 0 && Number(data.storage?.userMaxUploadBytes ?? 1) > 0);
        setCaps({
          storageEnabled,
          canBrowseGlobalStorage: storageEnabled && isAdmin,
          canUploadToServer: storageEnabled && memberCanUpload,
          externalEnabled: data.externalDatasets?.enabled !== false,
          externalAllowedHosts: Array.isArray(data.externalDatasets?.allowedHosts) ? data.externalDatasets.allowedHosts : null,
          externalMaxBytes: Number(data.externalDatasets?.maxBytes) || DEFAULT_EXTERNAL_DATASET_MAX_BYTES,
        });
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [localOnly, isAdmin]);

  async function start(next: Choice) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setChoice(next);
    setActiveFileLabel(next.name);
    setOperation(undefined);
    setBusy(true);
    setCanAttach(false);
    setError('');
    const local = next instanceof File ? next : undefined;
    try {
      let file = local;
      let source: DatasetStorageSource | undefined;
      const shouldUploadToStorage = !localOnly && caps.canUploadToServer &&
        (!(next instanceof File) || isStorageAnalysisDataset(next.name) || isDelimitedStorageMime(next.type));
      if (shouldUploadToStorage) {
        const parquet = next instanceof File ? isParquetDataset(next.name) : next.mime === PARQUET_STORAGE_MIME;
        assertStorageAnalysisSize(next.size, parquet);
        if (local && !isStorageAnalysisDataset(local.name)) throw new Error('Use a .csv, .tsv, .parquet, or .pq filename to save the dataset to Storage.');
        const body = next instanceof File ? { name: next.name, size: next.size } : { sourceFileId: next.id };
        const previous = attempt.current?.choice;
        let currentAttempt = attempt.current;
        if (previous !== next && !(previous && !(previous instanceof File) && !(next instanceof File) && previous.id === next.id)) {
          const abandoned = currentAttempt?.operation;
          if (abandoned && !artifactImportFinished(abandoned)) await manageArtifactImport(path, abandoned.id, 'cancel').catch(() => {});
          signal.throwIfAborted();
          currentAttempt = null;
        }
        if (!currentAttempt || currentAttempt.operation?.state === 'cancelled') {
          currentAttempt = { choice: next, key: crypto.randomUUID() };
        }
        attempt.current = currentAttempt;
        setStatus('Preparing Storage upload…');
        const update = (value: ArtifactImport) => {
          currentAttempt.operation = value;
          setOperation(value);
          return value;
        };
        let saved = update(await initializeArtifactImport(path, body, currentAttempt.key, signal));
        if (saved.state === 'failed') {
          try { saved = update(await manageArtifactImport(path, saved.id, 'retry')); }
          catch (failure: any) {
            if (failure.code !== 'new_attempt_required') throw failure;
            signal.throwIfAborted();
            currentAttempt.key = crypto.randomUUID();
            saved = update(await initializeArtifactImport(path, body, currentAttempt.key, signal));
          }
        }
        signal.throwIfAborted();
        if (local && saved.state === 'uploading') {
          setProgress(0);
          saved = update(await transferArtifactFile(path, saved.id, local, signal, setProgress));
          setProgress(undefined);
        }
        while (!artifactImportFinished(saved)) {
          await waitForArtifactPoll(signal);
          saved = update(await pollArtifactImport(path, saved.id, signal));
        }
        if (saved.state !== 'ready') throw new Error(saved.error || 'Storage could not save this file.');
        source = { artifactId: saved.artifactId, versionId: saved.versionId };
        setStatus('Reading the saved dataset…');
        file = local ? new File([local], saved.filename, { type: local.type }) :
          await fetchDatasetOriginal(noteId, source, saved.filename, saved.size, signal);
      }
      if (!file) throw new Error('Choose a file to import.');
      setStatus('Loading the dataset into DuckDB…');
      const requestedTable = tableNameRef.current.trim()
        ? sanitizeTableIdentifier(tableNameRef.current, '')
        : undefined;
      await onImport(file, source, signal, requestedTable || undefined);
      onClose();
    } catch (failure: any) {
      if (!signal.aborted) {
        setError(failure.message || 'Could not import the dataset.');
        if (!localOnly && caps.canUploadToServer && failure.code === 'analysis_size') {
          const limits = await noteArtifactRequest<{ maxUploadBytes: number }>(path, { signal }).catch(() => undefined);
          if (!signal.aborted) setCanAttach(Boolean(limits && next.size <= limits.maxUploadBytes));
        }
      }
    } finally {
      active.current = null;
      if (!signal.aborted) {
        setBusy(false);
        setStatus('');
        setProgress(undefined);
      }
    }
  }

  async function startExternalUrl() {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setChoice(null);
    setOperation(undefined);
    setBusy(true);
    setCanAttach(false);
    setError('');
    try {
      const validated = validateExternalDatasetUrl(externalUrl, {
        format: externalFormat === 'auto' ? undefined : externalFormat,
        allowedHosts: caps.externalAllowedHosts,
      });
      setActiveFileLabel(validated.url);
      setStatus('Downloading external dataset into browser…');
      const file = await fetchExternalDatasetFile(validated, caps.externalMaxBytes, signal, setProgress);
      signal.throwIfAborted();
      setProgress(undefined);
      setStatus('Loading the dataset into DuckDB…');
      const requestedTable = tableNameRef.current.trim()
        ? sanitizeTableIdentifier(tableNameRef.current, '')
        : undefined;
      await onImport(file, undefined, signal, requestedTable || undefined, validated);
      onClose();
    } catch (failure: any) {
      if (!signal.aborted) {
        setError(failure.message || 'Could not load the external dataset URL.');
      }
    } finally {
      active.current = null;
      if (!signal.aborted) {
        setBusy(false);
        setStatus('');
        setProgress(undefined);
      }
    }
  }

  useEffect(() => {
    const timer = initialFile ? setTimeout(() => void start(initialFile), 0) : undefined;
    return () => {
      clearTimeout(timer);
      active.current?.abort();
    };
    // The editor mounts a fresh dialog for each import request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() {
    active.current?.abort();
    const pending = attempt.current?.operation;
    if (pending && !artifactImportFinished(pending)) void manageArtifactImport(path, pending.id, 'cancel').catch(() => {});
    onClose();
  }

  const detectedFormat = externalUrl.trim() ? inferExternalDatasetFormat(externalUrl.trim()) : null;
  const sanitizedPreview = tableNameDraft.trim() ? sanitizeTableIdentifier(tableNameDraft, '') : '';
  const activeStageLabel =
    progress !== undefined
      ? `${tab === 'url' ? 'Downloading' : 'Uploading'} ${progress}%`
      : operation && !artifactImportFinished(operation) && operation.state !== 'uploading'
        ? operation.stage
        : status || 'Importing dataset…';

  return <>
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="sm:max-w-lg max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden bg-base-100 text-base-content">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-base-300 text-left">
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileSpreadsheet size={18} className="shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-base-content/70 leading-relaxed">
            {localOnly
              ? 'Import a local file or public HTTPS dataset URL into DuckDB in this browser.'
              : preferredTableName
                ? `Registers as DuckDB table "${sanitizeTableIdentifier(preferredTableName)}".`
                : caps.canUploadToServer
                  ? 'Upload CSV, TSV, or Parquet privately to Storage, or link a public HTTPS URL (zero server storage).'
                  : 'Link a public HTTPS CSV/TSV/Parquet URL so readers can run it in DuckDB-WASM (zero server storage), or import a local file into this browser only.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
          {caps.externalEnabled && (
            <div className="join w-full" role="tablist" aria-label="Dataset source">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'file'}
                disabled={busy}
                onClick={() => { setTab('file'); setError(''); }}
                className={`btn btn-sm join-item flex-1 gap-1.5 text-xs ${tab === 'file' ? 'btn-primary' : 'btn-outline border-base-300'}`}
              >
                <Upload size={13} aria-hidden="true" />
                <span>Local file</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'url'}
                disabled={busy}
                onClick={() => { setTab('url'); setError(''); }}
                className={`btn btn-sm join-item flex-1 gap-1.5 text-xs ${tab === 'url' ? 'btn-primary' : 'btn-outline border-base-300'}`}
              >
                <Globe size={13} aria-hidden="true" />
                <span>From HTTPS URL</span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="notes-dataset-table-name" className="text-xs font-medium text-base-content/80">
                SQL table name <span className="font-normal text-base-content/65">(optional)</span>
              </Label>
              {sanitizedPreview && (
                <span className="badge badge-outline badge-sm border-base-300 bg-base-200 gap-1 font-mono text-[11px] text-base-content/75">
                  <Table2 size={11} className="text-primary" aria-hidden="true" />
                  {sanitizedPreview}
                </span>
              )}
            </div>
            <Input
              id="notes-dataset-table-name"
              type="text"
              aria-label="SQL table name"
              placeholder={preferredTableName || 'Derived from filename (e.g. airbnb_data)'}
              value={tableNameDraft}
              disabled={busy}
              onChange={event => setTableNameDraft(event.currentTarget.value)}
              className="input-sm font-mono text-xs"
            />
          </div>

          {busy ? (
            <DatasetTransferProgress
              filename={activeFileLabel}
              stageLabel={activeStageLabel}
              progress={progress ?? null}
            />
          ) : tab === 'url' ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="notes-dataset-external-url" className="text-xs font-medium text-base-content/80">
                  Public HTTPS CSV, TSV, or Parquet URL
                </Label>
                <Input
                  id="notes-dataset-external-url"
                  type="url"
                  placeholder="https://raw.githubusercontent.com/user/repo/main/data.csv"
                  value={externalUrl}
                  disabled={busy}
                  onChange={event => setExternalUrl(event.currentTarget.value)}
                  className="input-sm font-mono text-xs"
                />
                <p className="text-[11px] text-base-content/65 leading-relaxed">
                  Loaded directly in the browser via DuckDB-WASM (up to {(caps.externalMaxBytes / (1024 * 1024)).toFixed(0)} MiB).
                  The host must serve CORS headers (e.g. GitHub Raw, Hugging Face, jsDelivr, or public Cloudflare R2).
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor="notes-dataset-external-format" className="text-xs text-base-content/75">
                    Format
                  </Label>
                  <select
                    id="notes-dataset-external-format"
                    className="select select-xs select-bordered bg-base-100"
                    value={externalFormat}
                    onChange={event => setExternalFormat(event.currentTarget.value as 'auto' | ExternalDatasetFormat)}
                  >
                    <option value="auto">Auto{detectedFormat ? ` (${detectedFormat.toUpperCase()})` : ''}</option>
                    <option value="csv">CSV</option>
                    <option value="tsv">TSV</option>
                    <option value="parquet">Parquet</option>
                  </select>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={!externalUrl.trim()}
                  onClick={() => void startExternalUrl()}
                  className="gap-1.5"
                >
                  <Globe size={13} aria-hidden="true" />
                  Load URL into DuckDB
                </Button>
              </div>
            </div>
          ) : (
            <>
              <DatasetDropzone
                inputTestId="notes-dataset-file-input"
                inputLabel="Local file"
                accept=".csv,.tsv,.parquet,.pq,.json,.jsonl,.ndjson,.xlsx,.xls"
                title="Click to choose or drop a dataset file"
                subtitle={caps.canUploadToServer
                  ? 'Starts importing right away using the SQL table name above'
                  : 'Loads locally in your browser (use "From HTTPS URL" to share raw datasets publicly)'}
                formats={SUPPORTED_FORMATS}
                disabled={busy}
                onFile={(file) => void start(file)}
              />

              {caps.canBrowseGlobalStorage && <><div className="divider text-[11px] font-medium uppercase tracking-wider text-base-content/65 my-1">
                or
              </div>

              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setPickerOpen(true)}
                className="w-full justify-center gap-2"
              >
                <HardDrive size={15} className="text-base-content/70" aria-hidden="true" />
                Choose from Storage
              </Button></>}
            </>
          )}

          {error && (
            <DatasetAlertBanner
              tone="danger"
              title="Import failed"
              actions={tab === 'file' && choice && (canAttach || !busy) ? (
                <>
                  {!canAttach && (
                    <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void start(choice)} className="gap-1.5">
                      <RefreshCw size={13} aria-hidden="true" /> Retry import
                    </Button>
                  )}
                  {canAttach && (
                    <Button type="button" size="xs" onClick={() => onAttach(choice instanceof File ? { file: choice } : { sourceFileId: choice.id })}>
                      Attach file
                    </Button>
                  )}
                </>
              ) : undefined}
            >
              {error}
            </DatasetAlertBanner>
          )}
        </div>

        <DialogFooter className="px-6 py-3.5 border-t border-base-300 bg-base-100">
          <Button type="button" variant={busy ? 'outline' : 'ghost'} onClick={close}>
            {busy ? 'Cancel import' : 'Close'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {caps.canBrowseGlobalStorage && <StorageFilePicker open={pickerOpen} onClose={() => setPickerOpen(false)} title="Choose a CSV, TSV, or Parquet file from Storage"
      filter={file => (file.ownerDomain ?? 'storage') === 'storage' && (isDelimitedStorageMime(file.mime) || file.mime === PARQUET_STORAGE_MIME)}
      description="A private copy is saved to this memo for analysis."
      onSelect={file => { void start(file); }} />}
  </>;
}
