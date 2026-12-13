import { noteCellResultStatus, noteCellSourceVersion } from '@memolab/ui/note-document-data';
import { downloadResultAsCsv, NoteDataTable } from '@memolab/ui/note-bi';
import { uploadNoteImage } from '../../../services/apiDatabaseAdapter';
import { NoteArtifactReader } from '../NoteArtifactReader';
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import {
  Play, Check, AlertCircle, Trash2, ChevronDown, ChevronRight, X,
  Pencil, Terminal, ImagePlus, Link2, Plus, Square, Eye, EyeOff, Download, Database, Eraser, Maximize2, BarChart3, Table as TableIcon, MoreHorizontal,
} from 'lucide-react';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { NoteCopyButton } from '@memolab/ui/note-controls';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import { useNoteRuntime } from '../runtime/NoteRuntimeProvider';
import { NoteCellCodeEditor } from '../runtime/NoteCellCodeEditor';
import { DatabaseChartVisualizer } from '@/components/database/DatabaseChartVisualizer';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NOTE_MOTION_EASE, NoteComputeProgress, NoteSegment, useNoteChartTheme } from '../runtime/NoteComputeControls';
import { focusNextComputeCell, pendingChartRuns } from '../runtime/cellHelpers';
import type { PythonExecutionResult, PythonTableOutput } from '../../../lib/notes/wasm/sandboxProtocol';

const SAFE_PYTHON_IMAGE_RE = /^(https?:\/\/|\/[^/]|data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\r\n]+$)/i;

export const PythonExecutionNodeView: React.FC<NodeViewProps> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  extension,
  getPos,
}) => {
  const runtime = useNoteRuntime();
  const blockId = String(node.attrs.blockId || '');
  const code = (node.attrs.code as string) || '';
  const stdout = (node.attrs.stdout as string) || '';
  const stderr = (node.attrs.stderr as string) || '';
  const exitCode = node.attrs.exitCode as number | null;
  const executionTime = node.attrs.executionTime as number | null;
  const executionCount = typeof node.attrs.executionCount === 'number' ? node.attrs.executionCount : null;
  const packages = Array.isArray(node.attrs.packages) ? (node.attrs.packages as string[]) : [];
  const tableOutput = (node.attrs.tableOutput as PythonTableOutput | null) || null;
  const exportedTables = Array.isArray(node.attrs.exportedTables)
    ? (node.attrs.exportedTables as Array<PythonExecutionResult['exportedTables'][number] | string>).map(table =>
        typeof table === 'string' ? { name: table, columns: [], rowCount: null } : table)
    : [];
  const savedArtifacts = node.attrs.savedArtifacts || [];
  const artifactWarning = node.attrs.artifactWarning || '';
  const images = (node.attrs.images as string[]) || [];
  const isCodeCollapsed = Boolean(node.attrs.isCodeCollapsed);
  const effectiveCodeCollapsed = isCodeCollapsed || Boolean(runtime?.readerMode);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const [runStatus, setRunStatus] = useState({ message: '', show: false });
  const resultPane = useRef<HTMLDivElement>(null);
  const theme = useNoteChartTheme();
  const reduced = useReducedMotion();
  const motionTransition = { duration: reduced ? 0 : 0.18, ease: NOTE_MOTION_EASE };
  const [resultView, setResultView] = useState<'table' | 'chart'>('table');
  const [isOutputCollapsed, setIsOutputCollapsed] = useState(false);
  const [isEditingOutput, setIsEditingOutput] = useState(false);
  const [showStderrInput, setShowStderrInput] = useState(() => stderr.length > 0);
  const [showImageUrlInput, setShowImageUrlInput] = useState(false);
  const [imageUrlDraft, setImageUrlDraft] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const stdoutEditorRef = useRef<HTMLTextAreaElement>(null);

  const isStale = Boolean(blockId && runtime?.staleBlockIds.has(blockId));
  const paused = Boolean(runtime?.paused);
  const busy = Boolean(blockId && runtime?.runningBlockIds.has(blockId));
  const delivery = runtime?.pythonDeliveries.get(blockId);
  const acknowledgePython = runtime?.acknowledgePython;
  const invalidatePython = runtime?.invalidatePython;
  const runPythonCell = runtime?.runPythonCell;
  const registerCellRunner = runtime?.registerCellRunner;

  const applyManualOutput = useCallback(
    (patch: { stdout?: string; stderr?: string; images?: string[] }) => {
      invalidatePython?.(blockId);
      const nextStdout = patch.stdout !== undefined ? patch.stdout : stdout;
      const nextStderr = patch.stderr !== undefined ? patch.stderr : stderr;
      const nextImages = patch.images !== undefined ? patch.images : images;
      const hasAny = nextStdout.length > 0 || nextStderr.length > 0 || nextImages.length > 0;
      updateAttributes({
        run: null,
        executionTime: null,
        exitCode: nextStderr.trim().length > 0 ? 1 : hasAny ? 0 : null,
        stdout: nextStdout,
        stderr: nextStderr,
        images: nextImages,
        tableOutput: null,
        artifactWarning: '',
      });
    },
    [stdout, stderr, images, updateAttributes, blockId, invalidatePython]
  );

  const openManualOutputEditor = useCallback(() => {
    setIsOutputCollapsed(false);
    setShowStderrInput(prev => prev || stderr.length > 0);
    setIsEditingOutput(true);
    requestAnimationFrame(() => stdoutEditorRef.current?.focus());
  }, [stderr.length]);

  const handleManualImageUpload = useCallback(
    async (file: File) => {
      if (images.length >= 20) {
        toast.error('Maximum of 20 output images per Python cell');
        return;
      }
      setUploadingImage(true);
      try {
        let src: string;
        if (extension.options.noteId) {
          src = await uploadNoteImage(extension.options.noteId, file);
        } else {
          src = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Could not read image file'));
            reader.readAsDataURL(file);
          });
        }
        applyManualOutput({ images: [...images, src] });
        toast.success('Added output image');
      } catch (err: any) {
        toast.error(err?.message || 'Failed to upload output image');
      } finally {
        setUploadingImage(false);
      }
    },
    [images, extension.options.noteId, applyManualOutput]
  );

  const handleAddImageUrl = useCallback(() => {
    const trimmed = imageUrlDraft.trim();
    if (!trimmed) return;
    if (images.length >= 20) {
      toast.error('Maximum of 20 output images per Python cell');
      return;
    }
    if (!SAFE_PYTHON_IMAGE_RE.test(trimmed)) {
      toast.error('Enter a valid http(s)://, /api/notes/..., or data:image/... URL');
      return;
    }
    applyManualOutput({ images: [...images, trimmed] });
    setImageUrlDraft('');
    setShowImageUrlInput(false);
  }, [imageUrlDraft, images, applyManualOutput]);

  const handleRemoveImage = useCallback(
    (index: number) => {
      applyManualOutput({ images: images.filter((_, idx) => idx !== index) });
    },
    [images, applyManualOutput]
  );

  const runCode = useCallback(async () => {
    if (!code.trim() || !runPythonCell) return;
    setRunStatus({ message: '', show: false });
    setIsEditingOutput(false);
    setIsOutputCollapsed(false);
    try {
      await runPythonCell(blockId, code, noteCellSourceVersion('pythonCell', { code }));
    } catch (error) {
      if (!editor.isDestroyed) {
        setRunStatus({ message: error instanceof Error ? error.message : 'Python execution failed', show: true });
      }
    }
  }, [blockId, code, editor, runPythonCell]);

  useEffect(() => {
    if (!delivery || !acknowledgePython || editor.isDestroyed || paused) return;
    const position = getPos();
    const cell = typeof position === 'number' ? editor.state.doc.nodeAt(position) : undefined;
    if (cell?.type.name !== 'pythonCell' || cell.attrs.blockId !== blockId) return;
    if (!acknowledgePython(blockId, delivery.id)) return;
    if (noteCellSourceVersion('pythonCell', cell.attrs) !== delivery.source) return;
    const result = delivery.result;
    if (!result) {
      setRunStatus({ message: delivery.error || 'Python execution failed', show: true });
      return;
    }
    updateAttributes({
      run: {
        source: delivery.source,
        ...(result.exitCode !== 0 && { diagnostic: (result.stderr || 'Python exited with an error.').slice(0, 2000) }),
      },
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      executionTime: result.executionTime,
      executionCount: result.executionCount,
      images: result.images,
      packages: result.packages,
      tableOutput: result.tableOutput,
      exportedTables: result.exportedTables,
      savedArtifacts: [],
      artifactWarning: '',
    });
    setRunStatus({
      message: result.exitCode === 0 ? `Python completed in ${result.executionTime} ms` : 'Python execution failed',
      show: false,
    });
  }, [acknowledgePython, blockId, delivery, editor, getPos, paused, updateAttributes]);

  useEffect(() => {
    if (!runStatus.message || runStatus.show || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = resultPane.current?.animate([{ opacity: 0.72 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
    return () => animation?.cancel();
  }, [runStatus]);

  const runCodeRef = useRef(runCode);
  runCodeRef.current = runCode;
  useEffect(() => {
    if (!registerCellRunner || !blockId) return;
    return registerCellRunner(blockId, () => runCodeRef.current());
  }, [blockId, registerCellRunner]);

  const handleClearOutput = useCallback(() => {
    invalidatePython?.(blockId);
    setRunStatus({ message: '', show: false });
    setIsEditingOutput(false);
    setShowStderrInput(false);
    setShowImageUrlInput(false);
    setImageUrlDraft('');
    updateAttributes({
      run: null,
      stdout: '',
      stderr: '',
      exitCode: null,
      executionTime: null,
      executionCount: null,
      images: [],
      packages: [],
      tableOutput: null,
      exportedTables: [],
      savedArtifacts: [],
      artifactWarning: '',
    });
  }, [blockId, invalidatePython, updateAttributes]);

  const insertSqlQueryAfter = useCallback((table: Pick<PythonExecutionResult['exportedTables'][number], 'name' | 'columns'>, chart = false) => {
    if (editor.isDestroyed) return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const tableName = table.name.replaceAll('"', '""');
    const catalogColumns = runtime?.tables.find(entry => entry.name === table.name)?.columns ?? table.columns ?? [];
    const numeric = catalogColumns.filter(column => column.type === 'number');
    const typesKnown = catalogColumns.some(column => column.type !== 'unknown');
    const dimension = catalogColumns.find(column => column.type === 'date')
      || catalogColumns.find(column => column.type !== 'number' && column.type !== 'unknown')
      || (typesKnown ? catalogColumns[0] : undefined);
    const metric = numeric.find(column => column !== dimension) || numeric[0];
    const blockId = `block_${crypto.randomUUID()}`;
    const pending = pendingChartRuns.get(editor) || new Set<string>();
    if (chart) {
      pending.add(blockId);
      pendingChartRuns.set(editor, pending);
    }
    const inserted = editor.commands.insertContentAt(pos + node.nodeSize, {
      type: 'sqlCell',
      attrs: {
        blockId,
        sourceKind: 'local-duckdb',
        connectionId: 'local-duckdb',
        connectionName: 'DuckDB (Local WASM)',
        sql: `SELECT * FROM "${tableName}"${chart ? '' : ' LIMIT 100'};`,
        viewMode: chart ? 'chart' : 'table',
        ...(chart && {
          chartTitle: table.name,
          chartType: dimension?.type === 'date' && metric ? 'line' : 'bar',
          xAxis: dimension?.name || '',
          yAxes: metric ? [metric.name] : [],
          ...(!metric && typesKnown && { chartConfig: { aggregation: 'count' } }),
        }),
      },
    }, { updateSelection: false });
    if (!inserted) pending.delete(blockId);
  }, [editor, getPos, node.nodeSize, runtime?.tables]);

  const hasStoredOutput =
    !!node.attrs.run ||
    stdout.length > 0 ||
    stderr.length > 0 ||
    images.length > 0 ||
    Boolean(tableOutput) ||
    exportedTables.length > 0 ||
    savedArtifacts.length > 0 ||
    !!artifactWarning;
  const showOutputSection = hasStoredOutput || busy || isEditingOutput || Boolean(runStatus.message);

  return (
    <NodeViewWrapper
      data-note-cell-id={node.attrs.blockId}
      data-type="python-cell"
      contentEditable={false}
      className="note-compute-card my-3 rounded-xl overflow-hidden"
      aria-busy={busy}
    >
      <NoteComputeProgress running={busy} success={exitCode === 0 && runStatus.message ? String(executionCount) : ''} />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) void handleManualImageUpload(file);
          event.currentTarget.value = '';
        }}
      />

      {/* Cell Header Toolbar */}
      <div
        className="note-compute-header flex flex-wrap items-center justify-between gap-2 select-none text-xs"
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="notes-sql-badge shrink-0">
            <TechnologyIcon name="python" size={13} />
            <span>Python</span>
          </span>
          <input type="text" aria-label="Python cell title" placeholder="Cell title" maxLength={160}
            className="note-compute-name note-card-title rounded-field"
            value={node.attrs.title || ''} onChange={event => updateAttributes({ title: event.currentTarget.value })} />

          {executionCount !== null && (
            <span className="font-mono text-[11px] text-base-content/70" title="Execution count">
              [{executionCount}]
            </span>
          )}

          {executionTime !== null && (
            <Badge
              variant={exitCode === 0 ? 'success' : 'destructive'}
              size="xs"
              className="text-ui-meta font-mono shrink-0"
            >
              {exitCode === 0 ? <Check size={10} className="mr-1" /> : <AlertCircle size={10} className="mr-1" />}
              {executionTime}ms
            </Badge>
          )}

          {isStale && (
            <span
              className="badge badge-warning badge-soft badge-xs font-medium"
              title="Upstream dataset or query changed since last execution"
            >
              Stale
            </span>
          )}

          {packages.slice(0, 4).map((pkg) => (
            <span
              key={pkg}
              className="hidden sm:inline-flex badge badge-outline badge-xs border-base-300 bg-base-100 text-base-content/70 font-mono"
            >
              {pkg}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <NoteCopyButton text={code} label="Copy Python code" />

          <Button
            variant="ghost"
            size="xs"
            className="px-1.5 text-ui-meta gap-1 text-base-content/70 hover:text-base-content"
            onClick={() => updateAttributes({ isCodeCollapsed: !isCodeCollapsed })}
            title={effectiveCodeCollapsed ? 'Show Python code' : 'Collapse Python code'}
          >
            {effectiveCodeCollapsed ? <Eye size={12} /> : <EyeOff size={12} />}
            <span className="hidden md:inline">{effectiveCodeCollapsed ? 'Code' : 'Hide'}</span>
          </Button>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="notes-db-action notes-db-icon rounded-field" aria-label="Python cell options"><MoreHorizontal size={15} /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="notes-db-popup">
              <DropdownMenuItem onSelect={() => { if (isEditingOutput) setIsEditingOutput(false); else openManualOutputEditor(); }}>
                <Pencil size={13} /> {hasStoredOutput ? 'Edit output manually' : 'Add output manually'}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {hasStoredOutput && <DropdownMenuItem onSelect={handleClearOutput} className="notes-db-danger"><Eraser aria-hidden="true" /> Clear output</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => { invalidatePython?.(blockId); deleteNode(); }} className="notes-db-danger"><Trash2 aria-hidden="true" /> Delete cell</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {busy ? (
            <Button
              size="xs"
              variant="cancel"
              onClick={() => void runtime?.interruptPython()}
              className="px-2.5 text-ui-label font-semibold gap-1 ml-1"
              aria-label="Interrupt Python execution and reset this memo’s kernel"
              title="Stop and reset Python for this memo. Clears variables, queued runs, and the checkpoint."
            >
              <Square size={10} className="fill-current" />
              <span>Stop &amp; reset</span>
            </Button>
          ) : (
            <Button
              size="xs"
              disabled={busy}
              onClick={() => void runCode()}
              className="px-2.5 text-ui-label font-semibold gap-1 ml-1"
            >
              <Play size={11} className="fill-current" />
              <span>Run</span>
              <span className="text-ui-meta opacity-75 font-mono ml-0.5">⌘↵</span>
            </Button>
          )}
        </div>
      </div>

      {/* CodeMirror 6 Editor */}
      <AnimatePresence initial={false}>
      {!effectiveCodeCollapsed && (
        <motion.div key="code" className="relative overflow-hidden" initial={reduced ? false : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={motionTransition}>
          <NoteCellCodeEditor
            language="python"
            value={code}
            onChange={(nextCode) => {
              updateAttributes({ code: nextCode });
              if (blockId) runtime?.markBlockEdited(blockId);
            }}
            onRun={() => void runCode()}
            onRunAndNext={() => {
              void runCode();
              focusNextComputeCell(editor, getPos);
            }}
            tables={runtime?.tables}
            errorMessage={exitCode !== null && exitCode !== 0 ? stderr : null}
            placeholder="# Query local tables: df = note.sql('SELECT * FROM dataset LIMIT 100')&#10;# Export DataFrame: note.export('summary', df)"
            ariaLabel="Python code"
            minHeight={72}
          />
        </motion.div>
      )}
      </AnimatePresence>

      {/* Output Console Section */}
      {showOutputSection && (
        <div className="notes-python-output">
          <div className="notes-python-output-header">
            <button type="button" className="notes-db-action rounded-lg" aria-expanded={!isOutputCollapsed}
              onClick={() => setIsOutputCollapsed(value => !value)}>
              {isOutputCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              Output
            </button>
            {!busy && <span className="notes-python-result-status">
              {isEditingOutput ? 'Manual output' : !node.attrs.run && hasStoredOutput ? 'Stored output' : noteCellResultStatus('pythonCell', node.attrs)}
            </span>}
            <div className="notes-python-output-actions">
              {busy ? (
                <span className="flex items-center gap-1.5 text-[var(--note-accent-text)]">
                  <MathCurveLoader size={12} color="currentColor" />
                  <span>
                    {runtime?.pyodideStatus === 'booting'
                      ? 'Loading Pyodide WASM…'
                      : runtime?.pyodideStatus === 'installing'
                        ? runtime?.pyodideDetail || 'Installing Python wheels…'
                        : 'Executing in isolated Pyodide…'}
                  </span>
                </span>
              ) : isEditingOutput ? (
                <button
                  type="button"
                  onClick={() => setIsEditingOutput(false)}
                  className="notes-db-action rounded-lg text-xs"
                >
                  <Check size={11} /> Done
                </button>
              ) : (
                <>
                  {(stdout || stderr) && (
                    <NoteCopyButton
                      text={[stdout, stderr].filter(Boolean).join('\n')}
                      label="Copy Python output"
                    />
                  )}
                  <button
                    type="button"
                    onClick={openManualOutputEditor}
                    className="notes-db-action rounded-lg text-xs"
                    title="Modify output manually"
                  >
                    <Pencil size={10} /> Edit
                  </button>
                </>
              )}
            </div>
          </div>

          <div role="status" className={runStatus.show ? 'px-3 py-1 text-xs text-base-content' : 'sr-only'}>
            {runStatus.message}
          </div>
          <AnimatePresence initial={false}>
          {!isOutputCollapsed && (
            <motion.div key="output" className="overflow-hidden" initial={reduced ? false : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={motionTransition}>
            <div ref={resultPane} className="notes-python-output-body note-compute-scroll">
              {isEditingOutput ? (
                <div className="space-y-3 font-sans">
                  <div className="space-y-1">
                    <label
                      htmlFor={`py-stdout-${node.attrs.blockId || 'cell'}`}
                      className="block text-[11px] font-medium text-base-content/75"
                    >
                      Standard output (stdout)
                    </label>
                    <textarea
                      ref={stdoutEditorRef}
                      id={`py-stdout-${node.attrs.blockId || 'cell'}`}
                      value={stdout}
                      onChange={event => applyManualOutput({ stdout: event.target.value })}
                      rows={Math.max(3, Math.min(12, stdout.split('\n').length + 1))}
                      placeholder="Paste or type stdout output here..."
                      className="notes-python-output-input textarea textarea-sm w-full resize-y"
                    />
                  </div>

                  {showStderrInput ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor={`py-stderr-${node.attrs.blockId || 'cell'}`}
                          className="block text-[11px] font-medium text-error"
                        >
                          Error output (stderr)
                        </label>
                        {!stderr && (
                          <button
                            type="button"
                            onClick={() => setShowStderrInput(false)}
                            className="notes-db-action rounded-field text-xs"
                          >
                            Hide
                          </button>
                        )}
                      </div>
                      <textarea
                        id={`py-stderr-${node.attrs.blockId || 'cell'}`}
                        value={stderr}
                        onChange={event => applyManualOutput({ stderr: event.target.value })}
                        rows={Math.max(2, Math.min(8, stderr.split('\n').length + 1))}
                        placeholder="Optional error or traceback output..."
                        className="notes-python-output-input textarea textarea-sm w-full resize-y"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowStderrInput(true)}
                      className="notes-db-action rounded-field text-xs"
                    >
                      <Plus size={11} /> Add error output (stderr)
                    </button>
                  )}

                  {/* Manual output images / charts */}
                  <div className="space-y-2 pt-1 border-t border-base-300">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-medium text-base-content/75">
                        Output images / plots ({images.length})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={uploadingImage}
                          onClick={() => imageInputRef.current?.click()}
                          className="notes-db-action notes-db-picker rounded-field text-xs"
                        >
                          <ImagePlus size={12} /> {uploadingImage ? 'Uploading…' : 'Upload image'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowImageUrlInput(v => !v)}
                          className="notes-db-action notes-db-picker rounded-field text-xs"
                        >
                          <Link2 size={12} /> Image URL
                        </button>
                      </div>
                    </div>

                    {showImageUrlInput && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          value={imageUrlDraft}
                          onChange={event => setImageUrlDraft(event.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              handleAddImageUrl();
                            }
                          }}
                          placeholder="https://example.com/plot.png"
                          className="notes-python-output-input flex-1 min-w-0 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={handleAddImageUrl}
                          className="notes-db-action notes-db-picker rounded-lg text-xs"
                        >
                          Add
                        </button>
                      </div>
                    )}

                    {images.length > 0 && (
                      <div className="flex flex-wrap gap-2.5">
                        {images.map((imgSrc, idx) => (
                          <div
                            key={`${idx}-${imgSrc.slice(0, 32)}`}
                            className="relative group rounded-box overflow-hidden border border-base-300 bg-base-200 p-1"
                          >
                            <img
                              src={imgSrc}
                              alt={`Plot output ${idx + 1}`}
                              className="rounded max-h-36 object-contain"
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(idx)}
                              aria-label={`Remove output image ${idx + 1}`}
                              title="Remove image"
                              className="btn btn-neutral btn-square btn-xs absolute top-1.5 right-1.5 h-7 min-h-7 w-7 text-error"
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {exportedTables.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pb-1">
                      {exportedTables.map((tbl) => (
                        <div
                          key={tbl.name}
                          className="notes-python-export"
                        >
                          <Database size={11} />
                          <span className="font-mono font-medium">
                            {tbl.name}{tbl.rowCount != null && ` (${tbl.rowCount.toLocaleString()} rows)`}
                          </span>
                          <button
                            type="button"
                            onClick={() => insertSqlQueryAfter(tbl)}
                            className="notes-db-action rounded-lg text-xs"
                          >
                            Query in SQL
                          </button>
                          <button type="button" onClick={() => insertSqlQueryAfter(tbl, true)} className="notes-db-action rounded-lg text-xs">
                            <BarChart3 size={13} /> Visualize in DuckDB Chart
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {stdout && (
                    <pre className="text-base-content whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed select-text font-mono text-ui-meta">
                      {stdout}
                    </pre>
                  )}

                  {stderr && (
                    <pre className="text-error whitespace-pre-wrap [overflow-wrap:anywhere] leading-relaxed select-text font-mono text-ui-meta notes-python-stderr">
                      {stderr}
                    </pre>
                  )}

                  {tableOutput && tableOutput.columns.length > 0 && (
                    <div className="notes-python-frame">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-ui-meta text-base-content/70 font-sans pb-2">
                        <span>
                          DataFrame preview · {tableOutput.rowCount.toLocaleString()} rows × {tableOutput.columns.length} cols
                        </span>
                        <NoteSegment<'table' | 'chart'> value={resultView} onChange={setResultView} label="DataFrame view" choices={[
                          { value: 'table', label: 'Table', text: 'Table', icon: <TableIcon size={13} /> },
                          { value: 'chart', label: 'Chart', text: 'Chart', icon: <BarChart3 size={13} /> },
                        ]} />
                        <button
                          type="button"
                          onClick={() => downloadResultAsCsv('python_dataframe', tableOutput.columns, tableOutput.rows)}
                          className="notes-db-action rounded-lg"
                        >
                          <Download size={11} />
                          Export CSV
                        </button>
                      </div>
                      <div className="grid">
                        <div
                          aria-hidden={resultView !== 'table' || undefined}
                          inert={resultView !== 'table' || undefined}
                          className={`col-start-1 row-start-1 min-w-0 ${
                            resultView !== 'table' ? 'invisible pointer-events-none select-none' : 'relative z-10'
                          }`}
                        >
                          <NoteDataTable
                            caption="Python DataFrame"
                            columns={tableOutput.columns}
                            rows={tableOutput.rows}
                            showSearch={tableOutput.rows.length > 10}
                            pageSize={10}
                          />
                        </div>
                        <div
                          aria-hidden={resultView !== 'chart' || undefined}
                          inert={resultView !== 'chart' || undefined}
                          className={`col-start-1 row-start-1 min-w-0 ${
                            resultView !== 'chart' ? 'invisible pointer-events-none select-none' : 'relative z-10'
                          }`}
                        >
                          <DatabaseChartVisualizer columns={tableOutput.columns} rows={tableOutput.rows} theme={theme} />
                        </div>
                      </div>
                    </div>
                  )}

                  {images.length > 0 && (
                    <div className="pt-2 flex flex-wrap gap-3">
                      {images.map((imgSrc, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setLightboxImage(imgSrc)}
                          className="group relative rounded-box overflow-hidden border border-base-300 bg-base-200 max-w-full p-1 cursor-zoom-in"
                          title="Click to zoom figure"
                        >
                          <img
                            src={imgSrc}
                            alt={`Plot output ${idx + 1}`}
                            className="rounded max-h-80 object-contain mx-auto"
                          />
                          <span className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity rounded-field bg-neutral/85 p-1 text-neutral-content">
                            <Maximize2 size={12} />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {savedArtifacts.map((artifact: any) => (
                    <NoteArtifactReader key={artifact.presentationId} noteId={extension.options.noteId} attrs={{ ...artifact, layout: 'inline' }} showOriginalDownload />
                  ))}
                  {artifactWarning && <p role="status">{artifactWarning}</p>}
                  {!stdout && !stderr && !tableOutput && exportedTables.length === 0 && images.length === 0 && !savedArtifacts.length && !artifactWarning && !busy && (
                    <div className="note-compute-empty"><Terminal size={18} /><strong>No output</strong><span>Return a DataFrame or print a value to see it here.</span></div>
                  )}
                </>
              )}
            </div>
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      )}

      <Dialog open={Boolean(lightboxImage)} onOpenChange={(open) => { if (!open) setLightboxImage(null); }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-mono">Matplotlib Figure Output</DialogTitle>
          </DialogHeader>
          {lightboxImage && (
            <div className="flex justify-center overflow-auto max-h-[75vh] rounded-box border border-base-300 bg-base-200 p-2">
              <img src={lightboxImage} alt="Expanded Python figure" className="max-w-full object-contain" />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </NodeViewWrapper>
  );
};

export default PythonExecutionNodeView;
