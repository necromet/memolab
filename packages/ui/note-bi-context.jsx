import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { parseNoteDate, toNumericValue } from './note-format.js';

const QUERY_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

export function normalizeQueryName(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return QUERY_NAME_RE.test(trimmed) ? trimmed : '';
}

/**
 * Walks a TipTap document tree and extracts:
 * - namedQueries: Map of queryName -> latest producer snapshot
 * - datasetTables: Map of tableName -> datasetCard metadata & sample rows
 * - allDatasets: list of all data-bearing SQL/Saved View cells
 * - filterDefinitions: list of noteFilter node attrs
 */
export function extractNoteQueries(doc) {
  const namedQueries = new Map();
  const datasetTables = new Map();
  const allDatasets = [];
  const filterDefinitions = [];

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node.type === 'sqlCell' || node.type === 'evidenceCell') {
      const attrs = node.attrs || {};
      const sourceKind = attrs.sourceKind || 'connection';
      if (sourceKind !== 'note-query') {
        const columns = Array.isArray(attrs.columns) ? attrs.columns : [];
        const rows = Array.isArray(attrs.rows) ? attrs.rows : [];
        const queryName = normalizeQueryName(attrs.queryName);
        const entry = {
          queryName,
          blockId: attrs.blockId || null,
          sourceKind,
          columns,
          rows,
          rowCount: typeof attrs.rowCount === 'number' ? attrs.rowCount : rows.length,
          executionTime: attrs.executionTime ?? null,
          refreshedAt: attrs.refreshedAt || null,
          viewRevision: attrs.viewRevision ?? null,
          projectName: attrs.projectName || null,
          viewName: attrs.viewName || null,
          connectionName: attrs.connectionName || null,
          run: attrs.run || null,
        };
        if (columns.length > 0) allDatasets.push(entry);
        if (queryName && !namedQueries.has(queryName)) {
          namedQueries.set(queryName, entry);
        }
      }
    } else if (node.type === 'datasetCard' && node.attrs) {
      const attrs = node.attrs;
      const tableName = normalizeQueryName(attrs.tableName);
      if (tableName && !datasetTables.has(tableName)) {
        const profile = Array.isArray(attrs.profile) ? attrs.profile : [];
        const columns = profile.map((c) => (typeof c?.name === 'string' ? c.name : '')).filter(Boolean);
        const rows = Array.isArray(attrs.sampleRows) ? attrs.sampleRows : [];
        datasetTables.set(tableName, {
          tableName,
          blockId: attrs.blockId || null,
          fileName: typeof attrs.fileName === 'string' ? attrs.fileName : '',
          columns,
          rows,
          rowCount: typeof attrs.rowCount === 'number' ? attrs.rowCount : rows.length,
        });
      }
    } else if (node.type === 'noteFilter' && node.attrs) {
      filterDefinitions.push(node.attrs);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) visit(child);
    }
  };

  visit(doc);
  return { namedQueries, datasetTables, allDatasets, filterDefinitions };
}

export function getFilterDistinctValues(datasets, sourceQueryName, column, datasetTables) {
  if (!column) return [];
  const seen = new Set();
  const targetName = normalizeQueryName(sourceQueryName);
  const addFromRows = (columns, rows) => {
    const colIdx = Array.isArray(columns) ? columns.indexOf(column) : -1;
    if (colIdx < 0 || !Array.isArray(rows)) return;
    for (const row of rows) {
      const val = row?.[colIdx];
      if (val !== null && val !== undefined && String(val) !== '') {
        seen.add(String(val));
      }
    }
  };
  for (const ds of datasets || []) {
    if (targetName && ds.queryName !== targetName) continue;
    addFromRows(ds.columns, ds.rows);
  }
  if (datasetTables && typeof datasetTables.values === 'function') {
    for (const tbl of datasetTables.values()) {
      if (targetName && tbl.tableName !== targetName) continue;
      addFromRows(tbl.columns, tbl.rows);
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export function getFilterColumnBounds(datasets, sourceQueryName, column, kind = 'slider') {
  if (!column) return { min: null, max: null };
  const targetName = normalizeQueryName(sourceQueryName);
  if (kind === 'date-range') {
    let minTs = Infinity;
    let maxTs = -Infinity;
    let minIso = null;
    let maxIso = null;
    for (const ds of datasets) {
      if (targetName && ds.queryName !== targetName) continue;
      const colIdx = ds.columns.indexOf(column);
      if (colIdx < 0) continue;
      for (const row of ds.rows) {
        const d = parseNoteDate(row?.[colIdx]);
        if (!d) continue;
        const ts = d.getTime();
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (ts < minTs) { minTs = ts; minIso = iso; }
        if (ts > maxTs) { maxTs = ts; maxIso = iso; }
      }
    }
    return { min: minIso, max: maxIso };
  }

  let min = Infinity;
  let max = -Infinity;
  for (const ds of datasets) {
    if (targetName && ds.queryName !== targetName) continue;
    const colIdx = ds.columns.indexOf(column);
    if (colIdx < 0) continue;
    for (const row of ds.rows) {
      const num = toNumericValue(row?.[colIdx]);
      if (num === null) continue;
      if (num < min) min = num;
      if (num > max) max = num;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: null, max: null };
  return { min, max };
}

export function isFilterValueActive(controlType, value) {
  if (value === null || value === undefined || value === '' || value === '__all__') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') {
    const hasMin = value.min !== null && value.min !== undefined && value.min !== '';
    const hasMax = value.max !== null && value.max !== undefined && value.max !== '';
    return hasMin || hasMax;
  }
  return true;
}

export function buildNoteSqlFilterParams(filters) {
  const params = {};
  for (const [key, entry] of Object.entries(filters || {})) {
    if (!entry) continue;
    const val = entry.value;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      params[`${key}_min`] = val.min ?? null;
      params[`${key}_max`] = val.max ?? null;
    } else {
      params[key] = val === '__all__' || val === '' ? null : (val ?? null);
    }
  }
  return params;
}

/**
 * Pure client-side reactive row filtering over a dataset snapshot.
 */
export function filterDatasetRows(columns, rows, activeFilters, options = {}) {
  if (!Array.isArray(columns) || !Array.isArray(rows) || rows.length === 0) {
    return { rows: Array.isArray(rows) ? rows : [], activeFilterCount: 0, totalRows: Array.isArray(rows) ? rows.length : 0 };
  }
  const { queryName = '', filterColumns, datasetTableNames } = options;
  const effectiveQueryName = normalizeQueryName(queryName);
  const allowFilterList = Array.isArray(filterColumns) && filterColumns.length > 0 ? new Set(filterColumns) : null;
  const datasetSet = datasetTableNames instanceof Set ? datasetTableNames : null;

  const applicable = [];
  for (const entry of Object.values(activeFilters || {})) {
    if (!entry || !entry.column) continue;
    if (!isFilterValueActive(entry.controlType, entry.value)) continue;
    const colIdx = columns.indexOf(entry.column);
    if (colIdx < 0) continue;
    const filterTargetQuery = normalizeQueryName(entry.sourceQueryName);
    const targetsDatasetTable = Boolean(filterTargetQuery && datasetSet?.has(filterTargetQuery));
    if (filterTargetQuery && !targetsDatasetTable) {
      if (effectiveQueryName && filterTargetQuery !== effectiveQueryName) continue;
      if (!effectiveQueryName) continue;
    }
    if (allowFilterList && !allowFilterList.has(entry.filterName) && !allowFilterList.has(entry.column)) continue;
    applicable.push({ ...entry, colIdx });
  }

  if (applicable.length === 0) {
    return { rows, activeFilterCount: 0, totalRows: rows.length };
  }

  const filtered = rows.filter((row) => {
    for (const f of applicable) {
      const cell = row?.[f.colIdx];
      if (f.controlType === 'slider') {
        const num = toNumericValue(cell);
        if (num === null) return false;
        const min = toNumericValue(f.value?.min);
        const max = toNumericValue(f.value?.max);
        if (min !== null && num < min) return false;
        if (max !== null && num > max) return false;
      } else if (f.controlType === 'date-range') {
        const d = parseNoteDate(cell);
        if (!d) return false;
        const ts = d.getTime();
        const minDate = f.value?.min ? parseNoteDate(f.value.min) : null;
        const maxDate = f.value?.max ? parseNoteDate(f.value.max) : null;
        if (minDate && ts < minDate.getTime()) return false;
        if (maxDate && ts > maxDate.getTime()) return false;
      } else if (Array.isArray(f.value)) {
        if (f.value.length > 0 && !f.value.includes(String(cell ?? ''))) return false;
      } else {
        if (String(cell ?? '') !== String(f.value)) return false;
      }
    }
    return true;
  });

  return { rows: filtered, activeFilterCount: applicable.length, totalRows: rows.length };
}

function serializeFilterParam(controlType, value) {
  if (!isFilterValueActive(controlType, value)) return null;
  if (controlType === 'slider' || controlType === 'date-range') {
    const minStr = value.min !== null && value.min !== undefined ? String(value.min) : '';
    const maxStr = value.max !== null && value.max !== undefined ? String(value.max) : '';
    if (!minStr && !maxStr) return null;
    return `${minStr}..${maxStr}`;
  }
  if (Array.isArray(value)) return value.join(',');
  return String(value);
}

function parseFilterParam(def, rawParam) {
  if (rawParam === null || rawParam === undefined || rawParam === '') return null;
  if (def.controlType === 'slider') {
    const [minRaw, maxRaw] = rawParam.split('..');
    const min = minRaw ? toNumericValue(minRaw) : null;
    const max = maxRaw ? toNumericValue(maxRaw) : null;
    return min !== null || max !== null ? { min, max } : null;
  }
  if (def.controlType === 'date-range') {
    const [minRaw, maxRaw] = rawParam.split('..');
    return minRaw || maxRaw ? { min: minRaw || '', max: maxRaw || '' } : null;
  }
  if (def.multiSelect) {
    const items = rawParam.split(',').map(v => v.trim()).filter(Boolean);
    return items.length ? items : null;
  }
  return rawParam;
}

const DEFAULT_CONTEXT = {
  namedQueries: new Map(),
  datasetTables: new Map(),
  allDatasets: [],
  filters: {},
  getFilterOptions: () => [],
  setFilterValue: () => {},
  resetFilter: () => {},
  resetAllFilters: () => {},
  applyFiltersToRows: (columns, rows) => ({ rows: Array.isArray(rows) ? rows : [], activeFilterCount: 0, totalRows: Array.isArray(rows) ? rows.length : 0 }),
};

const NoteBiContext = createContext(DEFAULT_CONTEXT);

export function NoteBiProvider({ document: doc, urlSync = false, children }) {
  const { namedQueries, datasetTables, allDatasets, filterDefinitions } = useMemo(() => extractNoteQueries(doc), [doc]);
  const [knownOptionsByKey, setKnownOptionsByKey] = useState(() => ({}));

  const [valuesByName, setValuesByName] = useState(() => {
    const initial = {};
    const params = urlSync && typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    for (const def of filterDefinitions) {
      const name = String(def.filterName || '').trim();
      if (!name) continue;
      if (params && def.urlSync !== false && params.has(`f_${name}`)) {
        const parsed = parseFilterParam({ ...def, controlType: 'dropdown' }, params.get(`f_${name}`));
        if (parsed !== null) {
          initial[name] = parsed;
          continue;
        }
      }
      if (def.defaultValue !== undefined && def.defaultValue !== null) {
        initial[name] = def.defaultValue;
      }
    }
    return initial;
  });

  // Preserve unfiltered dropdown option sets across $param SQL re-queries
  useEffect(() => {
    const updates = {};
    let hasUpdates = false;
    for (const def of filterDefinitions) {
      const col = String(def.column || '').trim();
      if (!col) continue;
      const src = normalizeQueryName(def.sourceQueryName);
      const key = `${src}::${col}`;
      const liveValues = getFilterDistinctValues(allDatasets, src, col, datasetTables);
      const cached = Array.isArray(def.cachedOptions)
        ? def.cachedOptions.filter((v) => typeof v === 'string' && v !== '')
        : [];
      const merged = Array.from(new Set([...cached, ...liveValues])).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      );
      if (merged.length > 0) {
        updates[key] = merged;
        hasUpdates = true;
      }
    }
    if (!hasUpdates) return;
    setKnownOptionsByKey((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [key, incoming] of Object.entries(updates)) {
        const existing = prev[key] || [];
        const combined = Array.from(new Set([...existing, ...incoming])).sort((a, b) =>
          a.localeCompare(b, undefined, { numeric: true }),
        );
        if (combined.length !== existing.length || combined.some((v, idx) => v !== existing[idx])) {
          next[key] = combined;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allDatasets, datasetTables, filterDefinitions]);

  // Sync URL query params for filters with urlSync enabled in published reader
  useEffect(() => {
    if (!urlSync || typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const url = new URL(window.location.href);
      let changed = false;
      for (const def of filterDefinitions) {
        const name = String(def.filterName || '').trim();
        if (!name || def.urlSync === false) continue;
        const paramKey = `f_${name}`;
        const serialized = serializeFilterParam('dropdown', valuesByName[name]);
        const current = url.searchParams.get(paramKey);
        if (serialized === null) {
          if (current !== null) {
            url.searchParams.delete(paramKey);
            changed = true;
          }
        } else if (current !== serialized) {
          url.searchParams.set(paramKey, serialized);
          changed = true;
        }
      }
      if (changed) {
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      // Ignore history errors in sandboxed/non-http environments
    }
  }, [urlSync, filterDefinitions, valuesByName]);

  const filters = useMemo(() => {
    const map = {};
    for (const def of filterDefinitions) {
      const name = String(def.filterName || '').trim();
      if (!name) continue;
      map[name] = {
        filterName: name,
        label: def.label || name,
        column: def.column || '',
        sourceQueryName: def.sourceQueryName || '',
        controlType: 'dropdown',
        multiSelect: Boolean(def.multiSelect),
        value: Object.prototype.hasOwnProperty.call(valuesByName, name) ? valuesByName[name] : (def.defaultValue ?? null),
      };
    }
    return map;
  }, [filterDefinitions, valuesByName]);

  const datasetTableNames = useMemo(() => new Set(datasetTables.keys()), [datasetTables]);

  const getFilterOptions = useCallback(
    (sourceQueryName, column, cachedOptions = [], currentValue = null) => {
      if (!column) return [];
      const src = normalizeQueryName(sourceQueryName);
      const key = `${src}::${column}`;
      const seen = new Set();
      if (Array.isArray(cachedOptions)) {
        for (const item of cachedOptions) {
          if (typeof item === 'string' && item !== '') seen.add(item);
        }
      }
      const remembered = knownOptionsByKey[key];
      if (Array.isArray(remembered)) {
        for (const item of remembered) seen.add(item);
      }
      for (const item of getFilterDistinctValues(allDatasets, src, column, datasetTables)) {
        seen.add(item);
      }
      if (Array.isArray(currentValue)) {
        for (const item of currentValue) {
          if (item !== null && item !== undefined && String(item) !== '') seen.add(String(item));
        }
      } else if (typeof currentValue === 'string' && currentValue !== '' && currentValue !== '__all__') {
        seen.add(currentValue);
      }
      return Array.from(seen).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    },
    [allDatasets, datasetTables, knownOptionsByKey],
  );

  const setFilterValue = useCallback((filterName, nextValue) => {
    const name = String(filterName || '').trim();
    if (!name) return;
    setValuesByName((prev) => ({ ...prev, [name]: nextValue }));
  }, []);

  const resetFilter = useCallback((filterName) => {
    const name = String(filterName || '').trim();
    if (!name) return;
    setValuesByName((prev) => ({ ...prev, [name]: null }));
  }, []);

  const resetAllFilters = useCallback(() => {
    setValuesByName({});
  }, []);

  const applyFiltersToRows = useCallback(
    (columns, rows, options = {}) => filterDatasetRows(columns, rows, filters, { ...options, datasetTableNames }),
    [filters, datasetTableNames],
  );

  const contextValue = useMemo(
    () => ({
      namedQueries,
      datasetTables,
      allDatasets,
      filters,
      getFilterOptions,
      setFilterValue,
      resetFilter,
      resetAllFilters,
      applyFiltersToRows,
    }),
    [namedQueries, datasetTables, allDatasets, filters, getFilterOptions, setFilterValue, resetFilter, resetAllFilters, applyFiltersToRows],
  );

  return <NoteBiContext.Provider value={contextValue}>{children}</NoteBiContext.Provider>;
}

export const NoteFilterProvider = NoteBiProvider;

export function useNoteBiContext() {
  return useContext(NoteBiContext);
}

export const useNoteFilterContext = useNoteBiContext;
