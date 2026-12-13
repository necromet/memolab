import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, HardDrive, RefreshCw, Table2 } from 'lucide-react';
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
import { isDelimitedStorageMime, isParquetDataset, isStorageAnalysisDataset, PARQUET_STORAGE_MIME, type DatasetStorageSource } from '../../lib/notes/datasetStorage';
import { sanitizeTableIdentifier } from '../../lib/notes/wasm/noteDag';
import type { StorageFile } from '../../lib/storage/contracts';
import {
  artifactImportFinished, artifactImportsPath, assertStorageAnalysisSize, fetchDatasetOriginal, initializeArtifactImport,
  manageArtifactImport, noteArtifactRequest, pollArtifactImport, transferArtifactFile, waitForArtifactPoll, type ArtifactImport,
} from '../../services/noteArtifactImports';

type Choice = File | StorageFile;
type Attempt = { choice: Choice; key: string; operation?: ArtifactImport };

interface DatasetImportDialogProps {
  noteId: string;
  title?: string;
  initialFile?: File;
  preferredTableName?: string;
  onClose: () => void;
  onImport: (file: File, source: DatasetStorageSource | undefined, signal: AbortSignal, tableName?: string) => Promise<void>;
  onAttach: (choice: { file: File } | { sourceFileId: string }) => void;
}

export type DatasetReplacementRequest = Omit<DatasetImportDialogProps, 'noteId' | 'onClose'>;

const SUPPORTED_FORMATS = ['CSV', 'TSV', 'Parquet', 'JSON', 'XLSX'];

export function DatasetImportDialog({ noteId, title = 'Import dataset', initialFile, preferredTableName, onClose, onImport, onAttach }: DatasetImportDialogProps) {
  const path = artifactImportsPath(noteId);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const [tableNameDraft, setTableNameDraft] = useState(() =>
    preferredTableName ? sanitizeTableIdentifier(preferredTableName, '') : '',
  );
  const tableNameRef = useRef(tableNameDraft);
  tableNameRef.current = tableNameDraft;
  const [choice, setChoice] = useState<Choice | null>(null);
  const [operation, setOperation] = useState<ArtifactImport>();
  const [progress, setProgress] = useState<number>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [canAttach, setCanAttach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  async function start(next: Choice) {
    if (active.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setChoice(next);
    setOperation(undefined);
    setBusy(true);
    setCanAttach(false);
    setError('');
    const local = next instanceof File ? next : undefined;
    try {
      let file = local;
      let source: DatasetStorageSource | undefined;
      if (!(next instanceof File) || isStorageAnalysisDataset(next.name) || isDelimitedStorageMime(next.type)) {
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
        if (failure.code === 'analysis_size') {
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

  const sanitizedPreview = tableNameDraft.trim() ? sanitizeTableIdentifier(tableNameDraft, '') : '';
  const activeStageLabel =
    progress !== undefined
      ? `Uploading ${progress}%`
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
            {preferredTableName
              ? `CSV, TSV, and Parquet originals save privately to Storage. Registers as DuckDB table "${sanitizeTableIdentifier(preferredTableName)}".`
              : 'CSV, TSV, and Parquet originals save privately to Storage. CSV and TSV analysis supports up to 32 MiB. JSON and Excel stay in this browser.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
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
              filename={choice?.name}
              stageLabel={activeStageLabel}
              progress={progress ?? null}
            />
          ) : (
            <>
              <DatasetDropzone
                inputTestId="notes-dataset-file-input"
                inputLabel="Local file"
                accept=".csv,.tsv,.parquet,.pq,.json,.jsonl,.ndjson,.xlsx,.xls"
                title="Click to choose or drop a dataset file"
                subtitle="Starts importing right away using the SQL table name above"
                formats={SUPPORTED_FORMATS}
                disabled={busy}
                onFile={(file) => void start(file)}
              />

              <div className="divider text-[11px] font-medium uppercase tracking-wider text-base-content/65 my-1">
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
              </Button>
            </>
          )}

          {error && (
            <DatasetAlertBanner
              tone="danger"
              title="Import failed"
              actions={choice && (canAttach || !busy) ? (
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
    <StorageFilePicker open={pickerOpen} onClose={() => setPickerOpen(false)} title="Choose a CSV, TSV, or Parquet file from Storage"
      filter={file => (file.ownerDomain ?? 'storage') === 'storage' && (isDelimitedStorageMime(file.mime) || file.mime === PARQUET_STORAGE_MIME)}
      description="A private copy is saved to this memo for analysis."
      onSelect={file => { void start(file); }} />
  </>;
}
