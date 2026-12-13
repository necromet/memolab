import React, { useState, useEffect, useRef } from 'react';
import { Upload, AlertTriangle, CheckCircle2, RefreshCw, FileSpreadsheet, HardDrive, Search, X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import {
  DatasetAlertBanner,
  DatasetDropzone,
  DatasetFieldSelect,
  DatasetTransferProgress,
} from '../shared/DatasetModalPrimitives';
import type {
  CsvColumnDataType,
  CsvImportColumnMapping,
  CsvPreview,
  DataProjectDataset,
  DataProjectImport,
  DataProjectStatus,
} from '../../types';
import {
  cancelDataProjectImport,
  commitDataProjectImport,
  getDataProjectImport,
  initializeDataProjectImport,
  previewDataProjectImport,
  retryDataProjectImport,
  uploadDataProjectImportContent,
} from '../../services/dataProjectsService';

interface DataProjectImportDialogProps {
  open: boolean;
  projectId: string;
  status: DataProjectStatus | null;
  initialFile?: File | null;
  existingDatasets?: Array<{ tableName: string; displayName: string }>;
  projectSelector?: React.ReactNode;
  onClose: () => void;
  onImported: (dataset: DataProjectDataset, meta?: { projectId: string; mode: 'create' | 'replace' }) => void;
}

type ImportStep = 'select' | 'transferring' | 'preview';

interface StorageCsvFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  trashedAt?: string | null;
}

const DATA_TYPES: CsvColumnDataType[] = ['text', 'integer', 'decimal', 'boolean', 'date'];

function makeIdempotencyKey(prefix: string) {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function suggestTableName(filename: string) {
  const stem = filename.replace(/\.csv$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!stem) return 'imported_dataset';
  return /^[a-z_]/.test(stem) ? stem.slice(0, 60) : `t_${stem}`.slice(0, 60);
}

function suggestDisplayName(filename: string) {
  return filename.replace(/\.csv$/i, '').replace(/[_-]+/g, ' ').trim() || 'Imported CSV';
}

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function extractLocation(err: any): { row?: number | null; column?: string | null } {
  return {
    row: err?.detail?.details?.row ?? err?.detail?.errorRow ?? null,
    column: err?.detail?.details?.columnName ?? err?.detail?.errorColumn ?? null,
  };
}

export const DataProjectImportDialog: React.FC<DataProjectImportDialogProps> = ({
  open,
  projectId,
  status,
  initialFile,
  existingDatasets,
  projectSelector,
  onClose,
  onImported,
}) => {
  const [step, setStep] = useState<ImportStep>('select');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [sourceMode, setSourceMode] = useState<'local' | 'storage'>('local');
  const [storageFiles, setStorageFiles] = useState<StorageCsvFile[]>([]);
  const [storageSearch, setStorageSearch] = useState('');
  const [loadingStorage, setLoadingStorage] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [importRecord, setImportRecord] = useState<DataProjectImport | null>(null);
  const [transferPhase, setTransferPhase] = useState<'uploading' | 'storing'>('uploading');
  const [bytesLoaded, setBytesLoaded] = useState(0);
  const [bytesTotal, setBytesTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<{ row?: number | null; column?: string | null } | null>(null);

  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<CsvImportColumnMapping[]>([]);
  const [tableName, setTableName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [importMode, setImportMode] = useState<'create' | 'replace'>('create');
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);

  const uploadKeyRef = useRef(makeIdempotencyKey('dp-imp'));
  const commitKeyRef = useRef(makeIdempotencyKey('dp-commit'));
  const abortRef = useRef<AbortController | null>(null);
  const autoStartedFileRef = useRef<File | null>(null);

  const maxUploadBytes = status?.limits?.maxCsvBytes ?? 20 * 1024 * 1024;

  const resetAll = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStep('select');
    setSelectedFile(null);
    setSourceMode('local');
    setStorageSearch('');
    setImportRecord(null);
    setTransferPhase('uploading');
    setBytesLoaded(0);
    setBytesTotal(0);
    setError(null);
    setErrorDetail(null);
    setPreview(null);
    setMapping([]);
    setTableName('');
    setDisplayName('');
    setImportMode('create');
    setIsPreviewLoading(false);
    setIsCommitting(false);
    uploadKeyRef.current = makeIdempotencyKey('dp-imp');
    commitKeyRef.current = makeIdempotencyKey('dp-commit');
  };

  useEffect(() => {
    if (!open) {
      autoStartedFileRef.current = null;
      resetAll();
    }
  }, [open, projectId]);

  const loadStorageCsvFiles = async () => {
    setLoadingStorage(true);
    setStorageError(null);
    try {
      const response = await fetch('/api/storage/files?all=1&limit=50', { credentials: 'include' });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not list Storage files');
      }
      const files: StorageCsvFile[] = Array.isArray(data?.files)
        ? data.files.filter(
            (file: any) =>
              !file.trashedAt &&
              (String(file.name || '').toLowerCase().endsWith('.csv') || String(file.mime || '').includes('csv'))
          )
        : [];
      setStorageFiles(files);
    } catch (err: any) {
      setStorageError(err?.message || 'Storage files unavailable');
    } finally {
      setLoadingStorage(false);
    }
  };

  useEffect(() => {
    if (open && sourceMode === 'storage') {
      void loadStorageCsvFiles();
    }
  }, [open, sourceMode]);

  const applyPreviewResult = (nextPreview: CsvPreview, filename: string, existingMapping?: CsvImportColumnMapping[]) => {
    setPreview(nextPreview);
    if (!existingMapping) {
      setMapping(
        nextPreview.columns.map((col) => ({
          sourceIndex: col.sourceIndex,
          sourceName: col.sourceName,
          columnName: col.columnName,
          type: col.type,
          nullable: col.nullable,
        }))
      );
      setTableName((prev) => prev || suggestTableName(filename));
      setDisplayName((prev) => prev || suggestDisplayName(filename));
    }
    setStep('preview');
  };

  const pollUntilReadyAndPreview = async (
    initialImport: DataProjectImport,
    filename: string,
    signal: AbortSignal
  ) => {
    let current = initialImport;
    while (current.state === 'storing' || current.state === 'uploading') {
      if (signal.aborted) return;
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (signal.aborted) return;
      current = await getDataProjectImport(projectId, current.id, signal);
      setImportRecord(current);
    }
    if (current.state === 'failed') {
      throw Object.assign(new Error(current.error || 'CSV import storing failed'), {
        detail: { errorRow: current.errorRow, errorColumn: current.errorColumn },
      });
    }
    if (current.state === 'cancelled') {
      return;
    }
    const nextPreview = await previewDataProjectImport(projectId, current.id);
    applyPreviewResult(nextPreview, filename);
  };

  const startLocalUpload = async (file: File) => {
    if (file.size === 0) {
      setError('This CSV file is empty.');
      return;
    }
    if (file.size > maxUploadBytes) {
      setError(`CSV exceeds the ${formatBytes(maxUploadBytes)} upload limit.`);
      return;
    }
    setSelectedFile(file);
    setError(null);
    setErrorDetail(null);
    setStep('transferring');
    setTransferPhase('uploading');
    setBytesLoaded(0);
    setBytesTotal(file.size);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const created = await initializeDataProjectImport(projectId, {
        idempotencyKey: uploadKeyRef.current,
        name: file.name,
        size: file.size,
      });
      setImportRecord(created);
      if (created.state === 'uploaded') {
        setTransferPhase('storing');
        await pollUntilReadyAndPreview(created, file.name, controller.signal);
        return;
      }
      const afterUpload = await uploadDataProjectImportContent(
        projectId,
        created.id,
        file,
        (loaded, total, phase) => {
          setBytesLoaded(loaded);
          setBytesTotal(total);
          setTransferPhase(phase);
        },
        controller.signal
      );
      setImportRecord(afterUpload);
      setTransferPhase('storing');
      await pollUntilReadyAndPreview(afterUpload, file.name, controller.signal);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setError(err?.message || 'CSV upload failed');
      setErrorDetail(extractLocation(err));
    }
  };

  const startStorageImport = async (file: StorageCsvFile) => {
    setError(null);
    setErrorDetail(null);
    setStep('transferring');
    setTransferPhase('storing');
    setBytesLoaded(file.size);
    setBytesTotal(file.size);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const key = makeIdempotencyKey(`dp-storage-${file.id}`);
      const created = await initializeDataProjectImport(projectId, {
        idempotencyKey: key,
        sourceFileId: file.id,
      });
      setImportRecord(created);
      await pollUntilReadyAndPreview(created, file.name, controller.signal);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setError(err?.message || 'Could not open Storage CSV');
      setErrorDetail(extractLocation(err));
    }
  };

  const handleRetryTransfer = async () => {
    setError(null);
    setErrorDetail(null);
    if (importRecord && importRecord.state === 'failed' && importRecord.canRetryUpload && selectedFile) {
      try {
        await retryDataProjectImport(projectId, importRecord.id);
        setTransferPhase('uploading');
        const controller = new AbortController();
        abortRef.current = controller;
        const afterUpload = await uploadDataProjectImportContent(
          projectId,
          importRecord.id,
          selectedFile,
          (loaded, total, phase) => {
            setBytesLoaded(loaded);
            setBytesTotal(total);
            setTransferPhase(phase);
          },
          controller.signal
        );
        setImportRecord(afterUpload);
        setTransferPhase('storing');
        await pollUntilReadyAndPreview(afterUpload, selectedFile.name, controller.signal);
        return;
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          uploadKeyRef.current = makeIdempotencyKey('dp-imp');
          setError(err?.message || 'Retry failed');
          return;
        }
      }
    }
    if (selectedFile) {
      uploadKeyRef.current = makeIdempotencyKey('dp-imp');
      await startLocalUpload(selectedFile);
    } else {
      setStep('select');
    }
  };

  const handleCancelTransfer = async () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (importRecord) {
      try {
        await cancelDataProjectImport(projectId, importRecord.id);
      } catch {
        // Ignore cancellation race if already terminal.
      }
    }
    resetAll();
  };

  const handleRepreview = async () => {
    if (!importRecord) return;
    setIsPreviewLoading(true);
    setError(null);
    setErrorDetail(null);
    try {
      const nextPreview = await previewDataProjectImport(projectId, importRecord.id, mapping);
      applyPreviewResult(nextPreview, importRecord.fileName, mapping);
    } catch (err: any) {
      setError(err?.message || 'Could not re-validate mapping preview');
      setErrorDetail(extractLocation(err));
    } finally {
      setIsPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (open && projectId && initialFile && autoStartedFileRef.current !== initialFile) {
      autoStartedFileRef.current = initialFile;
      void startLocalUpload(initialFile);
    }
  }, [open, projectId, initialFile]);

  const matchingExistingDataset = existingDatasets?.find(
    (ds) => ds.tableName === tableName.trim()
  );

  useEffect(() => {
    if (!matchingExistingDataset && importMode === 'replace') {
      setImportMode('create');
    }
  }, [matchingExistingDataset, importMode]);

  const handleCommit = async () => {
    if (!importRecord) return;
    const trimmedTable = tableName.trim();
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(trimmedTable)) {
      setError('Table name must start with a letter or underscore and use lowercase letters, numbers, or underscores.');
      return;
    }
    setIsCommitting(true);
    setError(null);
    setErrorDetail(null);
    try {
      const mode = matchingExistingDataset ? importMode : 'create';
      const result = await commitDataProjectImport(projectId, importRecord.id, {
        tableName: trimmedTable,
        displayName: displayName.trim() || trimmedTable,
        mapping,
        idempotencyKey: commitKeyRef.current,
        mode,
      });
      onImported(result.dataset, { projectId, mode });
      onClose();
    } catch (err: any) {
      commitKeyRef.current = makeIdempotencyKey('dp-commit');
      setError(err?.message || 'Dataset import failed');
      setErrorDetail(extractLocation(err));
    } finally {
      setIsCommitting(false);
    }
  };

  const updateMappingField = <K extends keyof CsvImportColumnMapping>(
    idx: number,
    field: K,
    value: CsvImportColumnMapping[K]
  ) => {
    setMapping((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)));
  };

  const progressPct = bytesTotal > 0 ? Math.min(100, Math.round((bytesLoaded / bytesTotal) * 100)) : 0;
  const stepIndex = step === 'select' ? 1 : step === 'transferring' ? 2 : 3;
  const stepLabel = step === 'select' ? 'Choose CSV' : step === 'transferring' ? 'Uploading' : 'Review & Map';
  const filteredStorageFiles = storageSearch.trim()
    ? storageFiles.filter((f) => f.name.toLowerCase().includes(storageSearch.trim().toLowerCase()))
    : storageFiles;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !isCommitting && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden bg-[var(--bg-100)] text-[var(--text-100)]">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-[var(--border-200)] text-left">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileSpreadsheet size={18} className="shrink-0 text-[var(--neon-color)]" aria-hidden="true" />
              <span>Import CSV Dataset</span>
            </DialogTitle>
            <span className="font-mono text-[11px] tabular-nums text-[var(--text-400)]">
              Step {stepIndex} of 3 · {stepLabel}
            </span>
          </div>
          <DialogDescription className="text-xs text-[var(--text-400)]">
            UTF-8 comma-delimited CSV up to {formatBytes(maxUploadBytes)} ({status?.limits?.maxCsvRows?.toLocaleString() || '100,000'} rows, {status?.limits?.maxCsvColumns || 100} columns max).
          </DialogDescription>
        </DialogHeader>

        {step === 'select' && (
          <>
            <div className="flex-1 min-h-0 space-y-4 px-6 py-4 overflow-y-auto">
              {projectSelector}
              <div
                role="group"
                aria-label="CSV source"
                className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--border-200)] bg-[var(--bg-200)] p-1"
              >
                <Button
                  type="button"
                  variant={sourceMode === 'local' ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={sourceMode === 'local'}
                  className="gap-1.5"
                  onClick={() => setSourceMode('local')}
                >
                  <Upload size={14} aria-hidden="true" /> Upload CSV File
                </Button>
                <Button
                  type="button"
                  variant={sourceMode === 'storage' ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={sourceMode === 'storage'}
                  className="gap-1.5"
                  onClick={() => setSourceMode('storage')}
                >
                  <HardDrive size={14} aria-hidden="true" /> From Lab Storage
                </Button>
              </div>

              {sourceMode === 'local' ? (
                <DatasetDropzone
                  inputTestId="dp-csv-file-input"
                  inputLabel="Select CSV File"
                  accept=".csv,text/csv"
                  title="Choose or drop a CSV file from your computer"
                  subtitle="Supports UTF-8 BOM, CRLF/LF newlines, quoted fields, and multiline values."
                  formats={['CSV']}
                  onFile={(file) => void startLocalUpload(file)}
                />
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-300)]">
                      Ready CSV files in Lab Storage
                    </span>
                    <Button type="button" variant="ghost" size="sm" onClick={loadStorageCsvFiles} disabled={loadingStorage} className="h-7 gap-1 text-xs">
                      <RefreshCw size={12} className={loadingStorage ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
                    </Button>
                  </div>
                  {storageFiles.length > 0 && (
                    <div className="relative">
                      <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-400)]" />
                      <Input
                        aria-label="Filter Storage CSV files"
                        placeholder="Filter CSV files…"
                        value={storageSearch}
                        onChange={(e) => setStorageSearch(e.target.value)}
                        className="input-sm pl-8 pr-8 text-xs"
                      />
                      {storageSearch && (
                        <button
                          type="button"
                          aria-label="Clear filter"
                          onClick={() => setStorageSearch('')}
                          className="btn btn-ghost btn-square btn-xs absolute right-1.5 top-1/2 -translate-y-1/2 text-base-content/70"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                  {storageError && (
                    <DatasetAlertBanner tone="danger">
                      {storageError}
                    </DatasetAlertBanner>
                  )}
                  {loadingStorage ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-base-content/70 rounded-box border border-base-300 bg-base-200/40">
                      <MathCurveLoader size={20} />
                      <span>Loading Storage files…</span>
                    </div>
                  ) : filteredStorageFiles.length === 0 ? (
                    <div className="text-xs py-8 text-center rounded-box border border-base-300 bg-base-200/40 space-y-2 text-base-content/70">
                      <p>{storageSearch.trim() ? `No CSV files match “${storageSearch.trim()}”.` : 'No ready CSV files found in Storage.'}</p>
                      {storageSearch.trim() && (
                        <Button type="button" size="xs" variant="outline" onClick={() => setStorageSearch('')}>
                          Clear filter
                        </Button>
                      )}
                    </div>
                  ) : (
                    <ScrollArea className="max-h-56 rounded-box border border-base-300 bg-base-200/40">
                      <div className="divide-y divide-base-300">
                        {filteredStorageFiles.map((file) => (
                          <button
                            key={file.id}
                            type="button"
                            onClick={() => void startStorageImport(file)}
                            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-base-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-medium truncate text-base-content">{file.name}</div>
                              <div className="font-mono text-[11px] tabular-nums text-base-content/70">{formatBytes(file.size)}</div>
                            </div>
                            <Badge variant="outline" className="text-[11px] shrink-0">Use CSV</Badge>
                          </button>
                        ))}
                      </div>
                    </ScrollArea>
                  )}
                </div>
              )}

              {error && (
                <DatasetAlertBanner tone="danger">
                  {error}
                </DatasetAlertBanner>
              )}
            </div>
            <DialogFooter className="px-6 py-3.5 border-t border-base-300 bg-base-100">
              <Button type="button" variant="ghost" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </>
        )}

        {step === 'transferring' && (
          <>
            <div className="px-6 py-5 space-y-4">
              <DatasetTransferProgress
                filename={selectedFile?.name || importRecord?.fileName || 'CSV Import'}
                stageLabel={
                  transferPhase === 'uploading'
                    ? `Uploading ${progressPct}%`
                    : 'Verifying file integrity in private Storage…'
                }
                progress={transferPhase === 'uploading' ? progressPct : null}
                detail={
                  transferPhase === 'uploading'
                    ? `${formatBytes(bytesLoaded)} / ${formatBytes(bytesTotal)}`
                    : undefined
                }
              />

              {error && (
                <DatasetAlertBanner tone="danger" title="Transfer failed">
                  <p>{error}</p>
                  {(errorDetail?.row != null || errorDetail?.column) && (
                    <p className="text-[11px] opacity-90">
                      Location: {errorDetail.row != null ? `Row ${errorDetail.row}` : ''}{errorDetail.column ? ` · Column "${errorDetail.column}"` : ''}
                    </p>
                  )}
                </DatasetAlertBanner>
              )}
            </div>

            <DialogFooter className="gap-2 px-6 py-3.5 border-t border-[var(--border-200)] bg-[var(--bg-100)]">
              <Button type="button" variant="outline" onClick={handleCancelTransfer} className="gap-1.5">
                <X size={14} aria-hidden="true" /> Cancel Upload
              </Button>
              {error && (
                <>
                  <Button type="button" variant="outline" onClick={resetAll}>
                    Choose Another File
                  </Button>
                  <Button type="button" onClick={handleRetryTransfer} className="gap-1.5">
                    <RefreshCw size={14} aria-hidden="true" /> Retry
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}

        {step === 'preview' && preview && (
          <>
            <div className="flex-1 min-h-0 flex flex-col gap-3 px-6 py-4 overflow-hidden">
              {projectSelector && <div className="shrink-0">{projectSelector}</div>}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
                <div className="space-y-1.5">
                  <Label htmlFor="dp-import-display-name" className="text-xs font-medium text-base-content/80">Dataset Display Name</Label>
                  <Input
                    id="dp-import-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={isCommitting}
                    className="input-sm text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dp-import-table-name" className="text-xs font-medium text-base-content/80">PostgreSQL Table Name</Label>
                  <Input
                    id="dp-import-table-name"
                    value={tableName}
                    onChange={(e) => setTableName(e.target.value.toLowerCase())}
                    className="input-sm font-mono text-xs"
                    disabled={isCommitting}
                  />
                </div>
              </div>

              {matchingExistingDataset && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-primary/30 bg-primary/8 px-3.5 py-2 text-xs shrink-0">
                  <span className="text-base-content/80">
                    Table <code className="font-mono">{tableName}</code> already exists in this Data Project.
                  </span>
                  <div className="join">
                    <button
                      type="button"
                      onClick={() => setImportMode('create')}
                      disabled={isCommitting}
                      aria-pressed={importMode === 'create'}
                      className={`btn btn-xs join-item ${importMode === 'create' ? 'btn-primary' : 'btn-outline border-base-300'}`}
                    >
                      Create New (Rename)
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      disabled={isCommitting}
                      aria-pressed={importMode === 'replace'}
                      className={`btn btn-xs join-item ${importMode === 'replace' ? 'btn-primary' : 'btn-outline border-base-300'}`}
                    >
                      Replace Existing Table
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
                <Badge variant="outline" className="font-mono tabular-nums">{preview.totalDataRows.toLocaleString()} data rows</Badge>
                <Badge variant="outline" className="font-mono tabular-nums">{preview.columns.length} columns</Badge>
                <Badge variant="outline" className="font-mono tabular-nums">Sampled first {preview.sampleRows.length} rows</Badge>
                {preview.warnings.length > 0 && (
                  <Badge variant="warning" className="gap-1">
                    <AlertTriangle size={12} aria-hidden="true" /> {preview.warnings.length} notice(s)
                  </Badge>
                )}
              </div>

              {preview.warnings.length > 0 && (
                <DatasetAlertBanner tone="warning" className="shrink-0">
                  <div className="space-y-1">
                    {preview.warnings.map((warning, idx) => (
                      <div key={idx}>{warning}</div>
                    ))}
                  </div>
                </DatasetAlertBanner>
              )}

              {error && (
                <DatasetAlertBanner tone="danger" title={error} className="shrink-0">
                  {(errorDetail?.row != null || errorDetail?.column) && (
                    <p className="text-[11px]">
                      Failed at {errorDetail.row != null ? `row ${errorDetail.row}` : 'conversion'}{errorDetail.column ? ` · column "${errorDetail.column}"` : ''}. Adjust the column type or nullable option and try again.
                    </p>
                  )}
                </DatasetAlertBanner>
              )}

              <ScrollArea className="flex-1 min-h-0 rounded-box border border-base-300">
                <div className="p-3.5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <div>
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-base-content/70">
                          Column Mapping & Types
                        </h4>
                        <p className="text-[11px] text-base-content/70">
                          {preview.emptyHandlingSummary}
                        </p>
                      </div>
                      <Button type="button" variant="outline" size="xs" onClick={handleRepreview} disabled={isPreviewLoading || isCommitting} className="gap-1 shrink-0">
                        <RefreshCw size={12} className={isPreviewLoading ? 'animate-spin' : ''} aria-hidden="true" /> Validate Sample
                      </Button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="table table-xs w-full">
                        <thead>
                          <tr className="border-b border-base-300 text-left text-base-content/70">
                            <th className="py-1.5 pr-2 font-medium">CSV Header</th>
                            <th className="py-1.5 pr-2 font-medium">SQL Column</th>
                            <th className="py-1.5 pr-2 font-medium">Type</th>
                            <th className="py-1.5 pr-2 font-medium">Nullable</th>
                            <th className="py-1.5 font-medium">Sample & Diagnostics</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-base-300">
                          {preview.columns.map((col, idx) => {
                            const current = mapping[idx] || {
                              sourceIndex: col.sourceIndex,
                              sourceName: col.sourceName,
                              columnName: col.columnName,
                              type: col.type,
                              nullable: col.nullable,
                            };
                            const sampleValues = preview.sampleRows
                              .slice(0, 3)
                              .map((r) => r[col.sourceIndex])
                              .filter((v) => v !== undefined && v !== '');
                            return (
                              <tr key={col.sourceIndex} className="align-top">
                                <td className="py-2 pr-2 font-mono text-base-content/85">
                                  {col.sourceName}
                                </td>
                                <td className="py-2 pr-2">
                                  <input
                                    type="text"
                                    aria-label={`Column name for ${col.sourceName}`}
                                    value={current.columnName}
                                    onChange={(e) => updateMappingField(idx, 'columnName', e.target.value.toLowerCase())}
                                    className="input input-sm w-36 font-mono text-xs"
                                    disabled={isCommitting}
                                  />
                                </td>
                                <td className="py-2 pr-2 min-w-[104px]">
                                  <DatasetFieldSelect
                                    density="compact"
                                    aria-label={`Data type for ${col.sourceName}`}
                                    value={current.type}
                                    onChange={(e) => updateMappingField(idx, 'type', e.target.value as CsvColumnDataType)}
                                    disabled={isCommitting}
                                  >
                                    {DATA_TYPES.map((typeName) => (
                                      <option key={typeName} value={typeName}>{typeName}</option>
                                    ))}
                                  </DatasetFieldSelect>
                                </td>
                                <td className="py-2 pr-2">
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer pt-1.5">
                                    <input
                                      type="checkbox"
                                      aria-label={`Allow nulls for ${col.sourceName}`}
                                      checked={current.nullable}
                                      onChange={(e) => updateMappingField(idx, 'nullable', e.target.checked)}
                                      disabled={isCommitting}
                                      className="checkbox checkbox-primary checkbox-xs"
                                    />
                                    <span className="text-base-content/70">
                                      {col.emptyCount > 0 ? `${col.emptyCount} empty` : 'Yes'}
                                    </span>
                                  </label>
                                </td>
                                <td className="py-2 space-y-1">
                                  <div className="font-mono text-[11px] truncate max-w-xs text-base-content/70">
                                    {sampleValues.length > 0 ? sampleValues.join(' · ') : 'All sampled values empty'}
                                  </div>
                                  {col.warnings.map((w, wIdx) => (
                                    <div key={wIdx} className="text-[11px] flex items-center gap-1 text-warning">
                                      <AlertTriangle size={11} className="shrink-0" aria-hidden="true" />
                                      <span>{w}</span>
                                    </div>
                                  ))}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {preview.sampleRows.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider mb-2 text-base-content/70">
                        Preview Rows (first {Math.min(preview.sampleRows.length, 15)})
                      </h4>
                      <div className="overflow-x-auto rounded-box border border-base-300">
                        <table className="table table-xs w-full">
                          <thead>
                            <tr className="border-b border-base-300 bg-base-200 text-left text-base-content/70">
                              {mapping.map((col, idx) => (
                                <th key={idx} className="px-2.5 py-1.5 font-mono font-medium whitespace-nowrap">{col.columnName}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-base-300">
                            {preview.sampleRows.slice(0, 15).map((row, rIdx) => (
                              <tr key={rIdx}>
                                {mapping.map((col, cIdx) => (
                                  <td key={cIdx} className="px-2.5 py-1 font-mono whitespace-nowrap max-w-[180px] truncate text-base-content/85">
                                    {row[col.sourceIndex] === '' || row[col.sourceIndex] == null ? <span className="opacity-45 italic">NULL</span> : row[col.sourceIndex]}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </div>

            <DialogFooter className="gap-2 px-6 py-3.5 border-t border-base-300 bg-base-100 shrink-0">
              <Button type="button" variant="outline" onClick={resetAll} disabled={isCommitting}>
                Choose Another File
              </Button>
              <Button type="button" variant="cancel" onClick={onClose} disabled={isCommitting}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleCommit}
                disabled={isCommitting || !tableName.trim()}
                className="gap-1.5"
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                {isCommitting ? 'Importing Dataset…' : `Import ${preview.totalDataRows.toLocaleString()} Rows`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
