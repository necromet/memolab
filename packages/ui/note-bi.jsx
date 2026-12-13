import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Filter,
  Minus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { formatDeltaValue, formatNoteValue, parseNoteDate, toNumericValue } from './note-format.js';
import {
  isFilterValueActive,
  useNoteBiContext,
} from './note-bi-context.jsx';

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadResult(fileName, extension, contents, type) {
  downloadBlob(new Blob([contents], { type }), fileName.endsWith(extension) ? fileName : `${fileName}${extension}`);
}

function escapeCsvCell(value) {
  if (value == null) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function downloadResultAsCsv(fileName, columns, rows) {
  const lines = [
    columns.map(escapeCsvCell).join(','),
    ...rows.map(row => columns.map((_, index) => escapeCsvCell(row[index])).join(',')),
  ];
  downloadResult(fileName, '.csv', lines.join('\n'), 'text/csv;charset=utf-8');
}

export function downloadResultAsJson(fileName, columns, rows) {
  const records = rows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index] ?? null])));
  downloadResult(fileName, '.json', JSON.stringify(records, null, 2), 'application/json;charset=utf-8');
}

function detectNumericColumns(columns, rows) {
  const numeric = new Set();
  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    let nonNull = 0;
    let numCount = 0;
    const sampleLimit = Math.min(rows.length, 100);
    for (let r = 0; r < sampleLimit; r++) {
      const val = rows[r]?.[colIdx];
      if (val !== null && val !== undefined && val !== '') {
        nonNull++;
        if (toNumericValue(val) !== null) numCount++;
      }
    }
    if (nonNull > 0 && numCount / nonNull >= 0.7) numeric.add(columns[colIdx]);
  }
  return numeric;
}

function aggregateValues(values, mode) {
  if (!values.length) return null;
  if (mode === 'count') return values.length;
  if (mode === 'first') return values[0];
  if (mode === 'last') return values[values.length - 1];
  const nums = values.map(toNumericValue).filter((v) => v !== null);
  if (!nums.length) return values[0];
  if (mode === 'sum') return nums.reduce((acc, n) => acc + n, 0);
  if (mode === 'avg') return nums.reduce((acc, n) => acc + n, 0) / nums.length;
  if (mode === 'min') return Math.min(...nums);
  if (mode === 'max') return Math.max(...nums);
  return nums[0];
}

function bucketDateValue(raw, grain) {
  if (!grain || grain === 'none') {
    return raw === null || raw === undefined || raw === '' ? 'Unspecified' : String(raw);
  }
  const parsed = parseNoteDate(raw);
  if (!parsed) {
    return raw === null || raw === undefined || raw === '' ? 'Unspecified' : String(raw);
  }
  const y = parsed.getFullYear();
  const m = parsed.getMonth() + 1;
  const d = parsed.getDate();
  const pad = (n) => String(n).padStart(2, '0');
  if (grain === 'year') return String(y);
  if (grain === 'quarter') return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
  if (grain === 'month') return `${y}-${pad(m)}`;
  if (grain === 'week') {
    const day = parsed.getDay();
    const diffToMon = (day + 6) % 7;
    const mon = new Date(y, m - 1, d - diffToMon);
    return `${mon.getFullYear()}-${pad(mon.getMonth() + 1)}-${pad(mon.getDate())}`;
  }
  return `${y}-${pad(m)}-${pad(d)}`;
}

function computeChartAggregate(values, mode, isRowCount) {
  if (mode === 'count') {
    if (isRowCount) return values.length;
    return values.filter((v) => v !== null && v !== undefined && v !== '').length;
  }
  if (mode === 'count_distinct') {
    const seen = new Set();
    for (const v of values) {
      if (v !== null && v !== undefined && v !== '') seen.add(String(v));
    }
    return seen.size;
  }
  const nums = values.map(toNumericValue).filter((n) => n !== null);
  if (!nums.length) return 0;
  if (mode === 'sum') return nums.reduce((acc, n) => acc + n, 0);
  if (mode === 'avg') return nums.reduce((acc, n) => acc + n, 0) / nums.length;
  if (mode === 'min') return Math.min(...nums);
  if (mode === 'max') return Math.max(...nums);
  return nums[0];
}

const RAW_ONLY_CHART_TYPES = new Set(['scatter', 'bubble', 'histogram', 'heatmap']);
const SINGLE_METRIC_CHART_TYPES = new Set(['pie', 'histogram', 'funnel', 'heatmap']);

export function profileNoteChartColumns(columns, rows) {
  const sample = rows.slice(0, 100);
  return columns.map((name, index) => {
    const values = sample.map(row => row?.[index]).filter(value => value != null && value !== '');
    const dateCount = values.filter(value => value instanceof Date || (
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(value) && Number.isFinite(Date.parse(value))
    )).length;
    const numericCount = values.filter(value => toNumericValue(value) !== null).length;
    const kind = dateCount > 0 && dateCount / values.length >= 0.7 ? 'date'
      : numericCount > 0 && numericCount / values.length >= 0.7 ? 'number' : 'categorical';
    return { name, kind };
  });
}

export function resolveNoteChartColumns(profiles, options = {}) {
  const columns = profiles.map(({ name }) => name);
  const numbers = profiles.filter(({ kind }) => kind === 'number').map(({ name }) => name);
  const scatter = options.chartType === 'scatter' || options.chartType === 'bubble';
  const single = SINGLE_METRIC_CHART_TYPES.has(options.chartType);
  const xAxis = columns.includes(options.xAxis) ? options.xAxis
    : (scatter ? numbers[0] : profiles.find(({ kind }) => kind !== 'number')?.name) || columns[0] || '';
  const configuredMetrics = (Array.isArray(options.yAxes) ? options.yAxes : []).filter(name => columns.includes(name));
  const alternatives = numbers.filter(name => name !== xAxis);
  const baseMetrics = configuredMetrics.length ? configuredMetrics : (alternatives.length ? alternatives : numbers).slice(0, 3);
  return {
    xAxis,
    configuredMetrics: single ? configuredMetrics.slice(0, 1) : configuredMetrics,
    metrics: single ? baseMetrics.slice(0, 1) : baseMetrics,
  };
}


/**
 * Shared client-side BI aggregation engine for Memo charts and Database Explorer.
 * Supports raw row plotting (default), Group-By aggregation (sum, avg, count, count_distinct, min, max),
 * date grain bucketing (day, week, month, quarter, year), and series pivoting.
 */
export function aggregateChartDataset(columns = [], rows = [], options = {}) {
  const safeCols = Array.isArray(columns) ? columns : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const chartType = options.chartType || 'bar';
  const { xAxis, configuredMetrics, metrics: baseMetrics } = resolveNoteChartColumns(
    profileNoteChartColumns(safeCols, safeRows), { ...options, chartType },
  );
  const cfg = options.chartConfig || {};
  const effectiveLimit = cfg.rowLimit ?? cfg.topN ?? options.rowLimit ?? 0;
  const rawOnly = RAW_ONLY_CHART_TYPES.has(chartType);
  const requestedAgg = cfg.aggregation || 'none';
  const xDateGrain = cfg.xDateGrain || 'none';
  const seriesCol = cfg.seriesColumn && safeCols.includes(cfg.seriesColumn) && cfg.seriesColumn !== xAxis
    ? cfg.seriesColumn
    : '';
  const shouldAggregate = !rawOnly && (
    requestedAgg !== 'none' || xDateGrain !== 'none' || Boolean(seriesCol)
  );

  const xIdx = safeCols.indexOf(xAxis);
  const dimensionKey = (metricKeys) => {
    let key = xAxis;
    while (metricKeys.includes(key)) key += '_';
    return key;
  };
  let xAxisCol = dimensionKey(baseMetrics);

  if (!shouldAggregate) {
    let orderedRows = safeRows;
    if (cfg.sortBy === 'x_asc') {
      orderedRows = [...safeRows].sort((a, b) => String(a?.[xIdx] ?? '').localeCompare(String(b?.[xIdx] ?? ''), undefined, { numeric: true }));
    } else if (cfg.sortBy === 'metric_desc' || cfg.sortBy === 'metric_asc') {
      const indices = baseMetrics.map((metric) => safeCols.indexOf(metric));
      const total = (row) => indices.reduce((sum, index) => sum + (toNumericValue(row?.[index]) ?? 0), 0);
      const direction = cfg.sortBy === 'metric_desc' ? -1 : 1;
      orderedRows = [...safeRows].sort((a, b) => direction * (total(a) - total(b)));
    }
    const limitedRows = effectiveLimit > 0 ? orderedRows.slice(0, effectiveLimit) : orderedRows;
    const chartData = limitedRows.map((row, index) => ({
      [xAxisCol]: xIdx >= 0 && row?.[xIdx] !== null && row?.[xIdx] !== undefined ? String(row[xIdx]) : `Row ${index + 1}`,
      ...Object.fromEntries(
        baseMetrics.map((metric) => {
          const mIdx = safeCols.indexOf(metric);
          return [metric, mIdx >= 0 ? (toNumericValue(row?.[mIdx]) ?? 0) : 0];
        }),
      ),
    }));
    let pieData = limitedRows.map((row, index) => {
      const mIdx = baseMetrics[0] ? safeCols.indexOf(baseMetrics[0]) : -1;
      return {
        name: String((xIdx >= 0 ? row?.[xIdx] : null) ?? `Item ${index + 1}`),
        value: Math.abs(mIdx >= 0 ? (toNumericValue(row?.[mIdx]) ?? 0) : 0),
      };
    });
    if (pieData.length > 8) {
      const sorted = [...pieData].sort((left, right) => right.value - left.value);
      pieData = [
        ...sorted.slice(0, 7),
        { name: 'Other', value: sorted.slice(7).reduce((sum, item) => sum + item.value, 0) },
      ];
    }
    return {
      chartData,
      pieData,
      xAxisCol: rawOnly ? xAxis : xAxisCol,
      selectedMetrics: baseMetrics,
      limitedRows,
      aggregated: false,
    };
  }

  const aggMode = requestedAgg !== 'none' ? requestedAgg : (baseMetrics.length ? 'sum' : 'count');
  const maxSeries = Math.max(2, Math.min(16, Number(cfg.maxSeries) || 8));
  let selectedMetrics = [];
  let chartData = [];

  if (seriesCol) {
    const sIdx = safeCols.indexOf(seriesCol);
    const primaryMetric = configuredMetrics[0] || baseMetrics[0] || '';
    const mIdx = primaryMetric ? safeCols.indexOf(primaryMetric) : -1;
    const isRowCount = aggMode === 'count' && !configuredMetrics.length;

    const seriesTotals = new Map();
    const xBuckets = new Map();
    for (const row of safeRows) {
      const xKey = bucketDateValue(xIdx >= 0 ? row?.[xIdx] : null, xDateGrain);
      const sRaw = sIdx >= 0 ? row?.[sIdx] : null;
      const sKey = sRaw === null || sRaw === undefined || sRaw === '' ? 'Unspecified' : String(sRaw);
      const val = mIdx >= 0 ? row?.[mIdx] : 1;

      if (!xBuckets.has(xKey)) xBuckets.set(xKey, new Map());
      const seriesMap = xBuckets.get(xKey);
      if (!seriesMap.has(sKey)) seriesMap.set(sKey, []);
      seriesMap.get(sKey).push(val);

      const num = isRowCount ? 1 : (toNumericValue(val) ?? 1);
      seriesTotals.set(sKey, (seriesTotals.get(sKey) || 0) + num);
    }

    const rankedSeries = [...seriesTotals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);
    const keepSeries = rankedSeries.slice(0, maxSeries);
    const keepSet = new Set(keepSeries);
    const hasOther = rankedSeries.length > maxSeries;
    selectedMetrics = hasOther ? [...keepSeries, 'Other'] : keepSeries;
    xAxisCol = dimensionKey(selectedMetrics);

    for (const [xKey, seriesMap] of xBuckets.entries()) {
      const point = { [xAxisCol]: xKey };
      const otherVals = [];
      for (const sName of keepSeries) {
        const vals = seriesMap.get(sName);
        point[sName] = vals ? computeChartAggregate(vals, aggMode, isRowCount) : 0;
      }
      if (hasOther) {
        for (const [sName, vals] of seriesMap.entries()) {
          if (!keepSet.has(sName)) otherVals.push(...vals);
        }
        point.Other = otherVals.length ? computeChartAggregate(otherVals, aggMode, isRowCount) : 0;
      }
      chartData.push(point);
    }
  } else {
    const useCountFallback = aggMode === 'count' && configuredMetrics.length === 0;
    selectedMetrics = useCountFallback ? ['count'] : (baseMetrics.length ? baseMetrics : ['count']);
    xAxisCol = dimensionKey(selectedMetrics);
    const metricIndices = selectedMetrics.map((m) => (m === 'count' && useCountFallback ? -1 : safeCols.indexOf(m)));
    const xBuckets = new Map();

    for (const row of safeRows) {
      const xKey = bucketDateValue(xIdx >= 0 ? row?.[xIdx] : null, xDateGrain);
      if (!xBuckets.has(xKey)) {
        xBuckets.set(xKey, selectedMetrics.map(() => []));
      }
      const colsBucket = xBuckets.get(xKey);
      for (let i = 0; i < selectedMetrics.length; i++) {
        const colIdx = metricIndices[i];
        colsBucket[i].push(colIdx >= 0 ? row?.[colIdx] : 1);
      }
    }

    for (const [xKey, colsBucket] of xBuckets.entries()) {
      const point = { [xAxisCol]: xKey };
      for (let i = 0; i < selectedMetrics.length; i++) {
        const isRowCount = aggMode === 'count' && metricIndices[i] < 0;
        point[selectedMetrics[i]] = computeChartAggregate(colsBucket[i], aggMode, isRowCount);
      }
      chartData.push(point);
    }
  }

  const sortBy = cfg.sortBy || (xDateGrain !== 'none' ? 'x_asc' : 'none');
  if (sortBy === 'x_asc') {
    chartData.sort((a, b) => String(a[xAxisCol]).localeCompare(String(b[xAxisCol]), undefined, { numeric: true }));
  } else if (sortBy === 'metric_desc' || sortBy === 'metric_asc') {
    const dir = sortBy === 'metric_desc' ? -1 : 1;
    const total = (point) => selectedMetrics.reduce((sum, m) => sum + (Number(point[m]) || 0), 0);
    chartData.sort((a, b) => (total(a) - total(b)) * dir);
  }

  if (effectiveLimit > 0 && chartData.length > effectiveLimit) {
    chartData = chartData.slice(0, effectiveLimit);
  }

  const pieMetric = selectedMetrics[0];
  let pieData = chartData.map((point, index) => ({
    name: String(point[xAxisCol] ?? `Item ${index + 1}`),
    value: Math.abs(Number(pieMetric ? point[pieMetric] : 0) || 0),
  }));
  if (pieData.length > 8) {
    const sorted = [...pieData].sort((left, right) => right.value - left.value);
    pieData = [
      ...sorted.slice(0, 7),
      { name: 'Other', value: sorted.slice(7).reduce((sum, item) => sum + item.value, 0) },
    ];
  }

  return {
    chartData,
    pieData,
    xAxisCol,
    selectedMetrics,
    limitedRows: safeRows,
    aggregated: true,
  };
}

function SparklineSvg({ points, type = 'area', label }) {
  const gradId = useId().replace(/:/g, '');
  if (!points || points.length < 2) return null;
  const width = 180;
  const height = 46;
  const padX = 4;
  const padY = 5;
  const minVal = Math.min(...points);
  const maxVal = Math.max(...points);
  const span = maxVal - minVal || 1;
  const coords = points.map((val, idx) => {
    const x = padX + (idx / (points.length - 1)) * (width - padX * 2);
    const y = height - padY - ((val - minVal) / span) * (height - padY * 2);
    return { x, y };
  });
  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(2)},${pt.y.toFixed(2)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(2)},${(height - padY).toFixed(2)} L${coords[0].x.toFixed(2)},${(height - padY).toFixed(2)} Z`;
  const last = coords[coords.length - 1];

  return (
    <svg
      className="note-kpi-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={label || 'Trend sparkline'}
      preserveAspectRatio="none"
    >
      {type === 'area' && (
        <>
          <defs>
            <linearGradient id={`spark-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--neon-color, var(--memolab-accent, #745cec))" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--neon-color, var(--memolab-accent, #745cec))" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#spark-${gradId})`} />
        </>
      )}
      <path
        d={linePath}
        fill="none"
        stroke="var(--neon-color, var(--memolab-accent, #745cec))"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={last.x}
        cy={last.y}
        r="3"
        fill="var(--neon-color, var(--memolab-accent, #745cec))"
      />
    </svg>
  );
}

/**
 * Evidence-style BigValue KPI card with formatted primary value, comparison delta badge,
 * polarity support (up is good vs down is good), and optional sparkline.
 */
export function NoteBigValue({ columns = [], rows = [], config = {}, fallbackTitle = '' }) {
  const numericSet = useMemo(() => detectNumericColumns(columns, rows), [columns, rows]);

  const valueColumn = useMemo(() => {
    if (config.valueColumn && columns.includes(config.valueColumn)) return config.valueColumn;
    const firstNumeric = columns.find((col) => numericSet.has(col));
    return firstNumeric || columns[0] || '';
  }, [config.valueColumn, columns, numericSet]);

  const valueIdx = columns.indexOf(valueColumn);
  const sparklineCol = config.sparklineColumn && columns.includes(config.sparklineColumn)
    ? config.sparklineColumn
    : '';
  const sparkIdx = sparklineCol ? columns.indexOf(sparklineCol) : -1;

  const aggregation = config.valueAggregation || (sparkIdx >= 0 && rows.length > 1 ? 'last' : 'first');
  const rawValues = useMemo(
    () => (valueIdx >= 0 ? rows.map((row) => row?.[valueIdx]).filter((v) => v !== null && v !== undefined) : []),
    [rows, valueIdx],
  );
  const primaryRaw = useMemo(() => aggregateValues(rawValues, aggregation), [rawValues, aggregation]);
  const primaryFormatted = primaryRaw !== null && primaryRaw !== undefined
    ? formatNoteValue(primaryRaw, config.valueFormat || '', { fallback: '—' })
    : '—';

  // Comparison delta computation
  const comparison = useMemo(() => {
    const compCol = config.comparisonColumn || '';
    if (!compCol || rows.length === 0) return null;
    if (compCol === '__prev_row__') {
      if (valueIdx < 0 || rows.length < 2) return null;
      const latest = toNumericValue(rows[rows.length - 1]?.[valueIdx]);
      const prev = toNumericValue(rows[rows.length - 2]?.[valueIdx]);
      if (latest === null || prev === null || prev === 0) return null;
      return {
        raw: (latest - prev) / Math.abs(prev),
        format: config.comparisonFormat || 'pct1',
        label: config.comparisonLabel || 'vs prior period',
      };
    }
    const compIdx = columns.indexOf(compCol);
    if (compIdx < 0) return null;
    const rowIdx = aggregation === 'last' ? rows.length - 1 : 0;
    const raw = toNumericValue(rows[rowIdx]?.[compIdx]);
    if (raw === null) return null;
    return {
      raw,
      format: config.comparisonFormat || 'pct1',
      label: config.comparisonLabel || '',
    };
  }, [config.comparisonColumn, config.comparisonFormat, config.comparisonLabel, columns, rows, valueIdx, aggregation]);

  const sparklinePoints = useMemo(() => {
    if (sparkIdx < 0 || rows.length < 2) return [];
    return rows
      .map((row) => toNumericValue(row?.[sparkIdx]))
      .filter((n) => n !== null);
  }, [rows, sparkIdx]);

  const title = config.title || fallbackTitle || valueColumn || 'Metric';
  const subtitle = config.subtitle || '';
  const downIsGood = Boolean(config.downIsGood);

  let deltaTone = 'neutral';
  let DeltaIcon = Minus;
  if (comparison) {
    if (comparison.raw > 0) {
      deltaTone = downIsGood ? 'negative' : 'positive';
      DeltaIcon = ArrowUpRight;
    } else if (comparison.raw < 0) {
      deltaTone = downIsGood ? 'positive' : 'negative';
      DeltaIcon = ArrowDownRight;
    }
  }

  return (
    <div className="note-kpi-card" data-testid="note-big-value">
      <div className="note-kpi-body">
        <div className="note-kpi-header">
          <span className="note-kpi-title">{title}</span>
          {aggregation !== 'first' && rows.length > 1 && (
            <span className="note-kpi-agg-pill">{aggregation}</span>
          )}
        </div>
        <div className="note-kpi-value note-bi-tabular">{primaryFormatted}</div>
        {comparison && (
          <div className="note-kpi-comparison">
            <span className={`note-kpi-delta note-bi-tabular`} data-tone={deltaTone}>
              <DeltaIcon size={13} aria-hidden="true" />
              <span>
                {config.comparisonDelta === false
                  ? formatNoteValue(comparison.raw, comparison.format)
                  : formatDeltaValue(comparison.raw, comparison.format)}
              </span>
            </span>
            {comparison.label && <span className="note-kpi-comp-label">{comparison.label}</span>}
          </div>
        )}
        {subtitle && <p className="note-kpi-subtitle">{subtitle}</p>}
        {rows.length === 0 && (
          <p className="note-kpi-subtitle">No matching rows</p>
        )}
      </div>
      {sparklinePoints.length >= 2 && (
        <div className="note-kpi-sparkline-wrap">
          <SparklineSvg
            points={sparklinePoints}
            type={config.sparklineType || 'area'}
            label={`${title} trend across ${sparklinePoints.length} points`}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Evidence-grade DataTable with search filtering, sortable columns, per-column formatting
 * (text, inline bar, colorscale, delta), summary/totals footer row, and pagination.
 */
export function NoteDataTable({
  columns = [],
  rows = [],
  columnFormats = {},
  showSearch = true,
  pageSize = 15,
  caption = '',
}) {
  const viewport = useRef(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => setOverflows(element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(element.firstElementChild);
    measure();
    return () => observer.disconnect();
  }, []);

  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(0);

  const numericSet = useMemo(() => detectNumericColumns(columns, rows), [columns, rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      columns.some((_, colIdx) => {
        const val = row?.[colIdx];
        if (val === null || val === undefined) return false;
        const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return str.toLowerCase().includes(q);
      }),
    );
  }, [rows, columns, search]);

  const sortedRows = useMemo(() => {
    if (sortCol === null || sortCol < 0 || sortCol >= columns.length) return filteredRows;
    const colIdx = sortCol;
    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = a?.[colIdx];
      const vb = b?.[colIdx];
      if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : 1;
      if (vb === null || vb === undefined) return -1;
      const na = toNumericValue(va);
      const nb = toNumericValue(vb);
      if (na !== null && nb !== null) {
        return sortDir === 'asc' ? na - nb : nb - na;
      }
      const cmp = String(va).localeCompare(String(vb), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [filteredRows, sortCol, sortDir, columns.length]);

  // Compute min/max per column for inline bars & colorscales
  const columnStats = useMemo(() => {
    const stats = {};
    for (let colIdx = 0; colIdx < columns.length; colIdx++) {
      const col = columns[colIdx];
      const cfg = columnFormats?.[col];
      if (!cfg || (cfg.contentType !== 'bar' && cfg.contentType !== 'colorscale' && !cfg.summary)) continue;
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      let count = 0;
      for (const row of filteredRows) {
        const num = toNumericValue(row?.[colIdx]);
        if (num === null) continue;
        if (num < min) min = num;
        if (num > max) max = num;
        sum += num;
        count++;
      }
      stats[col] = {
        min: Number.isFinite(min) ? min : 0,
        max: Number.isFinite(max) ? max : 0,
        sum,
        avg: count > 0 ? sum / count : 0,
        count: filteredRows.length,
        numCount: count,
      };
    }
    return stats;
  }, [columns, filteredRows, columnFormats]);

  const hasSummaryRow = useMemo(
    () => columns.some((col) => Boolean(columnFormats?.[col]?.summary)),
    [columns, columnFormats],
  );

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const paginatedRows = sortedRows.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const handleSort = (colIdx) => {
    setPage(0);
    if (sortCol !== colIdx) {
      setSortCol(colIdx);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortCol(null);
      setSortDir('asc');
    }
  };

  return (
    <div className="note-bi-datatable" data-testid="note-data-table">
      {showSearch && rows.length > 0 && (
        <div className="note-dt-search-bar">
          <div className="note-dt-search-input-wrap">
            <Search size={13} className="note-dt-search-icon" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
              placeholder="Search table…"
              aria-label="Search table rows"
              className="note-dt-search-input"
            />
            {search && (
              <button
                type="button"
                className="note-dt-search-clear"
                aria-label="Clear table search"
                onClick={() => {
                  setSearch('');
                  setPage(0);
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
          {search.trim() && (
            <span className="note-dt-match-count note-bi-tabular" role="status">
              {filteredRows.length} of {rows.length} rows
            </span>
          )}
        </div>
      )}

      <div
        ref={viewport}
        className="note-table-scroll note-compute-scroll"
        role="region"
        aria-label={caption || 'Table results'}
        tabIndex={overflows ? 0 : -1}
      >
        <table className="note-sql-table note-bi-table">
          {caption && <caption className="note-sr-only">{caption}</caption>}
          <thead>
            <tr>
              {columns.map((column, colIdx) => {
                const cfg = columnFormats?.[column] || {};
                const isNum = numericSet.has(column);
                const align = cfg.align || (isNum ? 'right' : 'left');
                const ariaSort = sortCol === colIdx ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
                return (
                  <th key={`${column}-${colIdx}`} aria-sort={ariaSort} data-align={align}>
                    <button
                      type="button"
                      className="note-dt-sort-btn"
                      data-align={align}
                      onClick={() => handleSort(colIdx)}
                    >
                      <span className="note-dt-heading">{column}</span>
                      <span className="note-dt-sort-icon" aria-hidden="true">
                        {sortCol === colIdx
                          ? (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)
                          : <ArrowUpDown size={11} />}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {paginatedRows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, columns.length)} className="note-dt-empty-row">
                  No matching rows found.
                </td>
              </tr>
            ) : (
              paginatedRows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {columns.map((column, colIdx) => {
                    const value = row?.[colIdx];
                    const cfg = columnFormats?.[column] || {};
                    const isNum = numericSet.has(column);
                    const align = cfg.align || (isNum ? 'right' : 'left');
                    const contentType = cfg.contentType || 'text';
                    const num = toNumericValue(value);

                    if (value === null || value === undefined) {
                      return (
                        <td key={colIdx} data-align={align}>
                          <span className="note-dt-null">null</span>
                        </td>
                      );
                    }

                    const formatted = cfg.format
                      ? formatNoteValue(value, cfg.format)
                      : typeof value === 'object'
                        ? JSON.stringify(value)
                        : isNum && num !== null
                          ? formatNoteValue(num, '')
                          : String(value);

                    if (contentType === 'delta' && num !== null) {
                      const downIsGood = Boolean(cfg.downIsGood);
                      const tone = num === 0
                        ? 'neutral'
                        : (num > 0 ? (downIsGood ? 'negative' : 'positive') : (downIsGood ? 'positive' : 'negative'));
                      const Icon = num > 0 ? ArrowUpRight : num < 0 ? ArrowDownRight : Minus;
                      return (
                        <td key={colIdx} data-align={align} className="note-bi-tabular">
                          <span className="note-dt-delta" data-tone={tone}>
                            <Icon size={12} aria-hidden="true" />
                            <span>{formatDeltaValue(num, cfg.format || 'pct1')}</span>
                          </span>
                        </td>
                      );
                    }

                    if (contentType === 'bar' && num !== null) {
                      const stats = columnStats[column];
                      const maxAbs = Math.max(Math.abs(stats?.max || 0), Math.abs(stats?.min || 0), 1);
                      const pct = Math.max(0, Math.min(100, (Math.abs(num) / maxAbs) * 100));
                      return (
                        <td key={colIdx} data-align={align} className="note-bi-tabular note-dt-bar-cell">
                          <div className="note-dt-bar-wrap">
                            <span className="note-dt-bar-track" aria-hidden="true">
                              <span className="note-dt-bar-fill" style={{ width: `${pct.toFixed(1)}%` }} />
                            </span>
                            <span className="note-dt-bar-label">{formatted}</span>
                          </div>
                        </td>
                      );
                    }

                    if (contentType === 'colorscale' && num !== null) {
                      const stats = columnStats[column];
                      const span = (stats?.max ?? 0) - (stats?.min ?? 0);
                      const ratio = span > 0 ? Math.max(0, Math.min(1, (num - stats.min) / span)) : 0.5;
                      const alpha = (0.06 + ratio * 0.22).toFixed(3);
                      return (
                        <td
                          key={colIdx}
                          data-align={align}
                          className="note-bi-tabular note-dt-colorscale-cell"
                          style={{ backgroundColor: `color-mix(in srgb, var(--neon-color, #745cec) ${Math.round(Number(alpha) * 100)}%, transparent)` }}
                        >
                          {formatted}
                        </td>
                      );
                    }

                    return (
                      <td key={colIdx} data-align={align} className={isNum ? 'note-bi-tabular' : undefined}>
                        <span className={isNum ? undefined : 'note-dt-value'}>{formatted}</span>
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {hasSummaryRow && filteredRows.length > 0 && (
            <tfoot>
              <tr className="note-dt-summary-row" data-testid="note-table-summary">
                {columns.map((column, colIdx) => {
                  const cfg = columnFormats?.[column] || {};
                  const isNum = numericSet.has(column);
                  const align = cfg.align || (isNum ? 'right' : 'left');
                  const summary = cfg.summary;
                  if (!summary) {
                    return (
                      <td key={colIdx} data-align={align}>
                        {colIdx === 0 ? <span className="note-dt-summary-label">Summary</span> : ''}
                      </td>
                    );
                  }
                  const stats = columnStats[column];
                  const val = summary === 'sum'
                    ? stats?.sum
                    : summary === 'avg'
                      ? stats?.avg
                      : summary === 'min'
                        ? stats?.min
                        : summary === 'max'
                          ? stats?.max
                          : stats?.count;
                  const fmtCode = summary === 'count' ? 'num0' : (cfg.format || '');
                  const rendered = val !== undefined && val !== null ? formatNoteValue(val, fmtCode) : '—';
                  return (
                    <td key={colIdx} data-align={align} className="note-bi-tabular">
                      <span className="note-dt-summary-tag">{summary}</span>{' '}
                      <strong>{rendered}</strong>
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {totalPages > 1 && (
        <nav className="note-table-pagination" aria-label="SQL result pages">
          <span className="note-table-pagination-range note-bi-tabular">
            {safePage * pageSize + 1}–{Math.min((safePage + 1) * pageSize, sortedRows.length)} of {sortedRows.length}
          </span>
          <div className="note-table-pagination-controls">
            <button type="button" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={safePage === 0}>
              Prev
            </button>
            <span className="note-dt-page-num note-bi-tabular">{safePage + 1} / {totalPages}</span>
            <button type="button" onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={safePage >= totalPages - 1}>
              Next
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}

/**
 * Interactive dropdown Page Filter control wired to NoteBiContext
 * for both Memolab editor and static published portfolio pages.
 */
export function NoteFilterControl({ attrs = {}, hideHeader = false }) {
  const { filters, getFilterOptions, setFilterValue, resetFilter } = useNoteBiContext();
  const controlId = useId();
  const listboxId = `${controlId}-listbox`;
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const searchRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [menuSide, setMenuSide] = useState('bottom');
  const [search, setSearch] = useState('');

  const filterName = String(attrs.filterName || '').trim();
  const label = attrs.label || attrs.column || filterName || 'Filter';
  const sourceQueryName = attrs.sourceQueryName || '';
  const column = attrs.column || '';
  const multiSelect = Boolean(attrs.multiSelect);
  const cachedOptions = Array.isArray(attrs.cachedOptions) ? attrs.cachedOptions : [];

  const currentValue = filters[filterName]?.value ?? attrs.defaultValue ?? null;
  const active = isFilterValueActive('dropdown', currentValue);

  const options = useMemo(
    () => getFilterOptions(sourceQueryName, column, cachedOptions, currentValue),
    [getFilterOptions, sourceQueryName, column, cachedOptions, currentValue],
  );

  const selectedArray = useMemo(() => (
    Array.isArray(currentValue)
      ? currentValue.map(String)
      : currentValue !== null && currentValue !== undefined && currentValue !== '' && currentValue !== '__all__'
        ? [String(currentValue)]
        : []
  ), [currentValue]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.toLowerCase().includes(q));
  }, [options, search]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    if (!open || !triggerRef.current || typeof window === 'undefined') return;
    const updateSide = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setMenuSide(spaceBelow < 240 && spaceAbove > spaceBelow ? 'top' : 'bottom');
    };
    updateSide();
    window.addEventListener('resize', updateSide);
    window.addEventListener('scroll', updateSide, true);
    return () => {
      window.removeEventListener('resize', updateSide);
      window.removeEventListener('scroll', updateSide, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && options.length > 8) {
      requestAnimationFrame(() => searchRef.current?.focus());
    } else if (!open && search) {
      setSearch('');
    }
  }, [open, options.length, search]);

  const toggleMultiOption = (optionValue) => {
    const exists = selectedArray.includes(optionValue);
    const next = exists ? selectedArray.filter((v) => v !== optionValue) : [...selectedArray, optionValue];
    setFilterValue(filterName, next.length ? next : null);
  };

  const selectSingleOption = (optionValue) => {
    setFilterValue(filterName, optionValue || null);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const triggerText = selectedArray.length === 0
    ? `All ${label}${options.length > 0 ? ` (${options.length})` : ''}`
    : multiSelect
      ? (selectedArray.length === 1 ? selectedArray[0] : `${selectedArray.length} selected`)
      : selectedArray[0];

  return (
    <div
      ref={rootRef}
      className={hideHeader ? 'note-filter-bar note-filter-bar-embedded' : 'note-filter-bar'}
      data-type="note-filter"
      data-filter-name={filterName}
      data-control-type="dropdown"
    >
      {!hideHeader && (
        <div className="note-filter-meta">
          <label className="note-filter-label" htmlFor={controlId}>
            <Filter size={13} aria-hidden="true" />
            <span>{label}</span>
          </label>
          {sourceQueryName && <span className="note-filter-source">{sourceQueryName}</span>}
          {active && (
            <button
              type="button"
              className="note-filter-reset"
              onClick={() => resetFilter(filterName)}
              aria-label={`Reset ${label} filter`}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>
      )}

      {!column ? (
        <p className="note-filter-empty">Select a data source and target column to populate this dropdown.</p>
      ) : (
        <div className="note-filter-dropdown" data-open={open ? 'true' : 'false'}>
          <div className="note-filter-dropdown-row">
            <div className="note-filter-dropdown-anchor">
              <button
                ref={triggerRef}
                type="button"
                id={controlId}
                role="combobox"
                aria-label={label}
                aria-expanded={open}
                aria-haspopup="listbox"
                aria-controls={listboxId}
                className="note-filter-dropdown-trigger"
                data-active={active ? 'true' : 'false'}
                onClick={() => setOpen((prev) => !prev)}
              >
                <span className="note-filter-dropdown-value">{triggerText}</span>
                <ChevronDown size={14} className="note-filter-dropdown-chevron" aria-hidden="true" />
              </button>

              <div
                id={listboxId}
                role="listbox"
                aria-label={`${label} options`}
                aria-multiselectable={multiSelect || undefined}
                className="note-filter-dropdown-menu"
                data-side={menuSide}
                hidden={!open}
              >
                {options.length > 8 && (
                  <div className="note-filter-dropdown-search-wrap">
                    <Search size={12} className="note-filter-dropdown-search-icon" aria-hidden="true" />
                    <input
                      ref={searchRef}
                      type="text"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder={`Search ${label}…`}
                      aria-label={`Search ${label} options`}
                      className="note-filter-dropdown-search"
                    />
                    {search && (
                      <button
                        type="button"
                        className="note-filter-dropdown-search-clear"
                        aria-label="Clear filter search"
                        onClick={() => setSearch('')}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                )}

                <div className="note-filter-dropdown-list">
                  {options.length === 0 ? (
                    <div className="note-filter-empty note-filter-dropdown-empty">
                      No values loaded for “{column}”. Run the source query or import its dataset.
                    </div>
                  ) : (
                    <>
                      {!search.trim() && (
                        <button
                          type="button"
                          role="option"
                          aria-selected={!active}
                          className="note-filter-dropdown-option"
                          onClick={() => {
                            resetFilter(filterName);
                            if (!multiSelect) {
                              setOpen(false);
                              triggerRef.current?.focus();
                            }
                          }}
                        >
                          <span className="note-filter-dropdown-check" aria-hidden="true">
                            {!active && <Check size={13} />}
                          </span>
                          <span className="note-filter-dropdown-option-label">All ({options.length})</span>
                        </button>
                      )}
                      {filteredOptions.length === 0 ? (
                        <div className="note-filter-empty note-filter-dropdown-empty">
                          No matching options for “{search}”.
                        </div>
                      ) : (
                        filteredOptions.map((opt) => {
                          const selected = selectedArray.includes(opt);
                          return (
                            <button
                              key={opt}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className="note-filter-dropdown-option"
                              onClick={() => (multiSelect ? toggleMultiOption(opt) : selectSingleOption(opt))}
                            >
                              <span className="note-filter-dropdown-check" aria-hidden="true">
                                {selected && <Check size={13} />}
                              </span>
                              <span className="note-filter-dropdown-option-label">{opt}</span>
                            </button>
                          );
                        })
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            {hideHeader && active && (
              <button
                type="button"
                className="note-filter-reset"
                onClick={() => resetFilter(filterName)}
                aria-label={`Reset ${label} filter`}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {multiSelect && selectedArray.length > 0 && (
            <div className="note-filter-chips" role="list" aria-label={`Selected ${label}`}>
              {selectedArray.map((val) => (
                <span key={val} role="listitem" className="note-filter-chip">
                  <span>{val}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${val}`}
                    onClick={() => toggleMultiOption(val)}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
