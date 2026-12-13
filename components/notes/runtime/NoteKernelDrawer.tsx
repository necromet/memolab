import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  FileSpreadsheet,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { NoteSegment } from './NoteComputeControls';
import { useNoteRuntime } from './NoteRuntimeProvider';
import type { TableCatalogEntry } from '../../../lib/notes/wasm/sandboxProtocol';

type InspectorTab = 'catalog' | 'variables' | 'flow';

export interface NoteKernelDrawerProps {
  onOpenDatasetPicker: () => void;
}

export const NoteKernelDrawer: React.FC<NoteKernelDrawerProps> = ({ onOpenDatasetPicker }) => {
  const runtime = useNoteRuntime();
  const [activeTab, setActiveTab] = useState<InspectorTab>('catalog');
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const trigger = runtime?.inspectorTrigger;
  const open = runtime?.inspectorOpen ?? false;
  useLayoutEffect(() => {
    if (open) closeButtonRef.current?.focus({ preventScroll: true });
    else if (wasOpen.current) trigger?.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, trigger]);

  const dagNodes = useMemo(() => {
    if (!runtime) return [];
    return Array.from(runtime.dag.nodes.values()).sort((a, b) => a.order - b.order);
  }, [runtime?.dag]);

  if (!runtime) return null;

  const {
    tables,
    noteId,
    sessions,
    endSession,
    capacityIssue,
    executionCount,
    recoverableAt,
    recoveryIssue,
    liveOnlyNames,
    missingNames,
    resetting,
    pythonVars,
    pyodideStatus,
    pyodideDetail,
    staleBlockIds,
    runningBlockIds,
    dag,
    setInspectorOpen,
    focusBlock,
    runAllCells,
    runStaleCells,
    interruptPython,
    restartPython,
  } = runtime;

  const toggleTable = (name: string) => {
    setExpandedTables((prev) => ({ ...prev, [name]: !(prev[name] ?? true) }));
  };

  const handleCopyName = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied "${text}"`);
    } catch {
      toast.info(text);
    }
  };

  const renderSourceBadge = (source: TableCatalogEntry['source']) => {
    const label = source === 'dataset' ? 'DATASET' : source === 'python' ? 'PYTHON' : 'SQL';
    return (
      <span className="badge badge-soft badge-xs font-semibold uppercase tracking-wide">
        {label}
      </span>
    );
  };

  return (
    <>
    <div className="notes-kernel-backdrop" data-open={open} aria-hidden="true" onClick={() => setInspectorOpen(false)} />
    <div className="notes-kernel-drawer-slot" data-open={open} inert={!open}>
    <aside
      id="notes-kernel-inspector"
      className="notes-kernel-drawer border-s border-base-300 bg-base-100 text-base-content flex flex-col overflow-hidden"
      aria-label="Compute Runtime Inspector"
      data-testid="notes-kernel-drawer"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          setInspectorOpen(false);
        }
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-base-300 bg-base-200/60">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs font-semibold text-base-content truncate">
            WASM Runtime Inspector
          </span>
        </div>
        <button
          type="button"
          ref={closeButtonRef}
          onClick={() => setInspectorOpen(false)}
          className="btn btn-ghost btn-square btn-xs text-base-content/70 hover:text-base-content"
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="notes-kernel-tabs">
        <NoteSegment<InspectorTab> value={activeTab} label="Inspector sections" tabs idPrefix="kernel-tab" onChange={setActiveTab} choices={[
          { value: 'catalog', label: 'Catalog', text: `Catalog (${tables.length})`, icon: <FileSpreadsheet size={13} />, testId: 'inspector-tab-catalog' },
          { value: 'variables', label: 'Variables', text: `Vars (${pythonVars.length})`, icon: <Cpu size={13} />, testId: 'inspector-tab-variables' },
          { value: 'flow', label: 'Flow', text: `Flow (${dagNodes.length})`, icon: <GitBranch size={13} />, testId: 'inspector-tab-flow' },
        ]} />
      </div>

      {/* Scrollable Body */}
      <div role="tabpanel" id="kernel-tab-panel" aria-labelledby={`kernel-tab-${activeTab}`} className="note-compute-scroll flex-1 min-w-0 overflow-y-auto p-3 space-y-3">
        {(capacityIssue || activeTab === 'variables') && sessions.length > 0 && (
          <section className="rounded-box border border-base-300 bg-base-200/40 p-2.5 space-y-2 text-xs" aria-label="Live compute sessions">
            {capacityIssue && <p role="status" className="text-warning">{capacityIssue}</p>}
            <h3 className="font-medium">Live sessions</h3>
            <p className="text-base-content/70">Ending a session clears live state; checkpoints can be recovered.</p>
            {sessions.map(session => (
              <div key={session.noteId} className="flex justify-between items-center gap-2">
                <span className="min-w-0 break-words">{session.title}{session.noteId === noteId ? ' (this memo)' : ''}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="shrink-0 px-2 text-[11px]"
                  disabled={session.busy}
                  aria-label={`End session for ${session.title}`}
                  onClick={() => void endSession(session.noteId)}
                >
                  End session
                </Button>
              </div>
            ))}
          </section>
        )}
        {activeTab === 'catalog' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-base-content/65 uppercase tracking-wider">
                DuckDB Tables
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={onOpenDatasetPicker}
                data-testid="inspector-import-dataset-btn"
                className="px-2 text-[11px]"
              >
                <Upload className="h-3 w-3 mr-1" />
                Import File
              </Button>
            </div>

            {tables.length === 0 ? (
              <div className="note-compute-empty notes-sql-empty rounded-box">
                <Database size={18} /><strong>No local tables yet</strong>
                <p>Drop a CSV, TSV, Parquet, JSON, or Excel file into the memo or click Import File.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {tables.map((tbl) => {
                  const expanded = expandedTables[tbl.name] ?? true;
                  return (
                    <div
                      key={tbl.name}
                      className="rounded-box border border-base-300 bg-base-200/40 overflow-hidden"
                      data-testid={`catalog-table-${tbl.name}`}
                    >
                      <div className="flex items-center justify-between px-2.5 py-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleTable(tbl.name)}
                          className="flex items-center gap-1.5 min-w-0 text-left flex-1 cursor-pointer"
                        >
                          {expanded ? (
                            <ChevronDown className="h-3.5 w-3.5 text-base-content/65 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-base-content/65 shrink-0" />
                          )}
                          <span className="font-mono text-xs font-semibold text-base-content truncate">
                            {tbl.name}
                          </span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {renderSourceBadge(tbl.source)}
                          {tbl.rowCount !== null && (
                            <span className="text-[10px] text-base-content/65 tabular-nums">
                              {tbl.rowCount.toLocaleString()}r
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCopyName(tbl.name)}
                            className="ui-icon-button btn btn-ghost btn-square btn-xs h-7 min-h-7 w-7 text-base-content/70 hover:text-base-content"
                            title={`Copy ${tbl.name}`}
                            aria-label={`Copy ${tbl.name}`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {expanded && tbl.columns.length > 0 && (
                        <div className="border-t border-base-300 bg-base-100 divide-y divide-base-300">
                          {tbl.columns.map((col) => (
                            <button
                              key={col.name}
                              type="button"
                              onClick={() => void handleCopyName(col.name)}
                              className="w-full flex items-center justify-between px-3 py-1 text-left text-[11px] hover:bg-base-200/70 cursor-pointer"
                              title={`Copy column "${col.name}"`}
                            >
                              <span className="font-mono text-base-content truncate pr-2">
                                {col.name}
                              </span>
                              <span className="text-[10px] font-mono text-base-content/65 shrink-0">
                                {col.duckType || col.type}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {activeTab === 'variables' && (
          <>
            <div className="rounded-box border border-base-300 bg-base-200/40 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-base-content">Pyodide Kernel</span>
                <span className="badge badge-soft badge-xs capitalize">{resetting ? 'Resetting…' : pyodideStatus}</span>
              </div>
              <p className="text-[11px] text-base-content/70 tabular-nums">
                {executionCount} {executionCount === 1 ? 'execution' : 'executions'}
              </p>
              <div className="space-y-1 text-[11px] text-base-content/70" data-testid="kernel-checkpoint-status">
                {recoverableAt !== null
                  ? <p>Last local checkpoint <time dateTime={new Date(recoverableAt).toISOString()}>{new Date(recoverableAt).toLocaleString()}</time></p>
                  : <p>No local checkpoint</p>}
                {recoveryIssue && <p role="status" className="text-base-content">{recoveryIssue}</p>}
                {missingNames.length > 0 && <p className="break-words">Rerun the cells that define <strong>{missingNames.join(', ')}</strong>.</p>}
                {liveOnlyNames.some(name => !missingNames.includes(name)) && <p className="break-words">Live only: {liveOnlyNames.filter(name => !missingNames.includes(name)).join(', ')}</p>}
              </div>
              {pyodideDetail && (
                <p className="text-[11px] text-base-content/70 break-words">{pyodideDetail}</p>
              )}
              <div className="flex items-center gap-1.5">
                {(pyodideStatus === 'running' || pyodideStatus === 'installing') && (
                  <Button
                    type="button"
                    size="xs"
                    variant="cancel"
                    onClick={() => void interruptPython()}
                    title="Clears variables, queued runs, and the checkpoint for this memo."
                    className="px-2 text-[11px] flex-1"
                  >
                    <Square className="h-3 w-3 mr-1" />
                    Stop &amp; reset
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={resetting || pyodideStatus === 'booting' || pyodideStatus === 'unloaded'}
                  title="Clears variables, queued runs, and the checkpoint for this memo."
                  onClick={() => void restartPython()}
                  className="px-2 text-[11px] flex-1"
                >
                  <RotateCcw className="h-3 w-3 mr-1" />
                  Restart Kernel
                </Button>
              </div>
            </div>

            {pythonVars.length === 0 ? (
              <div className="note-compute-empty notes-sql-empty rounded-box">
                <Cpu size={18} /><strong>No Python variables</strong><span>Run a Python cell to inspect globals, DataFrames, and arrays.</span>
              </div>
            ) : (
              <div className="space-y-1.5">
                {pythonVars.map((v) => (
                  <div
                    key={v.name}
                    className="rounded-box border border-base-300 bg-base-200/40 p-2 space-y-1"
                    data-testid={`python-var-${v.name}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-base-content truncate">
                        {v.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {v.shape && (
                          <span className="badge badge-outline badge-xs border-base-300 font-mono">
                            {v.shape}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-base-content/65">{v.type}</span>
                      </div>
                    </div>
                    <p className="font-mono text-[11px] text-base-content/70 truncate" title={v.preview}>
                      {v.preview}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === 'flow' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-base-content/65 uppercase tracking-wider">
                Reactive Cell Graph
              </span>
              <div className="flex items-center gap-1">
                {staleBlockIds.size > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void runStaleCells()}
                    className="btn-warning btn-soft px-2 text-[10px]"
                  >
                    <RefreshCw className="h-2.5 w-2.5 mr-1" />
                    Stale
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => void runAllCells()}
                  className="px-2 text-[10px]"
                >
                  <Play className="h-2.5 w-2.5 mr-1" />
                  All
                </Button>
              </div>
            </div>

            {dagNodes.length === 0 ? (
              <div className="note-compute-empty notes-sql-empty rounded-box">
                <GitBranch size={18} /><strong>No compute dependencies yet</strong><span>Add a dataset, SQL query, or Python cell to build an execution graph.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {dagNodes.map((node, index) => {
                  const isStale = staleBlockIds.has(node.blockId);
                  const isRunning = runningBlockIds.has(node.blockId);
                  const deps = dag.dependenciesByBlock.get(node.blockId) || [];
                  const dependents = dag.dependentsByBlock.get(node.blockId) || [];
                  const label = node.produces[0] || `${node.kind.toUpperCase()} #${index + 1}`;

                  return (
                    <button
                      key={node.blockId}
                      type="button"
                      onClick={() => focusBlock(node.blockId)}
                      className="w-full text-left rounded-box border border-base-300 bg-base-200/40 hover:border-primary/50 p-2.5 space-y-1.5 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="badge badge-outline badge-xs border-base-300 font-semibold uppercase">
                            {node.kind}
                          </span>
                          <span className="font-mono text-xs font-medium text-base-content truncate">
                            {label}
                          </span>
                        </div>
                        {isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 text-primary animate-spin shrink-0" />
                        ) : isStale ? (
                          <span className="badge badge-warning badge-soft badge-xs gap-0.5 shrink-0">
                            <AlertCircle className="h-3 w-3" />
                            Stale
                          </span>
                        ) : null}
                      </div>

                      {node.consumes.length > 0 && (
                        <div className="text-[11px] text-base-content/70 truncate">
                          Reads: <span className="font-mono">{node.consumes.join(', ')}</span>
                        </div>
                      )}
                      {node.params.length > 0 && (
                        <div className="text-[11px] text-base-content/70 truncate">
                          Params: <span className="font-mono">{node.params.map((p) => `$${p}`).join(', ')}</span>
                        </div>
                      )}
                      {(deps.length > 0 || dependents.length > 0) && (
                        <div className="text-[10px] text-base-content/70">
                          {deps.length} upstream · {dependents.length} downstream
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
    </div>
    </>
  );
};
