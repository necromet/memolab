import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Filter, SlidersHorizontal, Trash2 } from 'lucide-react';
import { NoteFilterControl } from '@memolab/ui/note-bi';
import { useNoteBiContext } from '@memolab/ui/note-bi-context';
import { Button } from '@/components/ui/button';
import { CardSettingsPanel } from '@/components/ui/card-settings-panel';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { NoteOptionPicker } from '../runtime/NoteComputeControls';
import { useNoteRuntime } from '../runtime/NoteRuntimeProvider';
import { useNoteBlockVisibility } from '../runtime/useNoteBlockVisibility';

export const NoteFilterNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, deleteNode }) => {
  const { namedQueries, datasetTables, allDatasets } = useNoteBiContext();
  const runtime = useNoteRuntime();
  const filterName = String(node.attrs.filterName || 'filter_1');
  const label = String(node.attrs.label || 'Filter');
  const sourceQueryName = String(node.attrs.sourceQueryName || '');
  const column = String(node.attrs.column || '');
  const multiSelect = Boolean(node.attrs.multiSelect);
  const urlSync = node.attrs.urlSync !== false;
  const layoutWidth = (node.attrs.layoutWidth as 'full' | '1/2' | '1/3') || 'full';
  const biWidthAttr = layoutWidth === '1/2' ? 'half' : layoutWidth === '1/3' ? 'third' : undefined;
  const cachedOptions = useMemo(
    () => (Array.isArray(node.attrs.cachedOptions) ? (node.attrs.cachedOptions as string[]) : []),
    [node.attrs.cachedOptions],
  );

  const [configOpen, setConfigOpen] = useState(false);
  const settingsId = useId();
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const dataSourceOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: Array<{ value: string; label: string }> = [
      { value: '', label: 'All memo data' },
    ];
    for (const tbl of runtime?.tables || []) {
      if (!tbl.name || seen.has(tbl.name)) continue;
      if (tbl.source === 'dataset' || tbl.source === 'python') {
        seen.add(tbl.name);
        options.push({ value: tbl.name, label: `${tbl.name} (${tbl.source === 'python' ? 'Python' : 'Dataset'})` });
      }
    }
    for (const name of datasetTables.keys()) {
      if (seen.has(name)) continue;
      seen.add(name);
      options.push({ value: name, label: `${name} (Dataset)` });
    }
    for (const name of namedQueries.keys()) {
      if (seen.has(name)) continue;
      seen.add(name);
      options.push({ value: name, label: `${name} (Query)` });
    }
    if (sourceQueryName && !seen.has(sourceQueryName)) {
      options.push({ value: sourceQueryName, label: `${sourceQueryName} (unloaded)` });
    }
    return options;
  }, [runtime?.tables, datasetTables, namedQueries, sourceQueryName]);

  const availableColumns = useMemo(() => {
    const colSet = new Set<string>();
    const matchesSource = (name: string) => !sourceQueryName || name === sourceQueryName;
    for (const ds of allDatasets) {
      if (!matchesSource(ds.queryName)) continue;
      for (const col of ds.columns) colSet.add(col);
    }
    for (const [name, tbl] of datasetTables) {
      if (!matchesSource(name)) continue;
      for (const col of tbl.columns) colSet.add(col);
    }
    for (const tbl of runtime?.tables || []) {
      if (!matchesSource(tbl.name)) continue;
      for (const col of tbl.columns) colSet.add(col.name);
    }
    return Array.from(colSet);
  }, [allDatasets, datasetTables, runtime?.tables, sourceQueryName]);

  const getDistinctColumnValues = runtime?.getDistinctColumnValues;
  const [filterElement, filterVisible] = useNoteBlockVisibility(Boolean(column && getDistinctColumnValues));
  const runtimePaused = Boolean(runtime?.paused);
  const runtimeTables = runtime?.tables;
  const runtimeDag = runtime?.dag;
  const updateAttributesRef = useRef(updateAttributes);
  updateAttributesRef.current = updateAttributes;

  // Hydrate full distinct values from DuckDB when available so dropdowns reflect the entire selected data
  // and remain populated across $param re-queries and on published static pages.
  useEffect(() => {
    if (!filterVisible || !column || !getDistinctColumnValues || !runtimeTables || !runtimeDag || runtimePaused) return;
    const candidateTables: string[] = [];
    const pushUnique = (name: string) => {
      if (name && !candidateTables.includes(name)) candidateTables.push(name);
    };

    if (sourceQueryName) {
      // If sourceQueryName is a SQL producer that references $param, prefer its upstream dataset table
      // when that upstream table also contains the target column, avoiding filtered-subset collapse.
      const producerBlockId = runtimeDag.producersByTable.get(sourceQueryName.toLowerCase());
      const producerNode = producerBlockId ? runtimeDag.nodes.get(producerBlockId) : undefined;
      if (producerNode && producerNode.kind === 'sql' && producerNode.params.length > 0) {
        for (const upstream of producerNode.consumes) {
          const upstreamMeta = runtimeTables.find((t) => t.name.toLowerCase() === upstream.toLowerCase());
          if (upstreamMeta?.columns.some((c) => c.name === column)) {
            pushUnique(upstreamMeta.name);
          }
        }
      }
      pushUnique(sourceQueryName);
    } else {
      for (const tbl of runtimeTables) {
        if (tbl.columns.some((c) => c.name === column)) {
          pushUnique(tbl.name);
        }
      }
    }

    if (candidateTables.length === 0) return;
    let cancelled = false;
    void (async () => {
      const merged = new Set<string>();
      for (const tblName of candidateTables) {
        const vals = await getDistinctColumnValues(tblName, column, 500);
        if (cancelled) return;
        for (const v of vals) merged.add(v);
        if (sourceQueryName && merged.size > 0) break;
      }
      if (cancelled || merged.size === 0) return;
      const next = Array.from(merged).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 500);
      if (next.length !== cachedOptions.length || next.some((v, idx) => v !== cachedOptions[idx])) {
        updateAttributesRef.current({ cachedOptions: next, controlType: 'dropdown' });
      }
    })();

    return () => { cancelled = true; };
  }, [column, sourceQueryName, getDistinctColumnValues, runtimePaused, runtimeTables, runtimeDag, cachedOptions, filterVisible]);

  const sanitizeFilterName = (raw: string) =>
    raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^[^a-zA-Z_]+/, '') || 'filter_1';

  const handleSourceChange = (nextSource: string) => {
    const nextCols = new Set<string>();
    const matches = (name: string) => !nextSource || name === nextSource;
    for (const ds of allDatasets) if (matches(ds.queryName)) ds.columns.forEach((c) => nextCols.add(c));
    for (const [name, tbl] of datasetTables) if (matches(name)) tbl.columns.forEach((c) => nextCols.add(c));
    for (const tbl of runtime?.tables || []) if (matches(tbl.name)) tbl.columns.forEach((c) => nextCols.add(c.name));
    const colList = Array.from(nextCols);
    const keepColumn = column && colList.includes(column);
    const autoCol = keepColumn ? column : (colList[0] || '');
    updateAttributes({
      sourceQueryName: nextSource,
      controlType: 'dropdown',
      ...(autoCol !== column ? {
        column: autoCol,
        cachedOptions: [],
        ...(autoCol && (label === 'Filter' || label === column) ? { label: autoCol } : {}),
        ...(autoCol && (filterName === 'filter_1' || filterName === sanitizeFilterName(column)) ? { filterName: sanitizeFilterName(autoCol) } : {}),
      } : { cachedOptions: [] }),
    });
  };

  return (
    <NodeViewWrapper
      ref={filterElement}
      data-note-cell-id={node.attrs.blockId}
      data-bi-width={biWidthAttr}
      className="note-filter-wrapper my-4 font-sans"
    >
      <div
        contentEditable={false}
        className="note-compute-card rounded-xl overflow-visible"
      >
        <div
          className="note-compute-header flex flex-wrap items-center justify-between gap-1.5 text-xs rounded-t-xl"
        >
          <div className="note-filter-identity">
            <Filter size={15} aria-hidden="true" />
            <h3 className="note-card-title" title={sourceQueryName || undefined}>
              {label !== 'Filter' ? label : column || 'Page filter'}
            </h3>
          </div>
          <div className="flex items-center gap-1 flex-wrap ms-auto">
            <NoteOptionPicker
              label="Filter block width"
              title="Block width (1/2 and 1/3 place blocks side by side)"
              value={layoutWidth}
              onValueChange={(value) => updateAttributes({ layoutWidth: value as 'full' | '1/2' | '1/3' })}
              className="notes-sql-width-select"
              options={['full', '1/2', '1/3'].map(width => ({ value: width, label: width === 'full' ? 'Full' : width }))}
            />
            <button
              ref={settingsTrigger}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={configOpen}
              aria-controls={configOpen ? settingsId : undefined}
              onClick={() => setConfigOpen((prev) => !prev)}
              className={`notes-db-action rounded-field text-[11px] font-medium ${configOpen ? 'text-primary bg-primary/10' : ''}`}
            >
              <SlidersHorizontal size={12} /> {column ? 'Configure' : 'Set up filter'}
            </button>
            <Popover open={deleteOpen} onOpenChange={setDeleteOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="Remove page filter"
                  className="notes-db-action notes-db-icon notes-db-danger rounded-field"
                >
                  <Trash2 size={13} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" sideOffset={8} className="notes-db-popup w-60 p-3.5">
                <h4 className="text-sm font-semibold">Remove this filter?</h4>
                <p className="text-xs mt-1 text-base-content/70">Connected charts and tables will show unfiltered rows.</p>
                <div className="flex justify-end gap-2 mt-3">
                  <Button type="button" variant="cancel" size="xs" onClick={() => setDeleteOpen(false)}>Cancel</Button>
                  <Button type="button" variant="destructive" size="xs" className="notes-db-delete" onClick={() => { setDeleteOpen(false); deleteNode(); }}>Remove</Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <CardSettingsPanel id={settingsId} title="Filter settings" triggerRef={settingsTrigger} open={configOpen} onOpenChange={setConfigOpen}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-3 text-xs">
            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-base-content/75 leading-snug">Label</span>
              <Input
                type="text"
                aria-label="Filter label"
                value={label}
                onChange={(e) => updateAttributes({ label: e.target.value })}
                placeholder="Room Type"
                className="notes-sql-drawer-control input-sm px-2.5"
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-base-content/75 leading-snug">Data Source</span>
              <NoteOptionPicker
                label="Filter data source"
                value={sourceQueryName}
                onValueChange={handleSourceChange}
                className="notes-sql-drawer-control"
                options={dataSourceOptions}
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-base-content/75 leading-snug">Target Column</span>
              {availableColumns.length > 0 ? (
                <NoteOptionPicker
                  label="Filter target column"
                  value={column}
                  onValueChange={(nextCol) => {
                    updateAttributes({
                      column: nextCol,
                      controlType: 'dropdown',
                      cachedOptions: [],
                      ...(label === 'Filter' && nextCol ? { label: nextCol } : {}),
                      ...(filterName === 'filter_1' && nextCol ? { filterName: sanitizeFilterName(nextCol) } : {}),
                    });
                  }}
                  className="notes-sql-drawer-control"
                  options={[
                    { value: '', label: 'Select column…' },
                    ...availableColumns.map(name => ({ value: name, label: name })),
                    ...(column && !availableColumns.includes(column) ? [{ value: column, label: `${column} (custom)` }] : []),
                  ]}
                />
              ) : (
                <Input
                  type="text"
                  aria-label="Filter target column"
                  value={column}
                  onChange={(e) => {
                    const nextCol = e.target.value;
                    updateAttributes({
                      column: nextCol,
                      controlType: 'dropdown',
                      cachedOptions: [],
                      ...(nextCol && filterName === 'filter_1' ? { filterName: sanitizeFilterName(nextCol) } : {}),
                    });
                  }}
                  placeholder="e.g. room_type"
                  className="notes-sql-drawer-control input-sm px-2.5"
                />
              )}
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-base-content/75 leading-snug">URL Variable Name</span>
              <Input
                type="text"
                aria-label="Filter variable name"
                value={filterName}
                onChange={(e) => updateAttributes({ filterName: sanitizeFilterName(e.target.value) })}
                placeholder="room_type"
                className="notes-sql-drawer-control input-sm font-mono px-2.5"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 min-h-8">
              <label className="inline-flex items-center gap-2 cursor-pointer text-base-content/85">
                <input
                  type="checkbox"
                  checked={multiSelect}
                  onChange={(e) => updateAttributes({ multiSelect: e.target.checked })}
                  className="checkbox checkbox-primary checkbox-xs"
                />
                <span>Multi-select</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-base-content/85">
                <input
                  type="checkbox"
                  checked={urlSync}
                  onChange={(e) => updateAttributes({ urlSync: e.target.checked })}
                  className="checkbox checkbox-primary checkbox-xs"
                />
                <span>Sync URL</span>
              </label>
            </div>
          </div>
        </CardSettingsPanel>

        <div className="note-filter-control-body">
          <NoteFilterControl attrs={node.attrs} hideHeader />
        </div>
      </div>
    </NodeViewWrapper>
  );
};
