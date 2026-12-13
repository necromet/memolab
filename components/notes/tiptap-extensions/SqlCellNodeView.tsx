import { noteCellResultStatus, noteCellSourceVersion } from '@memolab/ui/note-document-data';
import { downloadResultAsCsv, downloadResultAsJson, NoteBigValue, NoteDataTable, type NoteColumnFormatConfig, type NoteKpiConfig } from '@memolab/ui/note-bi';
import { normalizeQueryName, useNoteBiContext } from '@memolab/ui/note-bi-context';
import { NOTE_FORMAT_PRESETS } from '@memolab/ui/note-format';
import type { NoteChartDisplayConfig } from '@memolab/ui/note-chart';
import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Portal as TooltipPortal } from '@radix-ui/react-tooltip';
import {
  Play,
  Database,
  BarChart3,
  Table as TableIcon,
  Eye,
  EyeOff,
  Trash2,
  AlertCircle,
  ChevronDown,
  RefreshCw,
  AlertTriangle,
  Gauge,
  SlidersHorizontal,
  Link2,
  Tag,
  Filter,
  Upload,
  Layers,
  MoreHorizontal,
  Download,
  ArrowRightLeft,
} from 'lucide-react';
import { MathCurveLoader } from '@/components/ui/math-curve-loader';
import { Button } from '@/components/ui/button';
import { CardSettingsPanel } from '@/components/ui/card-settings-panel';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';
import { TechnologyIcon } from '@memolab/ui/identity-icons';

import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { NoteCopyButton } from '@memolab/ui/note-controls';
import { DatabaseChartVisualizer, type ChartType } from '@/components/database/DatabaseChartVisualizer';
import { useNoteRuntime } from '../runtime/NoteRuntimeProvider';
import { useNoteBlockVisibility } from '../runtime/useNoteBlockVisibility';
import { NoteCellCodeEditor } from '../runtime/NoteCellCodeEditor';
import { NOTE_MOTION_EASE, NoteComputeProgress, NoteOptionPicker, NoteSegment, useNoteChartTheme } from '../runtime/NoteComputeControls';
import { focusNextComputeCell, pendingChartRuns } from '../runtime/cellHelpers';
import { parseMissingDuckDbTableError } from '../../../lib/notes/wasm/duckDbDiagnostics';
import '../SqlCell.css';

function CellTooltip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipPortal><TooltipContent className="notes-db-tooltip" sideOffset={6}>{label}</TooltipContent></TooltipPortal>
    </Tooltip>
  );
}

export const SqlCellNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode, editor, getPos, extension }) => {
  const { namedQueries, applyFiltersToRows } = useNoteBiContext();
  const runtime = useNoteRuntime();

  const blockId = String(node.attrs.blockId || '');
  const rawSourceKind = (node.attrs.sourceKind as string) || 'local-duckdb';
  const sourceKind = rawSourceKind as 'local-duckdb' | 'connection' | 'data-project-view' | 'data-project' | 'note-query';
  const isLocalDuckDb = sourceKind === 'local-duckdb';
  const isManagedView = sourceKind === 'data-project-view';
  const isDataProject = sourceKind === 'data-project';
  const isNoteQuery = sourceKind === 'note-query';
  const isLegacyRemote = isManagedView || isDataProject || sourceKind === 'connection';
  const layoutWidth = (node.attrs.layoutWidth as 'full' | '1/2' | '1/3') || 'full';
  const hideOnPublish = Boolean(node.attrs.hideOnPublish);
  const autoRun = Boolean(node.attrs.autoRun);
  const biWidthAttr = layoutWidth === '1/2' ? 'half' : layoutWidth === '1/3' ? 'third' : undefined;
  const queryName = String(node.attrs.queryName || '');
  const sourceQueryName = String(node.attrs.sourceQueryName || '');
  const projectName = (node.attrs.projectName as string) || '';
  const viewName = (node.attrs.viewName as string) || '';
  const viewRevision = typeof node.attrs.viewRevision === 'number' ? node.attrs.viewRevision : null;
  const refreshedAt = (node.attrs.refreshedAt as string) || '';
  const refreshError = (node.attrs.refreshError as string) || '';
  const noteId = String((extension as any)?.options?.noteId || '') ||
    (typeof window !== 'undefined' ? decodeURIComponent(window.location.pathname.match(/\/notes\/([^/?#]+)/)?.[1] || '') : '');

  const sql = (node.attrs.sql as string) || '';
  const connectionName = (node.attrs.connectionName as string) || '';
  const storedChartType = node.attrs.chartType as ChartType | 'table' | undefined;
  const chartType = storedChartType && storedChartType !== 'table' ? storedChartType : 'bar';
  const xAxis = (node.attrs.xAxis as string) || '';
  const yAxes = (node.attrs.yAxes as string[]) || [];
  const chartTitle = (node.attrs.chartTitle as string) || '';
  const chartConfig = (node.attrs.chartConfig as NoteChartDisplayConfig | null) || null;
  const kpiConfig = (node.attrs.kpiConfig as NoteKpiConfig | null) || null;
  const columnFormats = (node.attrs.columnFormats as Record<string, NoteColumnFormatConfig> | null) || null;
  const showSearch = node.attrs.showSearch !== false;
  const filterColumns = Array.isArray(node.attrs.filterColumns) ? (node.attrs.filterColumns as string[]) : [];

  const ownColumns = (node.attrs.columns as string[]) || [];
  const ownRows = (node.attrs.rows as any[][]) || [];
  const ownRowCount = (node.attrs.rowCount as number) || 0;
  const ownExecutionTime = node.attrs.executionTime as number | null;
  const isSqlCollapsed = Boolean(node.attrs.isSqlCollapsed);
  const effectiveSqlCollapsed = isSqlCollapsed || Boolean(runtime?.readerMode);
  const viewMode = (node.attrs.viewMode as 'chart' | 'table' | 'kpi') || 'table';
  const observeChart = runtime?.observeChart;
  const [chartElement, chartVisible] = useNoteBlockVisibility(
    Boolean(observeChart && blockId && (isLocalDuckDb || isNoteQuery) && viewMode !== 'table'),
  );
  useEffect(() => {
    if (chartVisible) return observeChart?.(blockId);
  }, [observeChart, chartVisible, blockId]);
  const preparation = runtime?.chartPreparation(blockId);
  const reducedMotion = useReducedMotion();
  const transition = { duration: reducedMotion ? 0 : 0.18, ease: NOTE_MOTION_EASE };

  // Resolve live data from parent named query when sourceKind === 'note-query'
  const linkedSource = isNoteQuery && sourceQueryName ? namedQueries.get(sourceQueryName) : undefined;
  const effectiveColumns = isNoteQuery ? (linkedSource?.columns || ownColumns) : ownColumns;
  const effectiveRows = isNoteQuery ? (linkedSource?.rows || ownRows) : ownRows;
  const effectiveRowCount = isNoteQuery ? (linkedSource?.rowCount ?? effectiveRows.length) : ownRowCount;
  const effectiveExecutionTime = isNoteQuery ? (linkedSource?.executionTime ?? null) : ownExecutionTime;
  const effectiveRefreshedAt = isNoteQuery ? (linkedSource?.refreshedAt || '') : refreshedAt;
  const effectiveViewRevision = isNoteQuery ? (linkedSource?.viewRevision ?? null) : viewRevision;
  const effectiveQueryName = isNoteQuery ? sourceQueryName : queryName;

  const { rows: filteredRows, activeFilterCount, totalRows } = useMemo(
    () => applyFiltersToRows(effectiveColumns, effectiveRows, { queryName: effectiveQueryName, filterColumns }),
    [applyFiltersToRows, effectiveColumns, effectiveRows, effectiveQueryName, filterColumns],
  );

  const [schemaOpen, setSchemaOpen] = useState(ownColumns.length === 0);
  const [splitLayout, setSplitLayout] = useState(false);
  const [deletePopoverOpen, setDeletePopoverOpen] = useState(false);
  const [queryNameEditorOpen, setQueryNameEditorOpen] = useState(false);
  const [queryNameDraft, setQueryNameDraft] = useState(queryName);
  const [queryNameError, setQueryNameError] = useState<string | null>(null);
  const [resultSettings, setResultSettings] = useState<'kpi' | 'table' | null>(null);
  const [selectedFormatCol, setSelectedFormatCol] = useState<string>('');
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const theme = useNoteChartTheme();
  const runningRef = useRef(false);
  const moreOptions = useRef<HTMLButtonElement>(null);
  const queryNameTrigger = useRef<HTMLButtonElement>(null);
  const queryNameInput = useRef<HTMLInputElement>(null);
  const queryNameSettingsId = useId();
  const resultSettingsId = useId();
  const cancelRemoval = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (deletePopoverOpen) cancelRemoval.current?.focus({ preventScroll: true });
  }, [deletePopoverOpen]);
  const closeRemoval = () => {
    setDeletePopoverOpen(false);
    moreOptions.current?.focus({ preventScroll: true });
  };

  const isStale = Boolean(blockId && runtime?.staleBlockIds.has(blockId));
  const paused = Boolean(runtime?.paused);
  const isRuntimeRunning = Boolean(blockId && runtime?.runningBlockIds.has(blockId));
  const sqlDelivery = blockId ? runtime?.sqlDeliveries.get(blockId) : undefined;
  const acknowledgeSql = runtime?.acknowledgeSql;
  const busy = isRunning || isRuntimeRunning;

  useEffect(() => {
    setQueryNameDraft(queryName);
  }, [queryName]);

  useEffect(() => {
    if (effectiveColumns.length > 0 && (!selectedFormatCol || !effectiveColumns.includes(selectedFormatCol))) {
      setSelectedFormatCol(effectiveColumns[0]);
    }
  }, [effectiveColumns, selectedFormatCol]);

  const convertToLocalDuckDb = useCallback(() => {
    setError(null);
    updateAttributes({
      sourceKind: 'local-duckdb',
      connectionId: 'local-duckdb',
      connectionName: 'DuckDB (Local WASM)',
      projectId: '',
      projectName: '',
      viewId: '',
      viewName: '',
      viewRevision: null,
      refreshError: null,
    });
    toast.success('Converted SQL block to local DuckDB-WASM');
  }, [updateAttributes]);

  const insertSqlSnippet = (snippet: string, replaceAll = false) => {
    const nextSql = replaceAll || !sql.trim() ? snippet : `${sql.trimEnd()} ${snippet}`;
    updateAttributes({ sql: nextSql });
    if (blockId) runtime?.markBlockEdited(blockId);
  };

  const runQuery = useCallback(async () => {
    if (runningRef.current || isRuntimeRunning) return;
    if (!sql.trim()) { toast.error('SQL query cannot be empty'); return; }
    if (!isLocalDuckDb) {
      toast.info('Convert this snapshot block to Local DuckDB to execute SQL queries.');
      return;
    }
    if (!runtime) {
      toast.error('DuckDB runtime is still initializing');
      return;
    }
    const source = noteCellSourceVersion('sqlCell', { sourceKind: 'local-duckdb', sql });
    runningRef.current = true;
    setIsRunning(true);
    setError(null);
    setAnnouncement('');
    try {
      const params = runtime.getFilterParams();
      await runtime.runSqlCell(blockId, sql.trim(), {
        registerAs: queryName || undefined,
        maxRows: 1000,
        params,
        source,
      });
    } catch (err: any) {
      if (editor.isDestroyed) return;
      const pos = getPos();
      const cell = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : undefined;
      if (
        cell?.type.name === 'sqlCell' &&
        cell.attrs.blockId === node.attrs.blockId &&
        noteCellSourceVersion('sqlCell', cell.attrs) === source &&
        !runtime.sqlDeliveries.has(blockId)
      ) {
        const message = err?.message || 'Execution failed';
        updateAttributes({ run: { source, diagnostic: String(message).slice(0, 2000) }, columns: [], rows: [], rowCount: 0, executionTime: null });
        setError(String(message));
      }
    } finally {
      runningRef.current = false;
      setIsRunning(false);
    }
  }, [sql, isLocalDuckDb, isRuntimeRunning, runtime, blockId, queryName, editor, getPos, node.attrs.blockId, updateAttributes]);

  useEffect(() => {
    if (!sqlDelivery || !acknowledgeSql || editor.isDestroyed || paused) return;
    const pos = getPos();
    const cell = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : undefined;
    if (cell?.type.name !== 'sqlCell' || cell.attrs.blockId !== blockId) return;
    if (!acknowledgeSql(blockId, sqlDelivery.id)) return;
    if (noteCellSourceVersion('sqlCell', cell.attrs) !== sqlDelivery.source) return;
    const res = sqlDelivery.result;
    if (!res) {
      const message = sqlDelivery.error || 'Execution failed';
      updateAttributes({ run: { source: sqlDelivery.source, diagnostic: String(message).slice(0, 2000) }, columns: [], rows: [], rowCount: 0, executionTime: null });
      setError(String(message));
      return;
    }
    updateAttributes({
      sourceKind: 'local-duckdb',
      connectionId: 'local-duckdb',
      connectionName: 'DuckDB (Local WASM)',
      refreshedAt: new Date().toISOString(),
      refreshError: null,
      run: { source: sqlDelivery.source, truncated: Boolean(res.truncated) },
      columns: res.columns,
      rows: res.rows,
      rowCount: res.totalRows ?? res.rowCount,
      executionTime: res.executionTime,
      resultSchema: res.columnTypes,
    });
    setError(null);
    setAnnouncement(`DuckDB query complete in ${res.executionTime} milliseconds.`);
  }, [acknowledgeSql, blockId, editor, getPos, paused, sqlDelivery, updateAttributes]);

  const runQueryRef = useRef(runQuery);
  runQueryRef.current = runQuery;

  const registerCellRunner = runtime?.registerCellRunner;
  // Register with NoteRuntimeProvider so "Run All" / "Run Stale" runs and saves this cell
  useEffect(() => {
    if (!registerCellRunner || !blockId || !isLocalDuckDb) return;
    return registerCellRunner(blockId, async () => {
      if (sql.trim()) {
        await runQueryRef.current();
      }
    });
  }, [registerCellRunner, blockId, isLocalDuckDb, sql]);

  useEffect(() => {
    if (runtime && !paused && isLocalDuckDb && blockId && pendingChartRuns.get(editor)?.delete(blockId)) {
      void runQueryRef.current();
    }
  }, [runtime, paused, isLocalDuckDb, blockId, editor]);

  // Auto re-run queries referencing $param page filters when filter state changes
  const referencedParams = useMemo(() => {
    if (!isLocalDuckDb || !runtime || !blockId) return [] as string[];
    return runtime.dag.nodes.get(blockId)?.params || [];
  }, [isLocalDuckDb, runtime, runtime?.dag, blockId]);

  const paramSignature = useMemo(() => {
    if (!runtime || referencedParams.length === 0) return '';
    const all = runtime.getFilterParams();
    return JSON.stringify(referencedParams.map((k) => [k, all[k] ?? null]));
  }, [runtime, referencedParams]);

  const prevParamSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (paused || !paramSignature || ownColumns.length === 0 || !sql.trim()) {
      prevParamSigRef.current = paramSignature;
      return;
    }
    if (prevParamSigRef.current !== null && prevParamSigRef.current !== paramSignature) {
      const timer = window.setTimeout(() => {
        void runQueryRef.current();
      }, 120);
      prevParamSigRef.current = paramSignature;
      return () => window.clearTimeout(timer);
    }
    prevParamSigRef.current = paramSignature;
  }, [paused, paramSignature, ownColumns.length, sql]);

  // Register named local DuckDB tables on queryName change / mount
  const catalogTables = runtime?.tables || [];

  const openQueryNameEditor = (trigger: HTMLButtonElement | null) => {
    queryNameTrigger.current = trigger;
    setQueryNameDraft(queryName);
    setQueryNameError(null);
    setQueryNameEditorOpen(true);
  };

  const handleSaveQueryName = () => {
    const raw = queryNameDraft.trim();
    if (!raw) {
      updateAttributes({ queryName: null });
      setQueryNameError(null);
      setQueryNameEditorOpen(false);
      return;
    }
    const normalized = normalizeQueryName(raw);
    if (!normalized) {
      setQueryNameError('Use letters, numbers, underscores, or hyphens (start with a letter or _).');
      return;
    }
    const existing = namedQueries.get(normalized);
    if (existing && existing.blockId && existing.blockId !== node.attrs.blockId) {
      setQueryNameError(`Query name "${normalized}" is already used by another block in this memo.`);
      return;
    }
    updateAttributes({ queryName: normalized });
    setQueryNameError(null);
    setQueryNameEditorOpen(false);
    toast.success(`Named query "${normalized}"`);
  };

  const insertLinkedBlockAfter = (kind: 'chart' | 'kpi' | 'table' | 'filter') => {
    if (editor.isDestroyed) return;
    let effectiveTargetName = queryName;
    if (!effectiveTargetName) {
      const seed = viewName || projectName || catalogTables[0]?.name || 'query_1';
      const base = normalizeQueryName(seed.toLowerCase().replace(/[^a-z0-9]+/g, '_')) || 'query_1';
      let candidate = base;
      let idx = 2;
      while (namedQueries.has(candidate)) {
        candidate = `${base}_${idx++}`;
      }
      effectiveTargetName = candidate;
      updateAttributes({ queryName: effectiveTargetName });
    }
    const pos = getPos();
    const insertPos = typeof pos === 'number' ? pos + node.nodeSize : editor.state.doc.content.size;
    if (kind === 'filter') {
      const firstCol = effectiveColumns[0] || '';
      editor
        .chain()
        .focus()
        .insertContentAt(insertPos, {
          type: 'noteFilter',
          attrs: {
            filterName: firstCol ? firstCol.replace(/[^a-zA-Z0-9_-]/g, '_') : 'filter_1',
            label: firstCol || 'Filter',
            controlType: 'dropdown',
            sourceQueryName: effectiveTargetName,
            column: firstCol,
            multiSelect: false,
            urlSync: true,
          },
        })
        .run();
      return;
    }
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, {
        type: 'sqlCell',
        attrs: {
          sourceKind: 'note-query',
          sourceQueryName: effectiveTargetName,
          sql: '',
          connectionId: '',
          connectionName: '',
          viewMode: kind,
          chartTitle: kind === 'chart' ? `${effectiveTargetName} chart` : '',
          ...(kind === 'kpi' ? {
            kpiConfig: {
              title: viewName || effectiveTargetName,
              valueAggregation: effectiveRows.length > 1 ? 'last' : 'first',
              valueFormat: 'num0',
            },
          } : {}),
        },
      })
      .run();
  };

  const updateKpiConfig = (patch: Partial<NoteKpiConfig>) => {
    updateAttributes({ kpiConfig: { ...(kpiConfig || {}), ...patch } });
  };

  const updateColumnFormat = (col: string, patch: Partial<NoteColumnFormatConfig>) => {
    const nextMap = { ...(columnFormats || {}) };
    const merged: NoteColumnFormatConfig = { ...(nextMap[col] || {}), ...patch };
    for (const [k, v] of Object.entries(merged)) {
      if (v === '' || v === undefined || v === false) delete (merged as any)[k];
    }
    if (Object.keys(merged).length === 0) {
      delete nextMap[col];
    } else {
      nextMap[col] = merged;
    }
    updateAttributes({ columnFormats: Object.keys(nextMap).length > 0 ? nextMap : null });
  };

  const availableNamedQueries = useMemo(() => Array.from(namedQueries.keys()), [namedQueries]);
  const legacySourceLabel = isManagedView
    ? [projectName || 'Data Project', viewName || 'Saved View'].filter(Boolean).join(' · ')
    : isDataProject
      ? projectName || 'Legacy Data Project'
      : connectionName || 'Legacy PostgreSQL';
  const hasResults = effectiveColumns.length > 0;
  const formatMode = hasResults && (viewMode === 'kpi' || viewMode === 'table') ? viewMode : null;
  const configPanelOpen = formatMode !== null && resultSettings === formatMode;
  const resultStatus = isNoteQuery
    ? (linkedSource ? `Linked to ${sourceQueryName}${effectiveViewRevision != null ? ` (rev ${effectiveViewRevision})` : ''}` : 'Source query missing')
    : isLegacyRemote && !node.attrs.run
      ? 'Captured snapshot'
      : noteCellResultStatus('sqlCell', node.attrs);
  const noteQueryAlert = isNoteQuery && (!sourceQueryName || !linkedSource)
    ? (sourceQueryName
      ? `Named query "${sourceQueryName}" was not found in this memo. Select an existing query or restore the source block.`
      : 'Select a named query in this memo to power this visualization.')
    : null;
  const diagnostic = isNoteQuery
    ? noteQueryAlert
    : isLegacyRemote
      ? (refreshError || error || null)
      : resultStatus === 'Run failed' ? node.attrs.run?.diagnostic : error && !node.attrs.run ? error : null;
  const missingTableDiag = useMemo(() => {
    if (!isLocalDuckDb) return null;
    return parseMissingDuckDbTableError(diagnostic, catalogTables);
  }, [isLocalDuckDb, diagnostic, catalogTables]);
  const proactiveMissingTable = useMemo(() => {
    if (!isLocalDuckDb || !runtime || missingTableDiag) return null;
    for (const [tableName, blockIds] of runtime.missingReferencedTables) {
      if (blockId && blockIds.includes(blockId)) return tableName;
    }
    return null;
  }, [isLocalDuckDb, runtime, missingTableDiag, blockId]);
  const activeMissingTable = missingTableDiag?.tableName || proactiveMissingTable;
  const matchingArtifact = useMemo(() => {
    if (!activeMissingTable || !runtime) return null;
    const targetLower = activeMissingTable.toLowerCase();
    return runtime.attachableDatasetArtifacts.find(
      (a) => a.tableName.toLowerCase() === targetLower,
    ) || runtime.attachableDatasetArtifacts[0] || null;
  }, [activeMissingTable, runtime]);
  const renamableDatasetTable = useMemo(() => {
    if (!activeMissingTable) return null;
    const datasetNames = catalogTables.filter((t) => t.source === 'dataset');
    if (missingTableDiag?.suggestedTables.length) {
      const top = missingTableDiag.suggestedTables.find((name) => datasetNames.some((d) => d.name === name));
      if (top) return top;
    }
    return datasetNames.length === 1 ? datasetNames[0].name : null;
  }, [activeMissingTable, catalogTables, missingTableDiag]);
  const [resolvingMissingTable, setResolvingMissingTable] = useState(false);
  const isWarningOnly = false;
  const formatColumns = effectiveColumns.map(col => ({ value: col, label: col }));
  const activeColFmt = (selectedFormatCol && columnFormats?.[selectedFormatCol]) || {};
  const useSplitLayout = splitLayout && !effectiveSqlCollapsed && !isManagedView && !isNoteQuery;

  const hasChart = hasResults && filteredRows.length > 0 && viewMode === 'chart';
  const showLinkedChartFooter = isNoteQuery && viewMode === 'chart';
  const chartFallbackTitle = viewName || effectiveQueryName || 'Chart';
  const resultMeta = (hasResults || useSplitLayout) && (
    <div className="notes-sql-pane-heading notes-sql-result-heading flex items-center justify-between gap-2 text-[11px]">
      <span className="note-bi-tabular min-w-0 truncate" title={resultStatus}>
        {activeFilterCount > 0
          ? `${filteredRows.length} of ${totalRows} rows (filtered)`
          : `${effectiveRowCount} ${effectiveRowCount === 1 ? 'row' : 'rows'}`}
        {(busy || !isNoteQuery || !linkedSource) ? ` · ${busy ? 'Running' : resultStatus}` : ''}
      </span>
      <div className="flex items-center gap-2 shrink-0 note-bi-tabular">
        {effectiveRefreshedAt && (
          <time
            className="notes-sql-result-time"
            dateTime={effectiveRefreshedAt}
            title={`Updated ${new Date(effectiveRefreshedAt).toLocaleString()}`}
          >
            {String(effectiveRefreshedAt).slice(0, 10)}
          </time>
        )}
        {effectiveExecutionTime !== null && <span>{effectiveExecutionTime} ms</span>}
      </div>
    </div>
  );
  const toolbar = (
    <div key="sql-toolbar" className="note-compute-header notes-sql-toolbar flex items-center justify-between gap-1.5 text-xs"
      data-chart-footer={showLinkedChartFooter ? '' : undefined}>
      <div className={`flex items-center gap-1.5 min-w-0 ${isNoteQuery ? 'flex-1 flex-nowrap' : 'flex-[1_1_10rem] flex-wrap'}`}>
        {isNoteQuery ? (
          <>
            {!showLinkedChartFooter && <span className="notes-sql-badge shrink-0"><Link2 size={12} />Linked</span>}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Linked memo query source" title={sourceQueryName || 'Select query…'} className="notes-db-action notes-db-picker min-w-0 max-w-48 rounded-md text-xs font-medium">
                  {showLinkedChartFooter && <Link2 size={13} className="shrink-0" aria-hidden="true" />}
                  <span className="truncate font-mono">{sourceQueryName || 'Select query…'}</span>
                  <ChevronDown data-dropdown-chevron size={12} className="shrink-0" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={6} className="notes-db-popup w-60 rounded-xl p-1.5">
                <DropdownMenuLabel className="text-ui-meta text-base-content/65">Named memo queries</DropdownMenuLabel>
                {availableNamedQueries.length === 0 ? (
                  <div className="px-2 py-1.5 text-xs text-base-content/70">Name a SQL cell first.</div>
                ) : (
                  <DropdownMenuRadioGroup value={sourceQueryName} onValueChange={(nextName) => updateAttributes({ sourceQueryName: nextName })}>
                    {availableNamedQueries.map((name) => (
                      <DropdownMenuRadioItem key={name} value={name} className="notes-db-menu-item rounded-field font-mono">
                        {name}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : isLegacyRemote ? (
          <>
            <span className="notes-sql-badge shrink-0 rounded-field font-mono text-[11px] font-medium"><Database size={12} />Snapshot</span>
            <span className="truncate text-xs font-medium text-base-content/85" title={legacySourceLabel}>
              {legacySourceLabel}
            </span>
          </>
        ) : (
          <>
            <span className="notes-sql-badge shrink-0 rounded-field font-mono text-[11px] font-medium"><Database size={12} />DuckDB</span>
            <span className="truncate text-[11px] text-base-content/65 hidden sm:inline">
              {catalogTables.length > 0 ? `${catalogTables.length} local ${catalogTables.length === 1 ? 'table' : 'tables'}` : 'In-browser SQL'}
            </span>
          </>
        )}

        {!isNoteQuery && isStale && (
          <span
            className="badge badge-warning badge-soft badge-xs shrink-0"
            title="Upstream dataset or query changed since last run"
          >
            Stale
          </span>
        )}

        {/* Compact active status pills */}
        {!isNoteQuery && queryName && (
          <CellTooltip label={`Shared query ID: ${queryName} (click to rename)`}>
            <button
              type="button"
              aria-label={`Edit query name ${queryName}`}
              aria-haspopup="dialog"
              aria-expanded={queryNameEditorOpen}
              aria-controls={queryNameEditorOpen ? queryNameSettingsId : undefined}
              onClick={event => {
                if (queryNameEditorOpen) setQueryNameEditorOpen(false);
                else openQueryNameEditor(event.currentTarget);
              }}
              className="notes-db-action hidden sm:inline-flex min-w-0 max-w-32 rounded-field font-mono text-[11px] text-primary bg-primary/10"
            >
              <Tag size={11} className="shrink-0" />
              <span className="truncate">{queryName}</span>
            </button>
          </CellTooltip>
        )}
        {!isNoteQuery && hideOnPublish && (
          <CellTooltip label="Datamart · hidden on published portfolio page (still feeds linked views)">
            <span className="hidden md:inline-flex shrink-0 items-center gap-1 h-[26px] rounded-field px-2 text-[11px] font-medium border border-base-300 bg-base-100 text-base-content/70">
              <Layers size={11} /> Hidden
            </span>
          </CellTooltip>
        )}
      </div>

      <div className="notes-sql-toolbar-primary flex items-center gap-1 shrink-0">
        {!isNoteQuery && (
          isLegacyRemote ? (
            <CellTooltip label="Switch this legacy snapshot cell to run locally with DuckDB-WASM">
              <Button size="sm" variant="outline" onClick={convertToLocalDuckDb} className="notes-db-action h-[26px] rounded-md gap-1 px-2 text-[11px] border-[var(--border-200)]">
                <ArrowRightLeft size={12} />
                <span>Use DuckDB</span>
              </Button>
            </CellTooltip>
          ) : (
            <CellTooltip label="Run query · Ctrl/⌘ + Enter">
              <Button size="sm" onClick={() => void runQuery()} aria-disabled={busy} className="notes-db-primary h-[26px] rounded-md gap-1 px-2 text-[11px]">
                {busy ? <MathCurveLoader size={12} color="currentColor" /> : <Play size={12} className="translate-x-[0.5px]" />}
                <span>Run</span>
              </Button>
            </CellTooltip>
          )
        )}

        {!isNoteQuery && <span aria-hidden="true" className="notes-sql-divider" />}

        <NoteSegment value={viewMode} label="SQL results view" onChange={value => updateAttributes({
          viewMode: value,
          ...(value === 'chart' && storedChartType === 'table' && { chartType }),
        })} choices={[
          { value: 'table', label: 'Data Table View', icon: <TableIcon size={13} /> },
          { value: 'chart', label: 'Chart View', icon: <BarChart3 size={13} /> },
          { value: 'kpi', label: 'KPI View', icon: <Gauge size={13} /> },
        ]} />

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              ref={moreOptions}
              aria-label="More SQL cell options"
              title="More options"
              disabled={busy}
              className="notes-db-action notes-db-icon rounded-md"
            >
              <MoreHorizontal size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="notes-db-popup w-60 max-w-[calc(100vw-24px)] rounded-xl p-1.5"
            onCloseAutoFocus={event => {
              if (queryNameEditorOpen || configPanelOpen) event.preventDefault();
            }}
          >
            {!isNoteQuery && (
              <>
                <DropdownMenuLabel className="text-ui-meta text-base-content/65">Query and data</DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={() => openQueryNameEditor(moreOptions.current)}
                  className="notes-db-menu-item rounded-field"
                >
                  <Tag size={14} />
                  <span className="truncate">{queryName ? `Rename query (${queryName})…` : 'Name query…'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => window.dispatchEvent(new CustomEvent('memolab:notes_open_dataset_picker', { detail: { blockId } }))}
                  className="notes-db-menu-item rounded-field"
                >
                  <Upload size={14} /> Import CSV / Parquet dataset…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {(queryName || hasResults) && (
                  <>
                    <DropdownMenuLabel className="text-ui-meta text-base-content/65">Add to memo</DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => insertLinkedBlockAfter('chart')} className="notes-db-menu-item rounded-field">
                      <BarChart3 size={14} /> Add Linked Chart
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => insertLinkedBlockAfter('kpi')} className="notes-db-menu-item rounded-field">
                      <Gauge size={14} /> Add Linked KPI Card
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => insertLinkedBlockAfter('table')} className="notes-db-menu-item rounded-field">
                      <TableIcon size={14} /> Add Linked Data Table
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => insertLinkedBlockAfter('filter')} className="notes-db-menu-item rounded-field">
                      <Filter size={14} /> Add Page Filter
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
              </>
            )}

            {hasResults && (
              <>
                <DropdownMenuLabel className="text-ui-meta text-base-content/65">Export results</DropdownMenuLabel>
                <DropdownMenuItem
                  onSelect={() => downloadResultAsCsv(effectiveQueryName || 'duckdb_query', effectiveColumns, filteredRows)}
                  className="notes-db-menu-item rounded-field"
                >
                  <Download size={14} /> Export CSV
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => downloadResultAsJson(effectiveQueryName || 'duckdb_query', effectiveColumns, filteredRows)}
                  className="notes-db-menu-item rounded-field"
                >
                  <Download size={14} /> Export JSON
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}

            <DropdownMenuLabel className="text-ui-meta text-base-content/65">Block width</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={layoutWidth}
              onValueChange={(val) => updateAttributes({ layoutWidth: val as 'full' | '1/2' | '1/3' })}
            >
              <DropdownMenuRadioItem value="full" className="notes-db-menu-item rounded-lg">Full width</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="1/2" className="notes-db-menu-item rounded-lg">Half (1/2)</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="1/3" className="notes-db-menu-item rounded-lg">Third (1/3)</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>

            {(!isNoteQuery || formatMode) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-ui-meta text-base-content/65">Cell options</DropdownMenuLabel>
              </>
            )}

            {!isNoteQuery && (
              <>
                <DropdownMenuCheckboxItem
                  checked={hideOnPublish}
                  onCheckedChange={(checked) => updateAttributes({ hideOnPublish: Boolean(checked) })}
                  className="notes-db-menu-item rounded-lg"
                >
                  Hide on publish (Datamart)
                </DropdownMenuCheckboxItem>
                {isLocalDuckDb && (
                  <DropdownMenuCheckboxItem
                    checked={autoRun}
                    onCheckedChange={(checked) => updateAttributes({ autoRun: Boolean(checked) })}
                    className="notes-db-menu-item rounded-lg"
                  >
                    Auto-run on Run Stale
                  </DropdownMenuCheckboxItem>
                )}
              </>
            )}

            {formatMode && (
              <DropdownMenuItem
                onSelect={() => setResultSettings(current => current === formatMode ? null : formatMode)}
                className="notes-db-menu-item rounded-lg"
              >
                <SlidersHorizontal size={14} />
                {configPanelOpen
                  ? (viewMode === 'kpi' ? 'Close KPI settings' : 'Close column formatting')
                  : (viewMode === 'kpi' ? 'Configure KPI card' : 'Format table columns')}
              </DropdownMenuItem>
            )}

            {!isManagedView && !isNoteQuery && (
              <>
                <DropdownMenuItem
                  onSelect={() => updateAttributes({ isSqlCollapsed: !isSqlCollapsed })}
                  className="notes-db-menu-item rounded-lg"
                >
                  {isSqlCollapsed ? <Eye size={14} /> : <EyeOff size={14} />}
                  {isSqlCollapsed ? 'Show SQL query' : 'Hide SQL query'}
                </DropdownMenuItem>
                {!effectiveSqlCollapsed && (
                  <DropdownMenuCheckboxItem
                    checked={splitLayout}
                    onCheckedChange={(checked) => setSplitLayout(Boolean(checked))}
                    className="notes-db-menu-item rounded-lg"
                  >
                    Split Code | Result
                  </DropdownMenuCheckboxItem>
                )}
              </>
            )}

            <DropdownMenuSeparator />

            <DropdownMenuItem
              onSelect={() => setDeletePopoverOpen(true)}
              className="notes-db-menu-item rounded-lg text-[var(--semantic-danger)] focus:text-[var(--semantic-danger)]"
            >
              <Trash2 size={14} />
              {isNoteQuery ? 'Remove linked view' : isManagedView ? 'Remove saved view' : 'Remove SQL cell'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <NodeViewWrapper
      ref={chartElement}
      data-note-cell-id={node.attrs.blockId}
      data-type="sql-cell"
      data-bi-width={biWidthAttr}
      className="sql-cell-wrapper my-6 font-sans"
    >
      <TooltipProvider delayDuration={350}>
        <motion.div
          className="notes-sql-cell note-compute-card rounded-xl overflow-hidden"
          data-view-mode={viewMode}
          contentEditable={false}
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={transition}
          aria-busy={busy}
        >
          <NoteComputeProgress running={busy || preparation === 'loading'} success={announcement ? String(node.attrs.refreshedAt || announcement) : ''} />
          {!showLinkedChartFooter && toolbar}
          {preparation === 'failed' && !busy && (
            <p role="status" className="notes-sql-feedback px-3 py-2 text-xs">
              Chart data could not be prepared. {isNoteQuery ? 'Run the source query' : 'Run the query'} to try again.
            </p>
          )}

          {deletePopoverOpen && (
            <div role="dialog" aria-label={isNoteQuery ? 'Remove this linked view?' : 'Remove this SQL cell?'}
              className="notes-sql-feedback flex flex-wrap items-center gap-2 px-3 py-2 text-xs"
              onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); closeRemoval(); } }}>
              <span className="flex-1">Remove this cell and its captured results?</span>
              <Button ref={cancelRemoval} type="button" variant="cancel" size="sm" onClick={closeRemoval}>Cancel</Button>
              <Button type="button" size="sm" className="notes-db-delete" onClick={deleteNode}>Remove cell</Button>
            </div>
          )}

          <Popover open={queryNameEditorOpen} onOpenChange={setQueryNameEditorOpen}>
            <PopoverAnchor virtualRef={queryNameTrigger} />
            <PopoverContent id={queryNameSettingsId} aria-label="Named memo query" align="end"
              className="w-80 overflow-y-auto max-h-[var(--radix-popover-content-available-height)]"
              onOpenAutoFocus={event => {
                event.preventDefault();
                queryNameInput.current?.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={event => {
                event.preventDefault();
                if (document.activeElement !== document.body) return;
                const trigger = queryNameTrigger.current?.isConnected ? queryNameTrigger.current : moreOptions.current;
                trigger?.focus({ preventScroll: true });
              }}
              onInteractOutside={event => {
                if (queryNameTrigger.current?.contains(event.target as Node)) event.preventDefault();
              }}
            >
              <form className="grid gap-3" onSubmit={event => { event.preventDefault(); handleSaveQueryName(); }}>
                <label className="grid gap-1.5 text-sm font-medium">
                  Query name
                  <Input
                    ref={queryNameInput}
                    type="text"
                    value={queryNameDraft}
                    onChange={event => { setQueryNameDraft(event.target.value); setQueryNameError(null); }}
                    placeholder="e.g. neighborhood_summary"
                    className="font-mono"
                    aria-invalid={Boolean(queryNameError)}
                    aria-describedby={queryNameError ? `${queryNameSettingsId}-error` : undefined}
                  />
                </label>
                {queryNameError && <p id={`${queryNameSettingsId}-error`} role="alert" className="text-xs text-error">{queryNameError}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" size="sm" variant="cancel" onClick={() => setQueryNameEditorOpen(false)}>Cancel</Button>
                  <Button type="submit" size="sm" className="notes-db-primary">Save Name</Button>
                </div>
              </form>
            </PopoverContent>
          </Popover>

          <div className={useSplitLayout ? 'notes-sql-split' : undefined}>
          {!isManagedView && !isNoteQuery && (
            <AnimatePresence initial={false}>
              {!effectiveSqlCollapsed && <motion.div key="sql" data-sql-editor="" initial={{ height: reducedMotion ? 'auto' : 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: reducedMotion ? 'auto' : 0, opacity: 0 }} transition={transition} className="overflow-hidden">
                <div className={`notes-sql-editor flex-1 ${useSplitLayout ? 'structural-divider-right' : ''}`}>
                  <div className="notes-sql-caption notes-sql-pane-heading flex flex-wrap items-center justify-between gap-2 px-3 text-ui-meta">
                    <div className="notes-sql-caption-controls flex flex-wrap items-center gap-2">
                      {isLocalDuckDb ? (
                        <span className="flex items-center gap-1.5 font-mono">
                          <Database size={12} />
                          DuckDB SQL
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 font-mono"><TechnologyIcon name="postgresql" size={12} />PostgreSQL Snapshot</span>
                      )}
                      {catalogTables.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSchemaOpen((prev) => !prev)}
                          aria-expanded={schemaOpen}
                          className="btn btn-outline btn-xs h-6 min-h-6 border-base-300 text-base-content/75 hover:text-base-content"
                        >
                          Tables ({catalogTables.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => window.dispatchEvent(new CustomEvent('memolab:notes_open_dataset_picker', { detail: { blockId } }))}
                        className="notes-sql-caption-import notes-db-action rounded-field text-xs"
                        aria-label="Import Dataset" title="Import dataset"
                      >
                        <Upload size={12} /><span>Import Dataset</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-2"><span className="notes-sql-keyboard-hint">Ctrl / ⌘ + Enter to run</span><NoteCopyButton text={sql} label="Copy SQL code" /></div>
                  </div>
                  <AnimatePresence initial={false}>
                  {schemaOpen && catalogTables.length > 0 && (
                    <motion.div key="schema" className="overflow-hidden" initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition}>
                    <div className="border-b border-base-300 bg-base-200/70 px-3 py-2 text-[11px] space-y-1.5">
                      <div className="flex flex-wrap gap-2">
                        {catalogTables.map((tbl) => (
                          <div
                            key={tbl.name}
                            className="flex flex-wrap items-center gap-1 rounded-box border border-base-300 bg-base-100 px-2 py-1"
                          >
                            <button
                              type="button"
                              onClick={() => insertSqlSnippet(`"${tbl.name}"`)}
                              className="font-mono font-semibold text-base-content hover:underline cursor-pointer"
                              title={`Insert "${tbl.name}"`}
                            >
                              {tbl.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => insertSqlSnippet(`SELECT * FROM "${tbl.name}" LIMIT 100;`, true)}
                              className="rounded px-1 py-0.2 text-[10px] font-mono text-primary hover:bg-base-200 cursor-pointer"
                              title={`Query ${tbl.name}`}
                            >
                              SELECT *
                            </button>
                            {tbl.rowCount !== null && (
                              <span className="text-[10px] text-base-content/65">({tbl.rowCount.toLocaleString()}r):</span>
                            )}
                            {tbl.columns.slice(0, 8).map((col) => (
                              <button
                                key={col.name}
                                type="button"
                                onClick={() => insertSqlSnippet(`"${col.name}"`)}
                                className="rounded px-1 font-mono text-[10px] text-base-content/70 hover:text-base-content hover:bg-base-200 cursor-pointer"
                                title={`${col.name} (${col.duckType || col.type}) — click to insert`}
                              >
                                {col.name}
                              </button>
                            ))}
                            {tbl.columns.length > 8 && (
                              <span className="text-[10px] text-base-content/65">+{tbl.columns.length - 8}</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                    </motion.div>
                  )}
                  </AnimatePresence>
                  <NoteCellCodeEditor
                    language="sql"
                    value={sql}
                    onChange={(nextSql) => {
                      updateAttributes({ sql: nextSql });
                      if (blockId) runtime?.markBlockEdited(blockId);
                    }}
                    onRun={() => void runQuery()}
                    onRunAndNext={() => {
                      void runQuery();
                      focusNextComputeCell(editor, getPos);
                    }}
                    tables={catalogTables}
                    errorMessage={diagnostic}
                    placeholder="SELECT * FROM my_dataset LIMIT 100;"
                    ariaLabel="SQL query"
                    minHeight={72}
                    readOnly={!isLocalDuckDb}
                  />
                </div>
              </motion.div>}
            </AnimatePresence>
          )}

          <CardSettingsPanel
            id={resultSettingsId}
            title={viewMode === 'kpi' ? 'KPI settings' : 'Column formatting'}
            triggerRef={moreOptions}
            open={configPanelOpen}
            onOpenChange={open => { if (!open) setResultSettings(null); }}
          >
            <div className="space-y-3 text-xs">
              {viewMode === 'kpi' ? (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-3">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">KPI Title</span>
                    <Input
                      type="text"
                      aria-label="KPI title"
                      value={kpiConfig?.title || ''}
                      onChange={(e) => updateKpiConfig({ title: e.target.value })}
                      placeholder={effectiveColumns[0] || 'Total Revenue'}
                      className="notes-sql-drawer-control input-sm px-2.5"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Subtitle</span>
                    <Input
                      type="text"
                      aria-label="KPI subtitle"
                      value={kpiConfig?.subtitle || ''}
                      onChange={(e) => updateKpiConfig({ subtitle: e.target.value })}
                      placeholder="Optional note"
                      className="notes-sql-drawer-control input-sm px-2.5"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Value Column</span>
                    <NoteOptionPicker
                      label="KPI value column"
                      value={kpiConfig?.valueColumn || ''}
                      onValueChange={(value) => updateKpiConfig({ valueColumn: value })}
                      className="notes-sql-drawer-control"
                      options={[{ value: '', label: 'Auto (first numeric)' }, ...formatColumns]}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Value Format</span>
                    <NoteOptionPicker
                      label="KPI value format"
                      value={kpiConfig?.valueFormat || ''}
                      onValueChange={(value) => updateKpiConfig({ valueFormat: value })}
                      className="notes-sql-drawer-control"
                      options={NOTE_FORMAT_PRESETS}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Aggregation</span>
                    <NoteOptionPicker
                      label="KPI aggregation"
                      value={kpiConfig?.valueAggregation || 'first'}
                      onValueChange={(value) => updateKpiConfig({ valueAggregation: value as any })}
                      className="notes-sql-drawer-control"
                      options={[{ value: 'first', label: 'First row' }, { value: 'last', label: 'Latest row' }, { value: 'sum', label: 'Sum' }, { value: 'avg', label: 'Average' }, { value: 'min', label: 'Min' }, { value: 'max', label: 'Max' }, { value: 'count', label: 'Row count' }]}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Comparison Delta</span>
                    <NoteOptionPicker
                      label="KPI comparison column"
                      value={kpiConfig?.comparisonColumn || ''}
                      onValueChange={(value) => updateKpiConfig({ comparisonColumn: value })}
                      className="notes-sql-drawer-control"
                      options={[{ value: '', label: 'None' }, { value: '__prev_row__', label: 'Period-over-period (% vs prior row)' }, ...formatColumns]}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Sparkline Column</span>
                    <NoteOptionPicker
                      label="KPI sparkline column"
                      value={kpiConfig?.sparklineColumn || ''}
                      onValueChange={(value) => updateKpiConfig({ sparklineColumn: value })}
                      className="notes-sql-drawer-control"
                      options={[{ value: '', label: 'None' }, ...formatColumns]}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <span className="text-[11px] font-medium text-base-content/75 leading-snug">Sparkline Style</span>
                    <NoteOptionPicker
                      label="KPI sparkline style"
                      value={kpiConfig?.sparklineType || 'area'}
                      onValueChange={(value) => updateKpiConfig({ sparklineType: value as 'area' | 'line' })}
                      className="notes-sql-drawer-control"
                      options={[{ value: 'area', label: 'Area' }, { value: 'line', label: 'Line' }]}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 min-h-8 cursor-pointer text-base-content/85">
                    <input
                      type="checkbox"
                      checked={Boolean(kpiConfig?.downIsGood)}
                      onChange={(e) => updateKpiConfig({ downIsGood: e.target.checked })}
                      className="checkbox checkbox-primary checkbox-xs"
                    />
                    <span>Down is good (invert polarity)</span>
                  </label>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-3">
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-base-content/75 leading-snug">Column</span>
                      <NoteOptionPicker
                        label="Format column selector"
                        value={selectedFormatCol}
                        onValueChange={(value) => setSelectedFormatCol(value)}
                        className="notes-sql-drawer-control"
                        options={formatColumns}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-base-content/75 leading-snug">Format</span>
                      <NoteOptionPicker
                        label="Column value format"
                        value={activeColFmt.format || ''}
                        onValueChange={(value) => updateColumnFormat(selectedFormatCol, { format: value })}
                        className="notes-sql-drawer-control"
                        options={NOTE_FORMAT_PRESETS}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-base-content/75 leading-snug">Cell Style</span>
                      <NoteOptionPicker
                        label="Column cell style"
                        value={activeColFmt.contentType || 'text'}
                        onValueChange={(value) => updateColumnFormat(selectedFormatCol, { contentType: value as any })}
                        className="notes-sql-drawer-control"
                        options={[{ value: 'text', label: 'Text' }, { value: 'bar', label: 'Inline Bar' }, { value: 'colorscale', label: 'Color Scale' }, { value: 'delta', label: 'Delta Badge' }]}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-base-content/75 leading-snug">Align</span>
                      <NoteOptionPicker
                        label="Column alignment"
                        value={activeColFmt.align || ''}
                        onValueChange={(value) => updateColumnFormat(selectedFormatCol, { align: (value || undefined) as any })}
                        className="notes-sql-drawer-control"
                        options={[{ value: '', label: 'Auto' }, { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'center', label: 'Center' }]}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 min-w-0">
                      <span className="text-[11px] font-medium text-base-content/75 leading-snug">Footer Summary</span>
                      <NoteOptionPicker
                        label="Column footer summary"
                        value={activeColFmt.summary || ''}
                        onValueChange={(value) => updateColumnFormat(selectedFormatCol, { summary: (value || undefined) as any })}
                        className="notes-sql-drawer-control"
                        options={[{ value: '', label: 'None' }, { value: 'sum', label: 'Sum' }, { value: 'avg', label: 'Average' }, { value: 'min', label: 'Min' }, { value: 'max', label: 'Max' }, { value: 'count', label: 'Count' }]}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-base-content/85">
                      <input
                        type="checkbox"
                        checked={showSearch}
                        onChange={(e) => updateAttributes({ showSearch: e.target.checked })}
                        className="checkbox checkbox-primary checkbox-xs"
                      />
                      <span>Show search bar</span>
                    </label>
                    {activeColFmt.contentType === 'delta' && (
                      <label className="inline-flex items-center gap-2 cursor-pointer text-base-content/85">
                        <input
                          type="checkbox"
                          checked={Boolean(activeColFmt.downIsGood)}
                          onChange={(e) => updateColumnFormat(selectedFormatCol, { downIsGood: e.target.checked })}
                          className="checkbox checkbox-primary checkbox-xs"
                        />
                        <span>Down is good</span>
                      </label>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardSettingsPanel>

          <div data-sql-results="" className="min-w-0 flex flex-col">
            {viewMode === 'table' && resultMeta}
          <span role="status" className="sr-only">{busy ? 'Executing DuckDB query in sandbox…' : preparation === 'loading' ? 'Preparing chart data…' : announcement}</span>
          <AnimatePresence initial={false} mode="wait">
            {(diagnostic || proactiveMissingTable) && <motion.div key="diagnostic" initial={{ opacity: 0, height: reducedMotion ? 'auto' : 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: reducedMotion ? 'auto' : 0 }} transition={transition} className="overflow-hidden">
              <div
                role={diagnostic && !isWarningOnly ? 'alert' : 'status'}
                className="notes-sql-feedback flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                data-error={Boolean(diagnostic && !isWarningOnly && !proactiveMissingTable)}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {activeMissingTable ? (
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-warning" />
                  ) : diagnostic ? (
                    isWarningOnly ? <AlertTriangle size={15} className="shrink-0 text-warning" /> : <AlertCircle size={15} className="shrink-0" />
                  ) : (
                    <MathCurveLoader size={15} className="shrink-0" color="currentColor" />
                  )}
                  <span className="min-w-0 break-words">
                    {activeMissingTable
                      ? `Table "${activeMissingTable}" is not loaded in DuckDB yet. Import its CSV/Parquet dataset${renamableDatasetTable ? ` or rename "${renamableDatasetTable}"` : ''} to run this query.`
                      : diagnostic}
                  </span>
                </div>
                {activeMissingTable && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={resolvingMissingTable || busy}
                      className="h-7 px-2.5 text-[11px] gap-1 cursor-pointer"
                      onClick={() => window.dispatchEvent(new CustomEvent('memolab:notes_open_dataset_picker', {
                        detail: { blockId, preferredTableName: activeMissingTable, autoRunAfterImport: true },
                      }))}
                    >
                      <Upload size={12} /> Import &ldquo;{activeMissingTable}&rdquo;…
                    </Button>
                    {matchingArtifact && runtime && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={resolvingMissingTable || busy}
                        className="h-7 px-2.5 text-[11px] gap-1 cursor-pointer"
                        onClick={async () => {
                          setResolvingMissingTable(true);
                          try {
                            await runtime.loadArtifactAsDataset(matchingArtifact, activeMissingTable);
                            toast.success(`Loaded "${matchingArtifact.fileName}" as "${activeMissingTable}"`);
                          } catch (err: any) {
                            toast.error(err?.message || 'Could not load attached dataset');
                          } finally {
                            setResolvingMissingTable(false);
                          }
                        }}
                      >
                        <Database size={12} /> Load attached {matchingArtifact.fileName}
                      </Button>
                    )}
                    {renamableDatasetTable && runtime && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={resolvingMissingTable || busy}
                        className="h-7 px-2.5 text-[11px] gap-1 cursor-pointer"
                        onClick={async () => {
                          setResolvingMissingTable(true);
                          try {
                            const ok = await runtime.renameDatasetTable(renamableDatasetTable, activeMissingTable);
                            if (ok) toast.success(`Renamed "${renamableDatasetTable}" to "${activeMissingTable}"`);
                          } catch (err: any) {
                            toast.error(err?.message || 'Could not rename dataset table');
                          } finally {
                            setResolvingMissingTable(false);
                          }
                        }}
                      >
                        <ArrowRightLeft size={12} /> Use &ldquo;{renamableDatasetTable}&rdquo; as &ldquo;{activeMissingTable}&rdquo;
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>}
          </AnimatePresence>

          {isLegacyRemote && (
            <div role="status" className="notes-sql-feedback flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
              <span className="min-w-0">
                Legacy server-side SQL snapshot ({legacySourceLabel}). Saved outputs stay intact and publishable.
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-ui-label gap-1 cursor-pointer" onClick={convertToLocalDuckDb}>
                  <ArrowRightLeft size={12} /> Convert to Local DuckDB
                </Button>
              </div>
            </div>
          )}

          <div className={`notes-sql-result-area flex-1 ${hasChart || viewMode === 'kpi' ? '' : 'p-3 min-h-32'}`}>
              {viewMode === 'chart' && !hasChart && (
                <div className="note-chart-caption mb-2">
                  <h3 className="note-card-title">{chartTitle.trim() || chartFallbackTitle}</h3>
                </div>
              )}
              <motion.div key={hasResults ? viewMode : 'empty'} initial={reducedMotion ? false : { opacity: 0.72 }} animate={{ opacity: 1 }} transition={{ duration: reducedMotion ? 0 : 0.14 }}>
                {hasResults && (filteredRows.length > 0 || viewMode !== 'chart') ? (
                  viewMode === 'kpi' ? (
                    <NoteBigValue
                      columns={effectiveColumns}
                      rows={filteredRows}
                      config={kpiConfig || undefined}
                      fallbackTitle={chartTitle || viewName || queryName || ''}
                    />
                  ) : viewMode === 'chart' ? (
                    <DatabaseChartVisualizer
                      noteCard={{ title: chartTitle, fallbackTitle: chartFallbackTitle, onTitleChange: title => updateAttributes({ chartTitle: title }) }}
                      columns={effectiveColumns}
                      rows={filteredRows}
                      theme={theme}
                      initialChartType={chartType}
                      initialXAxis={xAxis}
                      initialYAxes={yAxes}
                      initialChartConfig={chartConfig}
                      onConfigChange={config => updateAttributes({
                        chartType: config.chartType,
                        xAxis: config.xAxis,
                        yAxes: config.yAxes,
                        chartConfig: Object.values(config.chartConfig).some(value => value !== undefined) ? config.chartConfig : null,
                      })}
                    />
                  ) : (
                    <NoteDataTable
                      caption={effectiveQueryName || 'DuckDB results'}
                      columns={effectiveColumns}
                      rows={filteredRows}
                      columnFormats={columnFormats || undefined}
                      showSearch={showSearch}
                      pageSize={15}
                    />
                  )
                ) : (
                  <div className="note-compute-empty notes-sql-empty rounded-lg">
                    <span className="notes-sql-empty-icon grid place-items-center w-10 h-10 rounded-xl mb-3"><BarChart3 size={20} /></span>
                    <h4 className="text-sm font-medium">
                      {hasResults ? 'No rows match active filters' : isNoteQuery ? 'Linked memo visualization' : isLegacyRemote ? 'Legacy query snapshot' : 'Query with DuckDB-WASM'}
                    </h4>
                    <p className="text-xs text-[var(--text-300)] leading-relaxed mt-1 max-w-64">
                      {hasResults
                        ? 'Reset a page filter or adjust your query to inspect rows.'
                        : isNoteQuery
                          ? 'Run or refresh the source query to populate this block.'
                          : isLegacyRemote
                            ? 'Convert to Local DuckDB above to query datasets right inside your browser.'
                            : 'Write DuckDB SQL above (e.g. SELECT * FROM my_table), then run it to render tables, charts, or KPIs.'}
                    </p>
                    {!hasResults && !isNoteQuery && !isLegacyRemote && (
                      <Button size="sm" variant="outline" className="notes-db-action mt-4 h-7 text-ui-label gap-1.5" onClick={() => void runQuery()} disabled={busy}>
                        {busy ? <MathCurveLoader size={13} color="currentColor" /> : <Play size={13} />}
                        Run Query Now
                      </Button>
                    )}
                  </div>
                )}
              </motion.div>
          </div>
          {viewMode !== 'table' && resultMeta}
          </div>
          </div>
          {showLinkedChartFooter && toolbar}
        </motion.div>
      </TooltipProvider>
    </NodeViewWrapper>
  );
};

export const EvidenceCellNodeView = SqlCellNodeView;
