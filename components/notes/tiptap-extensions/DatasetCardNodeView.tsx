import React, { useEffect, useMemo, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import {
  AlertTriangle,
  BarChart3,
  Code2,
  Database,
  Download,
  FileSpreadsheet,
  Globe,
  HardDrive,
  Lock,
  MoreHorizontal,
  Paperclip,
  Pencil,
  RefreshCw,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { NoteDataTable } from '@memolab/ui/note-bi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { NOTE_MOTION_EASE, NoteSegment } from '../runtime/NoteComputeControls';
import { useNoteRuntime } from '../runtime/NoteRuntimeProvider';
import { isDatasetStorageSource, isExternalDatasetSource, isStorageAnalysisDataset, noteArtifactVersionPath, type DatasetStorageSource, type ExternalDatasetSource } from '../../../lib/notes/datasetStorage';
import { findNoteBlock } from '../../../lib/native-agent/noteAssistant';
import type { DatasetAttachmentChoice } from './DatasetCardNode';
import { sanitizeTableIdentifier } from '../../../lib/notes/wasm/noteDag';
import { downloadLocalDatasetFile, loadLocalDatasetSource } from '../../../lib/notes/wasm/noteDatasetStore';
import type { DatasetProfileColumn, DatasetSourceFormat } from '../../../lib/notes/wasm/sandboxProtocol';
import { artifactPost, noteArtifactRequest } from '../../../services/noteArtifactImports';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function MiniHistogram({ bins }: { bins?: number[] }) {
  if (!bins || bins.length === 0) return null;
  const max = Math.max(1, ...bins);
  return (
    <div className="flex items-end gap-[2px] h-5 mt-1.5" aria-hidden="true">
      {bins.map((count, i) => {
        const pct = Math.max(8, Math.round((count / max) * 100));
        return (
          <span
            key={i}
            className="flex-1 rounded-[1.5px] transition-[opacity,background-color] duration-150"
            style={{
              height: `${pct}%`,
              backgroundColor: count > 0 ? 'color-mix(in oklab, var(--color-primary) 72%, transparent)' : 'var(--color-base-300)',
            }}
          />
        );
      })}
    </div>
  );
}

export const DatasetCardNodeView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
  extension,
}) => {
  const runtime = useNoteRuntime();
  const reducedMotion = useReducedMotion();
  const enter = { initial: reducedMotion ? false as const : { opacity: 0.72 }, animate: { opacity: 1 },
    transition: { duration: reducedMotion ? 0 : 0.14 } };

  const datasetId = String(node.attrs.datasetId || '');
  const sourceVersion = typeof node.attrs.sourceVersion === 'string' ? node.attrs.sourceVersion : undefined;
  const noteId = extension.options.noteId;
  const storageSource = isDatasetStorageSource(node.attrs.storageSource) ? node.attrs.storageSource : undefined;
  const originalUrl = storageSource && `${noteArtifactVersionPath(noteId, storageSource)}/download`;
  const tableName = String(node.attrs.tableName || 'dataset');
  const fileName = String(node.attrs.fileName || 'dataset.csv');
  const format = (node.attrs.format as DatasetSourceFormat) || 'csv';
  const byteSize = Number(node.attrs.byteSize || 0);
  const rowCount = Number(node.attrs.rowCount || 0);
  const columnCount = Number(node.attrs.columnCount || 0);
  const profile = (Array.isArray(node.attrs.profile) ? node.attrs.profile : []) as DatasetProfileColumn[];
  const sampleRows = (Array.isArray(node.attrs.sampleRows) ? node.attrs.sampleRows : []) as any[][];

  const [view, setView] = useState<'profile' | 'sample'>('profile');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(tableName);
  const [busy, setBusy] = useState(false);
  const [shareDialog, setShareDialog] = useState(false);
  const [sharing, setSharing] = useState(false);
  const publicDataset = node.attrs.publicDataset;
  const externalSource = isExternalDatasetSource(node.attrs.externalSource) ? node.attrs.externalSource : undefined;
  const shareExternalSource = node.attrs.shareExternalSource !== false;
  const [sourceState, setSourceState] = useState<{ version: string; data: Awaited<ReturnType<typeof loadLocalDatasetSource>> }>();

  useEffect(() => {
    if (storageSource || externalSource || !noteId || !datasetId || !sourceVersion || runtime?.readerMode) return;
    let current = true;
    void loadLocalDatasetSource(noteId, datasetId, sourceVersion).then(data => {
      if (current) setSourceState({ version: sourceVersion, data });
    });
    return () => { current = false; };
  }, [noteId, datasetId, sourceVersion, storageSource, externalSource, runtime?.readerMode]);

  const source = sourceState?.version === sourceVersion ? sourceState?.data : undefined;
  const sourceMissing = !storageSource && !externalSource && (!sourceVersion || source === null);

  const isMissingLocally = Boolean(datasetId && runtime?.missingLocalDatasets.has(datasetId));
  const sampleColumns = useMemo(() => profile.map((c) => c.name), [profile]);

  const insertAfter = (block: Record<string, unknown>) => {
    if (editor.isDestroyed) return;
    const pos = getPos();
    const insertPos = typeof pos === 'number' ? pos + node.nodeSize : editor.state.doc.content.size;
    editor.chain().focus().insertContentAt(insertPos, block).run();
  };

  const handleQueryInSql = () => {
    const safeName = sanitizeTableIdentifier(tableName);
    const seedQueryName = `${safeName}_view`;
    insertAfter({
      type: 'sqlCell',
      attrs: {
        sourceKind: 'local-duckdb',
        connectionName: 'DuckDB (Local WASM)',
        queryName: seedQueryName,
        sql: `SELECT *\nFROM "${safeName}"\nLIMIT 100;`,
        viewMode: 'table',
      },
    });
  };

  const handleAutoChart = () => {
    const safeName = sanitizeTableIdentifier(tableName);
    const dimCol = profile.find((c) => c.type === 'date' || c.type === 'string')?.name || profile[0]?.name || '';
    const metricCol = profile.find((c) => c.type === 'number')?.name || '';
    const sql =
      dimCol && metricCol
        ? `SELECT "${dimCol}", SUM("${metricCol}") AS total_${sanitizeTableIdentifier(metricCol)}\nFROM "${safeName}"\nGROUP BY ALL\nORDER BY 2 DESC\nLIMIT 25;`
        : `SELECT * FROM "${safeName}" LIMIT 100;`;
    insertAfter({
      type: 'sqlCell',
      attrs: {
        sourceKind: 'local-duckdb',
        connectionName: 'DuckDB (Local WASM)',
        sql,
        viewMode: metricCol ? 'chart' : 'table',
        chartType: 'bar',
        xAxis: dimCol,
        yAxes: metricCol ? [`total_${sanitizeTableIdentifier(metricCol)}`] : [],
        chartTitle: `${fileName} overview`,
      },
    });
  };

  const handleAnalyzeInPython = () => {
    const safeName = sanitizeTableIdentifier(tableName);
    insertAfter({
      type: 'pythonCell',
      attrs: {
        code: `df = note.sql("${safeName}")\nprint(f"Loaded {len(df):,} rows × {len(df.columns)} columns")\ndf.head(10)`,
      },
    });
  };

  const handleRenameTable = async () => {
    const nextName = sanitizeTableIdentifier(nameDraft, tableName);
    setEditingName(false);
    setNameDraft(nextName);
    if (nextName === tableName) return;
    if (runtime) {
      setBusy(true);
      try {
        await runtime.runSqlCell(node.attrs.blockId || datasetId, `CREATE OR REPLACE TABLE "${nextName}" AS SELECT * FROM "${tableName}"; DROP TABLE IF EXISTS "${tableName}";`);
      } catch {
        // Re-hydration on next query will use updated tableName
      } finally {
        setBusy(false);
      }
    }
    updateAttributes({ tableName: nextName });
    toast.success(`Table renamed to "${nextName}"`);
  };

  const cancelTableRename = () => {
    setEditingName(false);
    setNameDraft(tableName);
  };

  const handleReplaceFile = async (
    file: File,
    nextSource: DatasetStorageSource | undefined,
    signal: AbortSignal,
    _tableName?: string,
    nextExternalSource?: ExternalDatasetSource,
  ) => {
    if (!runtime) throw new Error('Open the dataset in the memo editor to replace it.');
    const meta = await runtime.replaceDatasetFile({ datasetId, tableName, sourceVersion, storageSource, externalSource }, file, next => {
      if (editor.isDestroyed || !editor.isEditable) return false;
      const pos = node.attrs.blockId ? findNoteBlock(editor.state.doc, node.attrs.blockId)?.pos : getPos();
      if (typeof pos !== 'number') return false;
      const card = editor.state.doc.nodeAt(pos);
      if (card?.type.name !== 'datasetCard' || card.attrs.datasetId !== datasetId ||
        (card.attrs.sourceVersion ?? undefined) !== sourceVersion || card.attrs.tableName !== tableName ||
        (card.attrs.storageSource?.versionId ?? undefined) !== storageSource?.versionId) return false;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...card.attrs, ...next, publicDataset: null }));
      return editor.state.doc.nodeAt(pos)?.attrs.sourceVersion === next.sourceVersion;
    }, { storageSource: nextSource, externalSource: nextExternalSource, signal });
    toast.success(`Updated "${tableName}" (${meta.rowCount.toLocaleString()} rows)`);
  };

  const attachSource = (choice: DatasetAttachmentChoice) => {
    if (editor.isDestroyed) return;
    const pos = node.attrs.blockId ? findNoteBlock(editor.state.doc, node.attrs.blockId)?.pos : getPos();
    const current = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
    if (typeof pos === 'number' && current?.type.name === 'datasetCard') extension.options.onAttachSource?.(choice, pos + current.nodeSize);
  };

  const openReplacement = (title: string, initialFile?: File) => {
    extension.options.onReplace?.({ title, initialFile, onImport: handleReplaceFile, onAttach: attachSource });
  };

  const shareDataset = async () => {
    if (!storageSource || sharing) return;
    setSharing(true);
    try {
      const path = `/api/notes/${encodeURIComponent(noteId)}/artifacts/${encodeURIComponent(storageSource.artifactId)}/presentations`;
      const { id } = await noteArtifactRequest<{ id: string }>(path, artifactPost({
        versionId: storageSource.versionId,
        options: { preview: false, download: 'original' },
      }));
      if (editor.isDestroyed || !editor.isEditable) return;
      const pos = node.attrs.blockId ? findNoteBlock(editor.state.doc, node.attrs.blockId)?.pos : getPos();
      const card = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
      if (typeof pos !== 'number' || card?.type.name !== 'datasetCard' ||
          card.attrs.datasetId !== datasetId || card.attrs.storageSource?.versionId !== storageSource.versionId) {
        throw new Error('The dataset changed. Open its sharing settings again.');
      }
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, {
        ...card.attrs, publicDataset: { ...storageSource, presentationId: id },
      }));
      setShareDialog(false);
      toast.success('Publish the memo to share the full dataset.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update dataset sharing.');
    } finally {
      setSharing(false);
    }
  };

  const handleDelete = async () => {
    if (runtime && datasetId) {
      await runtime.dropDataset(datasetId, tableName).catch(() => {});
    }
    deleteNode();
  };

  if (runtime?.readerMode) {
    return (
      <NodeViewWrapper data-note-cell-id={node.attrs.blockId} data-type="dataset-card" className="my-4">
        <div
          contentEditable={false}
          className="rounded-box border border-base-300 bg-base-100 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet size={15} className="text-primary shrink-0" />
            <span className="font-medium text-base-content truncate">{fileName}</span>
            <code className="badge badge-soft badge-xs font-mono">{tableName}</code>
          </div>
          <span className="text-base-content/70 note-bi-tabular">
            {rowCount.toLocaleString()} rows · {columnCount} cols · {formatBytes(byteSize)}
          </span>
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper data-note-cell-id={node.attrs.blockId} data-type="dataset-card" className="my-5 font-sans">
      <div
        contentEditable={false}
        className="note-compute-card rounded-xl overflow-hidden"
      >
        <div className="note-compute-header note-dataset-header flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs">
          <div className="note-dataset-identity">
            <div className="note-dataset-name">
              <FileSpreadsheet size={16} aria-hidden="true" />
              <h3 className="note-card-title">{fileName || tableName}</h3>
            </div>
            <div className="note-dataset-details">
              <Popover open={editingName} onOpenChange={open => {
                if (open) {
                  setNameDraft(tableName);
                  setEditingName(true);
                } else if (editingName) {
                  void handleRenameTable();
                }
              }}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={busy}
                    title="Rename SQL table identifier"
                    className="notes-db-action note-dataset-table-name rounded-field font-mono"
                  >
                    <span className="truncate">{tableName}</span>
                    <Pencil size={11} className="shrink-0" aria-hidden="true" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" aria-label="Rename dataset SQL table" className="w-80 overflow-y-auto max-h-[var(--radix-popover-content-available-height)]"
                  onEscapeKeyDown={event => {
                    event.preventDefault();
                    cancelTableRename();
                  }}
                >
                  <form className="grid gap-3" onSubmit={event => {
                    event.preventDefault();
                    void handleRenameTable();
                  }}>
                    <label className="grid gap-1.5 text-sm font-medium">
                      Dataset SQL table name
                      <Input value={nameDraft} onChange={event => setNameDraft(event.target.value)} className="font-mono" />
                    </label>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="cancel" size="sm" onClick={cancelTableRename}>Cancel</Button>
                      <Button type="submit" size="sm">Rename</Button>
                    </div>
                  </form>
                </PopoverContent>
              </Popover>

              <span className="note-dataset-stats note-bi-tabular">
                {rowCount.toLocaleString()} rows · {columnCount} cols · {formatBytes(byteSize)} · {format.toUpperCase()}
                {externalSource ? (shareExternalSource ? ' · External URL (shared)' : ' · External URL (private)') : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 max-w-full flex-wrap ms-auto">
            <NoteSegment<'profile' | 'sample'> value={view} label="Dataset preview" onChange={setView} choices={[
              { value: 'profile', label: `Column profile (${profile.length})`, text: 'Profile', icon: <BarChart3 size={13} /> },
              ...(sampleRows.length ? [{ value: 'sample' as const, label: `Preview ${sampleRows.length} rows`, text: 'Sample', icon: <TableIcon size={13} /> }] : []),
            ]} />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={handleQueryInSql}
              className="h-8 px-2 text-[11px] gap-1 cursor-pointer"
            >
              <Database size={12} /> Query in SQL
            </Button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button type="button" disabled={busy} aria-label="Dataset options" className="notes-db-action notes-db-icon rounded-lg"><MoreHorizontal size={15} /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="notes-db-popup">
                {externalSource && (
                  <>
                    <DropdownMenuItem onSelect={() => {
                      updateAttributes({ shareExternalSource: !shareExternalSource });
                      toast.success(
                        shareExternalSource
                          ? 'Publish updates to hide the external dataset URL from readers.'
                          : 'Publish updates so readers can download and query this external dataset.',
                      );
                    }}>
                      {shareExternalSource ? <Lock aria-hidden="true" /> : <Globe aria-hidden="true" />}
                      {shareExternalSource ? 'Hide external URL on publish' : 'Share external URL on publish'}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                {storageSource && (
                  <>
                    {publicDataset ? (
                      <DropdownMenuItem onSelect={() => {
                        updateAttributes({ publicDataset: null });
                        toast.success('Publish updates to remove public dataset access.');
                      }}>
                        <Lock aria-hidden="true" /> Make dataset private
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => setShareDialog(true)}>
                        <Globe aria-hidden="true" /> Make dataset public
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onSelect={handleAnalyzeInPython}><Code2 size={13} /> Analyze in Python</DropdownMenuItem>
                <DropdownMenuItem onSelect={handleAutoChart}><BarChart3 size={13} /> Create chart</DropdownMenuItem>
                <DropdownMenuSeparator />
                {originalUrl ? <DropdownMenuItem asChild><a href={originalUrl}><Download size={13} /> Download original</a></DropdownMenuItem> :
                  externalSource ? <DropdownMenuItem asChild><a href={externalSource.url} target="_blank" rel="noopener noreferrer" download={fileName}><Download size={13} /> Download from external URL</a></DropdownMenuItem> :
                  <DropdownMenuItem disabled={!source} onSelect={() => source && downloadLocalDatasetFile(source.file, source.file.name)}><Download size={13} /> Download original</DropdownMenuItem>}
                <DropdownMenuItem disabled={!source && !storageSource} onSelect={() => {
                  if (storageSource) attachSource({ source: storageSource });
                  else if (source) attachSource({ file: source.file });
                }}>
                  <Paperclip aria-hidden="true" /> Attach source to memo
                </DropdownMenuItem>
                {!storageSource && isStorageAnalysisDataset(fileName) && (
                  <DropdownMenuItem onSelect={() => openReplacement('Save dataset source to Storage', source?.file)}>
                    <HardDrive aria-hidden="true" /> Save source to Storage
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => openReplacement('Replace dataset file')}><RefreshCw size={13} /> Replace dataset file</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="notes-db-danger" onSelect={() => void handleDelete()}><Trash2 size={13} /> Remove dataset</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <Dialog open={shareDialog} onOpenChange={open => { if (!sharing) setShareDialog(open); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Make dataset public?</DialogTitle>
              <DialogDescription>
                After you publish the memo, anyone with the link can query and download every row and column in {fileName}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={sharing} onClick={() => setShareDialog(false)}>Cancel</Button>
              <Button disabled={sharing} onClick={() => void shareDataset()}>{sharing ? 'Saving…' : 'Share on publish'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {(isMissingLocally || sourceMissing || source?.storage === 'memory') && (
          <div
            role="status"
            className="alert alert-warning alert-soft rounded-none border-x-0 border-t-0 border-b border-base-300 flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
          >
            <div className="flex items-start gap-1.5">
              <AlertTriangle aria-hidden="true" size={14} className="shrink-0 text-warning" />
              <div>
                {sourceMissing && <p>Original file unavailable on this device</p>}
                {isMissingLocally && <p>Dataset bytes are stored locally on the original device. Re-attach the file here to query it in DuckDB.</p>}
                {source?.storage === 'memory' && <p>The original file is available until you close or reload this page.</p>}
              </div>
            </div>
            {(isMissingLocally || sourceMissing) && <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => openReplacement('Re-attach dataset file')}>
              Re-attach file
            </Button>}
          </div>
        )}

        {(profile.length > 0 || sampleColumns.length > 0) && (
          <div className="grid">
            {profile.length > 0 && (
              <motion.div
                {...enter}
                aria-hidden={view !== 'profile' || undefined}
                inert={view !== 'profile' || undefined}
                className={`col-start-1 row-start-1 min-w-0 note-dataset-profile-grid note-compute-scroll ${
                  view !== 'profile' ? 'invisible pointer-events-none select-none' : 'relative z-10'
                }`}
              >
                {profile.map((col, index) => (
                  <motion.div
                    initial={reducedMotion ? false : { opacity: 0.7, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: reducedMotion ? 0 : 0.14, ease: NOTE_MOTION_EASE, delay: reducedMotion ? 0 : Math.min(index * 0.018, 0.1) }}
                    key={col.name}
                    className="note-dataset-profile-card"
                  >
                    <div>
                      <div className="note-dataset-col-head">
                        <span className="note-dataset-col-name" title={col.name}>
                          {col.name}
                        </span>
                        <span className="note-dataset-col-type">
                          {col.type}
                        </span>
                      </div>
                      <div className="note-dataset-col-meta note-bi-tabular">
                        <span>{col.distinctCount.toLocaleString()} unique</span>
                        <span>{col.nullPct > 0 ? `${col.nullPct}% null` : '0% null'}</span>
                      </div>
                    </div>
                    <div>
                      <MiniHistogram bins={col.histogram} />
                      {(col.min !== null && col.min !== undefined) && (
                        <div className="note-dataset-col-range">
                          <span className="truncate" title={String(col.min)}>{String(col.min)}</span>
                          {col.max !== null && col.max !== undefined && col.max !== col.min && (
                            <>
                              <span className="opacity-50">→</span>
                              <span className="truncate" title={String(col.max)}>{String(col.max)}</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </motion.div>
                ))}
              </motion.div>
            )}

            {sampleColumns.length > 0 && (
              <motion.div
                {...enter}
                aria-hidden={view !== 'sample' || undefined}
                inert={view !== 'sample' || undefined}
                className={`col-start-1 row-start-1 note-dataset-sample-body min-w-0 ${
                  view !== 'sample' ? 'invisible pointer-events-none select-none' : 'relative z-10'
                }`}
              >
                <NoteDataTable caption="Dataset sample" columns={sampleColumns} rows={sampleRows} showSearch={false} pageSize={10} />
              </motion.div>
            )}
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export default DatasetCardNodeView;
