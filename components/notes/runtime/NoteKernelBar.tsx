import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  BookOpen,
  Cpu,
  Database,
  Loader2,
  PanelRight,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NOTE_MOTION_EASE } from './NoteComputeControls';
import { useNoteRuntime } from './NoteRuntimeProvider';

function statusDotClass(status: string): string {
  switch (status) {
    case 'ready':
      return 'status status-success';
    case 'booting':
    case 'installing':
    case 'running':
      return 'status status-warning animate-pulse';
    case 'error':
      return 'status status-error';
    default:
      return 'status status-neutral opacity-60';
  }
}

export interface NoteKernelBarProps {
  className?: string;
}

export const NoteKernelBar: React.FC<NoteKernelBarProps> = ({ className = '' }) => {
  const runtime = useNoteRuntime();
  const reduced = useReducedMotion();
  if (!runtime) return null;

  const {
    duckdbStatus,
    duckdbDetail,
    pyodideStatus,
    pyodideDetail,
    tables,
    pythonVars,
    staleBlockIds,
    runningBlockIds,
    readerMode,
    setReaderMode,
    inspectorOpen,
    inspectorTrigger,
    resetting,
    setInspectorOpen,
    missingLocalDatasets,
    missingReferencedTables,
    hasComputeBlocks,
    runAllCells,
    runStaleCells,
    interruptPython,
    restartPython,
  } = runtime;

  const isRunning = runningBlockIds.size > 0;
  const pythonBusy = pyodideStatus === 'running' || pyodideStatus === 'installing' || pyodideStatus === 'booting';
  const staleCount = staleBlockIds.size;

  // Keep subtle when the note has no datasets, SQL/Python cells, or open inspector
  if (!hasComputeBlocks && tables.length === 0) {
    return (
      <div className={`notes-kernel-bar notes-kernel-empty ${className}`} data-testid="notes-kernel-bar">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setReaderMode(!readerMode)}
          aria-pressed={readerMode}
          className="px-2 text-xs text-base-content/75 hover:text-base-content"
          title="Collapse code editors and cell toolbars for clean reading"
        >
          <BookOpen className="h-3.5 w-3.5 mr-1.5" />
          {readerMode ? 'Editing' : 'Reader Mode'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          ref={inspectorTrigger}
          onClick={() => setInspectorOpen(!inspectorOpen)}
          aria-expanded={inspectorOpen}
          aria-controls="notes-kernel-inspector"
          className="px-2 text-xs text-base-content/75 hover:text-base-content"
          data-testid="kernel-inspector-btn"
          title="Open Data Catalog & Kernel Inspector"
        >
          <PanelRight className="h-3.5 w-3.5 mr-1.5" />
          Catalog
        </Button>
      </div>
    );
  }

  return (
    <div
      className={`notes-kernel-bar notes-kernel-active ${className}`}
      data-testid="notes-kernel-bar"
      role="region"
      aria-label="Local WASM compute runtime"
    >
      <div className="notes-kernel-statuses">
        {/* DuckDB status pill */}
        <div
          className="notes-kernel-status rounded-field"
          title={duckdbDetail || 'DuckDB-WASM (Sandbox Isolated)'}
          data-testid="kernel-duckdb-status"
        >
          <span className={statusDotClass(duckdbStatus)} />
          <Database className="h-3 w-3 text-primary" />
          <span>DuckDB</span>
          <span className="text-base-content/70">
            {duckdbStatus === 'booting'
              ? 'Loading…'
              : duckdbStatus === 'running'
                ? 'Running…'
                : duckdbStatus === 'error' ? 'Error' : <>{tables.length}<span className="notes-kernel-verbose"> {tables.length === 1 ? 'table' : 'tables'}</span></>}
          </span>
        </div>

        {/* Pyodide status pill */}
        <div
          className="notes-kernel-status rounded-field"
          title={pyodideDetail || 'Pyodide WASM (Sandbox Isolated)'}
          data-testid="kernel-pyodide-status"
        >
          <span className={`${statusDotClass(pyodideStatus)} shrink-0`} />
          <Cpu className="h-3 w-3 shrink-0 text-base-content/80" />
          <span>Python</span>
          <span className="notes-kernel-state text-base-content/70">
            {pyodideStatus === 'booting' && 'Loading…'}
            {pyodideStatus === 'installing' && 'Installing…'}
            {pyodideStatus === 'running' && 'Running…'}
            {pyodideStatus === 'ready' && <>{pythonVars.length}<span className="notes-kernel-verbose"> vars</span></>}
            {pyodideStatus === 'error' && 'Error'}
          </span>
        </div>

        {missingLocalDatasets.size > 0 && (
          <span
            className="badge badge-warning badge-soft badge-xs font-medium"
            data-testid="kernel-missing-datasets-badge"
          >
            {missingLocalDatasets.size} local file{missingLocalDatasets.size === 1 ? '' : 's'} needed
          </span>
        )}
        {missingReferencedTables.size > 0 && (() => {
          const firstMissing = Array.from(missingReferencedTables.keys())[0];
          return (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('memolab:notes_open_dataset_picker', {
                detail: { preferredTableName: firstMissing, autoRunAfterImport: true },
              }))}
              className="btn btn-warning btn-soft btn-xs h-6 min-h-6 px-2 text-[11px] font-medium"
              data-testid="kernel-missing-tables-badge"
              title={`Import dataset for missing table "${firstMissing}"`}
            >
              Import &ldquo;{firstMissing}&rdquo;{missingReferencedTables.size > 1 ? ` (+${missingReferencedTables.size - 1})` : ''}
            </button>
          );
        })()}
      </div>

      <div className="notes-kernel-actions">
        <AnimatePresence initial={false}>
        {staleCount > 0 && (
          <motion.div key="stale" className="notes-kernel-stale"
            initial={reduced ? false : { width: 0, opacity: 0 }} animate={{ width: 'auto', opacity: 1 }}
            exit={{ width: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: NOTE_MOTION_EASE }}>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void runStaleCells()}
            disabled={isRunning}
            data-testid="kernel-run-stale-btn"
            className="btn-warning btn-soft px-2.5 text-[11px]"
            title="Re-run cells impacted by upstream edits"
          >
            <RefreshCw className={`h-3 w-3 mr-1 ${isRunning ? 'animate-spin' : ''}`} />
            <span><span className="notes-kernel-verbose">Run </span>Stale ({staleCount})</span>
          </Button>
          </motion.div>
        )}
        </AnimatePresence>

        {pythonBusy && (pyodideStatus === 'running' || pyodideStatus === 'installing') && (
          <Button
            type="button"
            variant="cancel"
            size="xs"
            onClick={() => void interruptPython()}
            aria-label="Stop and reset Python"
            data-testid="kernel-interrupt-btn"
            className="px-2.5 text-[11px]"
            title="Stop and reset Python for this memo. Clears variables, queued runs, and the checkpoint."
          >
            <Square className="h-3 w-3 mr-1 fill-current" />
            <span className="notes-kernel-verbose">Stop &amp; reset Python</span>
          </Button>
        )}

        {pyodideStatus !== 'unloaded' && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => void restartPython()}
            disabled={resetting || pyodideStatus === 'booting'}
            data-testid="kernel-restart-python-btn"
            className="px-2 text-[11px] text-base-content/75 hover:text-base-content"
            aria-label="Restart Python"
            title="Restart Python for this memo. Clears variables, queued runs, and the checkpoint."
          >
            <RotateCcw className="h-3 w-3 mr-1" />
            <span className="notes-kernel-verbose">Restart</span>
          </Button>
        )}

        {hasComputeBlocks && (
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => void runAllCells()}
            disabled={isRunning}
            data-testid="kernel-run-all-btn"
            className="px-2.5 text-[11px]"
            title="Execute all SQL and Python cells in dependency order"
          >
            {isRunning ? (
              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
            ) : (
              <Play className="h-3 w-3 mr-1" />
            )}
            Run All
          </Button>
        )}

        <Button
          type="button"
          variant={readerMode ? 'secondary' : 'ghost'}
          size="xs"
          onClick={() => setReaderMode(!readerMode)}
          aria-pressed={readerMode}
          aria-label="Reader Mode"
          data-testid="kernel-reader-mode-btn"
          className="px-2 text-[11px]"
          title="Toggle Reader Mode (collapse code editors to highlight insights)"
        >
          <BookOpen className="h-3 w-3 mr-1" />
          <span className="notes-kernel-verbose">Reader</span>
        </Button>

        <Button
          type="button"
          variant={inspectorOpen ? 'secondary' : 'ghost'}
          size="xs"
          ref={inspectorTrigger}
          onClick={() => setInspectorOpen(!inspectorOpen)}
          aria-expanded={inspectorOpen}
          aria-controls="notes-kernel-inspector"
          aria-label="Inspector"
          data-testid="kernel-inspector-btn"
          className="px-2 text-[11px]"
          title="Inspect tables, Python variables, and dependency DAG"
        >
          <PanelRight className="h-3 w-3 mr-1" />
          <span className="notes-kernel-verbose">Inspector</span>
        </Button>
      </div>
    </div>
  );
};
